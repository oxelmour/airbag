//! Purchase a fixed, buyer-owned wick cover.

use const_crypto::ed25519;
use pinocchio::{
    account::AccountView,
    cpi::{invoke, Seed},
    error::ProgramError,
    instruction::{InstructionAccount, InstructionView},
    sysvars::{clock::Clock, Sysvar},
    Address, ProgramResult,
};

use super::{
    deposit::{token_balance, validate_pda},
    initialize_vault::{create_account, SYSTEM_PROGRAM_ID, TOKEN_PROGRAM_ID},
};
use crate::{
    errors::AirbagError,
    events::{emit_cover_bought, validate_event_accounts, CoverBoughtEvent},
    oracle::{parse_chainlink_price, parse_pyth_price, Price},
    premium::{calculate_premium, PremiumInput, MAX_WINDOW_SECS, MIN_WINDOW_SECS},
    state::{
        asset::{Asset, DEMO_KIND, ORACLE_KIND},
        config::{Config, CONFIG_SEED},
        cover::{Cover, COVER_ACTIVE, COVER_DISCRIMINATOR, COVER_SEED},
        price_tape::{
            PriceTape, PRICE_TAPE_CAPACITY, PRICE_TAPE_ENTRY_LEN, PRICE_TAPE_HEADER_LEN,
            PRICE_TAPE_SEED, SOURCE_DEMO,
        },
        vault::{Vault, DEMO_VAULT_ID, MAIN_VAULT_ID, VAULT_SEED},
    },
};

const BUY_COVER_DATA_LEN: usize = 8 + 1 + 8 + 8 + 8 + 8;
// Oracle wall time can lead the chain clock; tolerate at most 30 seconds.
const MAX_FUTURE_SKEW_SECS: i64 = 30;
const CONFIG_ADDRESS_AND_BUMP: ([u8; 32], u8) =
    ed25519::derive_program_address(&[CONFIG_SEED], crate::ID.as_array());

/// Account order: buyer, config, asset, vault, cover, buyer token, custody,
/// Pyth, Chainlink, tape, system program, token program, event authority, program.
pub fn buy_cover(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    if data.len() != BUY_COVER_DATA_LEN {
        return Err(ProgramError::InvalidInstructionData);
    }
    let nonce = read_u64(data, 0);
    let side = data[8];
    let limit = read_u64(data, 9);
    let window_secs = read_u64(data, 17);
    let payout = read_u64(data, 25);
    let max_premium = read_u64(data, 33);
    if side > 1 || limit == 0 {
        return Err(ProgramError::InvalidInstructionData);
    }
    if payout == 0 {
        return Err(AirbagError::PayoutZero.into());
    }

    let [buyer, config_account, asset_account, vault_account, cover_account, buyer_token, custody, pyth_account, chainlink_account, tape_account, system_program, token_program, event_authority, program] =
        accounts
    else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !buyer.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    for account in [buyer, vault_account, cover_account, buyer_token, custody] {
        if !account.is_writable() {
            return Err(ProgramError::InvalidAccountData);
        }
    }
    for account in [
        config_account,
        asset_account,
        pyth_account,
        chainlink_account,
        tape_account,
        system_program,
        token_program,
        event_authority,
        program,
    ] {
        if account.is_writable() {
            return Err(ProgramError::InvalidAccountData);
        }
    }
    if system_program.address() != &SYSTEM_PROGRAM_ID
        || !system_program.executable()
        || token_program.address() != &TOKEN_PROGRAM_ID
        || !token_program.executable()
    {
        return Err(ProgramError::IncorrectProgramId);
    }
    validate_event_accounts(event_authority, program)?;

    let config = load_config(config_account)?;
    if config.paused {
        return Err(AirbagError::Paused.into());
    }
    let asset = load_asset(asset_account)?;
    let expected_vault_id = match asset.kind {
        ORACLE_KIND => MAIN_VAULT_ID,
        DEMO_KIND => DEMO_VAULT_ID,
        _ => return Err(ProgramError::InvalidAccountData),
    };
    let min_window_secs = if asset.kind == DEMO_KIND {
        if window_secs != config.demo_window_secs {
            return Err(AirbagError::WindowOutOfRange.into());
        }
        config.demo_window_secs
    } else {
        if !(config.min_window_secs..=config.max_window_secs).contains(&window_secs)
            || !(MIN_WINDOW_SECS..=MAX_WINDOW_SECS).contains(&window_secs)
        {
            return Err(AirbagError::WindowOutOfRange.into());
        }
        config.min_window_secs
    };
    if payout > config.max_payout {
        return Err(AirbagError::PayoutTooLarge.into());
    }
    if asset.asset_id >= 4 {
        return Err(ProgramError::InvalidArgument);
    }
    if asset.vault != *vault_account.address() {
        return Err(AirbagError::AssetVaultMismatch.into());
    }
    let mut vault = load_vault(vault_account)?;
    if vault.vault_id != expected_vault_id {
        return Err(AirbagError::AssetVaultMismatch.into());
    }
    if custody.address() != &vault.token_account {
        return Err(ProgramError::InvalidAccountData);
    }
    if !cover_account.owned_by(&SYSTEM_PROGRAM_ID) {
        return Err(AirbagError::CoverAlreadyInitialized.into());
    }
    if !cover_account.is_data_empty() {
        return Err(ProgramError::InvalidAccountData);
    }
    let (cover_address, cover_bump) = cover_address_and_bump(buyer.address(), nonce);
    if cover_account.address().as_array() != &cover_address {
        return Err(ProgramError::InvalidSeeds);
    }

    let now = Clock::get()?.unix_timestamp;
    let max_staleness =
        i64::try_from(config.max_staleness_secs).map_err(|_| ProgramError::ArithmeticOverflow)?;
    let (spot, _) = if asset.kind == DEMO_KIND {
        if pyth_account.address() != &asset.pyth_account
            || chainlink_account.address() != &asset.chainlink_account
        {
            return Err(AirbagError::InvalidOracleAccount.into());
        }
        let price = demo_tape_price(tape_account, &asset, now, max_staleness)?;
        (price.value, price.publish_ts)
    } else {
        if pyth_account.address() != &asset.pyth_account
            || chainlink_account.address() != &asset.chainlink_account
            || tape_account.address() != &asset.tape
        {
            return Err(AirbagError::InvalidOracleAccount.into());
        }
        let price = oracle_spot(pyth_account, chainlink_account, &asset, now, max_staleness)?;
        (price.value, price.publish_ts)
    };
    validate_limit(spot, limit, side, config.min_distance_bps)?;

    let premium = calculate_premium(PremiumInput {
        spot,
        limit,
        min_window_secs,
        window_secs,
        payout,
        vol_bps: asset.volatility_bps,
        margin_bps: config.premium_margin_bps,
    })
    .ok_or(ProgramError::InvalidArgument)?;
    if premium > max_premium {
        return Err(AirbagError::SlippageExceeded.into());
    }

    token_balance(buyer_token, &vault.mint, buyer.address())?;
    let vault_value = token_balance(custody, &vault.mint, vault_account.address())?;
    if buyer_token.address() == custody.address() {
        return Err(ProgramError::InvalidArgument);
    }
    let asset_side =
        &mut vault.locked_by_asset_side[usize::from(asset.asset_id)][usize::from(side)];
    let new_asset_side = asset_side
        .checked_add(payout)
        .ok_or(ProgramError::ArithmeticOverflow)?;
    let exposure_limit = u128::from(vault_value)
        .checked_mul(u128::from(config.exposure_cap_bps))
        .and_then(|value| value.checked_div(10_000))
        .and_then(|value| u64::try_from(value).ok())
        .ok_or(ProgramError::ArithmeticOverflow)?;
    if new_asset_side > exposure_limit {
        return Err(AirbagError::ExposureCapExceeded.into());
    }
    let new_locked = vault
        .locked
        .checked_add(payout)
        .ok_or(ProgramError::ArithmeticOverflow)?;
    if new_locked > vault_value {
        return Err(AirbagError::VaultInsolvent.into());
    }
    vault.locked = new_locked;
    *asset_side = new_asset_side;

    let start_ts = now
        .checked_add(
            i64::try_from(config.activation_delay_secs)
                .map_err(|_| ProgramError::ArithmeticOverflow)?,
        )
        .ok_or(ProgramError::ArithmeticOverflow)?;
    let expiry_ts = start_ts
        .checked_add(i64::try_from(window_secs).map_err(|_| ProgramError::ArithmeticOverflow)?)
        .ok_or(ProgramError::ArithmeticOverflow)?;

    let nonce_seed = nonce.to_le_bytes();
    let bump_seed = [cover_bump];
    let cover_seeds = [
        Seed::from(COVER_SEED),
        Seed::from(buyer.address().as_ref()),
        Seed::from(&nonce_seed),
        Seed::from(&bump_seed),
    ];
    create_account(
        buyer,
        cover_account,
        system_program,
        &crate::ID,
        Cover::LEN,
        &cover_seeds,
    )?;

    let mut transfer_data = [0; 9];
    transfer_data[0] = 3;
    transfer_data[1..].copy_from_slice(&premium.to_le_bytes());
    let transfer_metas = [
        InstructionAccount::writable(buyer_token.address()),
        InstructionAccount::writable(custody.address()),
        InstructionAccount::readonly_signer(buyer.address()),
    ];
    let transfer = InstructionView {
        program_id: &TOKEN_PROGRAM_ID,
        accounts: &transfer_metas,
        data: &transfer_data,
    };
    invoke(&transfer, &[buyer_token, custody, buyer, token_program])?;

    Cover {
        discriminator: COVER_DISCRIMINATOR,
        owner: *buyer.address(),
        asset_id: asset.asset_id,
        vault: *vault_account.address(),
        side,
        limit,
        payout,
        premium,
        start_ts,
        expiry_ts,
        state: COVER_ACTIVE,
        demo_wick_simulated: false,
        bump: cover_bump,
    }
    .write_to(&mut cover_account.try_borrow_mut()?)?;
    vault.write_to(&mut vault_account.try_borrow_mut()?)?;
    emit_cover_bought(
        &accounts[12..],
        &CoverBoughtEvent {
            cover: *cover_account.address(),
            owner: *buyer.address(),
            asset: *asset_account.address(),
            side,
            limit,
            payout,
            premium,
            start_ts,
            expiry_ts,
        },
    )
}

pub(super) fn load_config(account: &AccountView) -> Result<Config, ProgramError> {
    if !account.owned_by(&crate::ID) || account.address().as_array() != &CONFIG_ADDRESS_AND_BUMP.0 {
        return Err(ProgramError::InvalidAccountOwner);
    }
    let config = Config::read_from(&account.try_borrow()?)?;
    if config.bump != CONFIG_ADDRESS_AND_BUMP.1 {
        return Err(ProgramError::InvalidSeeds);
    }
    Ok(config)
}

pub(super) fn load_asset(account: &AccountView) -> Result<Asset, ProgramError> {
    if !account.owned_by(&crate::ID) {
        return Err(ProgramError::InvalidAccountOwner);
    }
    let asset = Asset::read_from(&account.try_borrow()?)?;
    let (expected, bump) = asset_address_and_bump(asset.asset_id);
    if account.address().as_array() != &expected || asset.bump != bump {
        return Err(ProgramError::InvalidSeeds);
    }
    Ok(asset)
}

fn load_vault(account: &AccountView) -> Result<Vault, ProgramError> {
    if !account.owned_by(&crate::ID) {
        return Err(ProgramError::InvalidAccountOwner);
    }
    let vault = Vault::read_from(&account.try_borrow()?)?;
    let (expected, bump) = vault_address_and_bump(vault.vault_id);
    if account.address().as_array() != &expected || vault.bump != bump {
        return Err(ProgramError::InvalidSeeds);
    }
    Ok(vault)
}

fn oracle_spot(
    pyth_account: &AccountView,
    chainlink_account: &AccountView,
    asset: &Asset,
    now: i64,
    max_staleness: i64,
) -> Result<Price, ProgramError> {
    let pyth = if pyth_account.owned_by(&asset.pyth_owner) {
        parse_pyth_price(&asset.pyth_owner, &pyth_account.try_borrow()?, asset)
            .ok()
            .filter(|price| is_fresh(price.publish_ts, now, max_staleness))
    } else {
        None
    };
    let chainlink = if chainlink_account.owned_by(&asset.chainlink_owner) {
        parse_chainlink_price(
            &asset.chainlink_owner,
            &chainlink_account.try_borrow()?,
            asset,
        )
        .ok()
        .filter(|price| is_fresh(price.publish_ts, now, max_staleness))
    } else {
        None
    };
    match (pyth, chainlink) {
        (Some(pyth), Some(chainlink)) if pyth.publish_ts >= chainlink.publish_ts => Ok(pyth),
        (Some(_), Some(chainlink)) => Ok(chainlink),
        (Some(price), None) | (None, Some(price)) => Ok(price),
        (None, None) => Err(AirbagError::StalePrice.into()),
    }
}

fn demo_tape_price(
    tape_account: &AccountView,
    asset: &Asset,
    now: i64,
    max_staleness: i64,
) -> Result<Price, ProgramError> {
    if tape_account.address() != &asset.tape || !tape_account.owned_by(&crate::ID) {
        return Err(AirbagError::InvalidOracleAccount.into());
    }
    let (expected_tape, bump) = tape_address_and_bump(asset.asset_id);
    if tape_account.address().as_array() != &expected_tape {
        return Err(ProgramError::InvalidSeeds);
    }
    let asset_id_seed = [asset.asset_id];
    let bump_seed = [bump];
    let seeds_with_bump = [PRICE_TAPE_SEED, &asset_id_seed, &bump_seed];
    validate_pda(tape_account, &seeds_with_bump)?;
    let data = tape_account.try_borrow()?;
    let tape = PriceTape::read_from(&data)?;
    if tape.asset_id != asset.asset_id || tape.count == 0 {
        return Err(AirbagError::StalePrice.into());
    }
    let index = if tape.head == 0 {
        PRICE_TAPE_CAPACITY - 1
    } else {
        usize::from(tape.head - 1)
    };
    let offset = PRICE_TAPE_HEADER_LEN
        .checked_add(
            index
                .checked_mul(PRICE_TAPE_ENTRY_LEN)
                .ok_or(ProgramError::ArithmeticOverflow)?,
        )
        .ok_or(ProgramError::ArithmeticOverflow)?;
    let entry = data
        .get(offset..offset + PRICE_TAPE_ENTRY_LEN)
        .ok_or(ProgramError::InvalidAccountData)?;
    let value = u64::from_le_bytes(
        entry[..8]
            .try_into()
            .map_err(|_| ProgramError::InvalidAccountData)?,
    );
    let publish_ts = i64::from(u32::from_le_bytes(
        entry[8..12]
            .try_into()
            .map_err(|_| ProgramError::InvalidAccountData)?,
    ));
    if entry[12] != SOURCE_DEMO || value == 0 || !is_fresh(publish_ts, now, max_staleness) {
        return Err(AirbagError::StalePrice.into());
    }
    Ok(Price {
        value,
        publish_ts,
        source: crate::oracle::PriceSource::Demo,
    })
}

fn is_fresh(publish_ts: i64, now: i64, max_staleness: i64) -> bool {
    publish_ts >= 0
        && now
            .checked_sub(publish_ts)
            .is_some_and(|age| age >= -MAX_FUTURE_SKEW_SECS && age.max(0) <= max_staleness)
}

fn validate_limit(spot: u64, limit: u64, side: u8, min_distance_bps: u16) -> ProgramResult {
    if spot == 0 {
        return Err(AirbagError::StalePrice.into());
    }
    if (side == 0 && limit >= spot) || (side == 1 && limit <= spot) {
        return Err(AirbagError::LimitWrongSide.into());
    }
    let distance = if side == 0 {
        spot.checked_sub(limit)
    } else {
        limit.checked_sub(spot)
    }
    .ok_or(AirbagError::LimitWrongSide)?;
    let required = u128::from(spot)
        .checked_mul(u128::from(min_distance_bps))
        .ok_or(ProgramError::ArithmeticOverflow)?;
    if u128::from(distance)
        .checked_mul(10_000)
        .ok_or(ProgramError::ArithmeticOverflow)?
        < required
    {
        return Err(AirbagError::LimitTooClose.into());
    }
    Ok(())
}

fn read_u64(data: &[u8], offset: usize) -> u64 {
    u64::from_le_bytes(
        data[offset..offset + 8]
            .try_into()
            .expect("length validated"),
    )
}

#[cfg(target_os = "solana")]
fn asset_address_and_bump(asset_id: u8) -> ([u8; 32], u8) {
    let id = [asset_id];
    let (address, bump) = Address::find_program_address(&[b"asset", &id], &crate::ID);
    (*address.as_array(), bump)
}

#[cfg(not(target_os = "solana"))]
fn asset_address_and_bump(asset_id: u8) -> ([u8; 32], u8) {
    ed25519::derive_program_address(&[b"asset", &[asset_id]], crate::ID.as_array())
}

#[cfg(target_os = "solana")]
fn cover_address_and_bump(owner: &Address, nonce: u64) -> ([u8; 32], u8) {
    let nonce = nonce.to_le_bytes();
    let (address, bump) =
        Address::find_program_address(&[COVER_SEED, owner.as_ref(), &nonce], &crate::ID);
    (*address.as_array(), bump)
}

#[cfg(not(target_os = "solana"))]
fn cover_address_and_bump(owner: &Address, nonce: u64) -> ([u8; 32], u8) {
    let nonce = nonce.to_le_bytes();
    ed25519::derive_program_address(&[COVER_SEED, owner.as_ref(), &nonce], crate::ID.as_array())
}

#[cfg(target_os = "solana")]
fn tape_address_and_bump(asset_id: u8) -> ([u8; 32], u8) {
    let id = [asset_id];
    let (address, bump) = Address::find_program_address(&[PRICE_TAPE_SEED, &id], &crate::ID);
    (*address.as_array(), bump)
}

#[cfg(not(target_os = "solana"))]
fn tape_address_and_bump(asset_id: u8) -> ([u8; 32], u8) {
    ed25519::derive_program_address(&[PRICE_TAPE_SEED, &[asset_id]], crate::ID.as_array())
}

#[cfg(target_os = "solana")]
fn vault_address_and_bump(vault_id: u8) -> ([u8; 32], u8) {
    let id = [vault_id];
    let (address, bump) = Address::find_program_address(&[VAULT_SEED, &id], &crate::ID);
    (*address.as_array(), bump)
}

#[cfg(not(target_os = "solana"))]
fn vault_address_and_bump(vault_id: u8) -> ([u8; 32], u8) {
    ed25519::derive_program_address(&[VAULT_SEED, &[vault_id]], crate::ID.as_array())
}
