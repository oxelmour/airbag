//! Controlled DEMO-SOL prices and permissionless, single-use wick simulation.

use const_crypto::ed25519;
use pinocchio::{
    account::AccountView,
    error::ProgramError,
    sysvars::{clock::Clock, Sysvar},
    ProgramResult,
};

use super::{
    buy_cover::{load_asset, load_config},
    deposit::validate_pda,
    trigger::tape_address_and_bump,
};
use crate::{
    errors::AirbagError,
    events::{
        emit_demo_price_set, emit_demo_wick_simulated, validate_event_accounts, DemoPriceSetEvent,
        DemoWickSimulatedEvent,
    },
    state::{
        asset::{Asset, DEMO_KIND},
        cover::{Cover, COVER_ACTIVE, COVER_SEED},
        price_tape::{PriceTape, PriceTapeEntry, SOURCE_DEMO},
        vault::{DEMO_VAULT_ID, VAULT_SEED},
    },
};

const DEMO_ASSET_ID: u8 = 3;
const DEMO_VAULT: ([u8; 32], u8) =
    ed25519::derive_program_address(&[VAULT_SEED, &[DEMO_VAULT_ID]], crate::ID.as_array());

pub fn set_demo_price(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    let price = u64::from_le_bytes(
        data.try_into()
            .map_err(|_| ProgramError::InvalidInstructionData)?,
    );
    if price == 0 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let [authority, config_account, asset_account, tape_account, event_authority, program] =
        accounts
    else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !authority.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if config_account.is_writable() || asset_account.is_writable() {
        return Err(ProgramError::InvalidAccountData);
    }
    validate_events(event_authority, program)?;
    let config = load_config(config_account)?;
    if authority.address() != &config.demo_authority {
        return Err(AirbagError::UnauthorizedDemoAuthority.into());
    }
    let asset = load_demo_asset(asset_account)?;
    let ts = clock_ts()?;
    append_demo_price(tape_account, &asset, price, ts)?;
    emit_demo_price_set(
        &accounts[4..],
        &DemoPriceSetEvent {
            asset: *asset_account.address(),
            price,
            ts: i64::from(ts),
        },
    )
}

pub fn simulate_wick(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    let nonce: [u8; 8] = data
        .try_into()
        .map_err(|_| ProgramError::InvalidInstructionData)?;
    let [caller, cover_account, asset_account, tape_account, event_authority, program] = accounts
    else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !caller.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if !cover_account.is_writable() || asset_account.is_writable() {
        return Err(ProgramError::InvalidAccountData);
    }
    validate_events(event_authority, program)?;
    if !cover_account.owned_by(&crate::ID) {
        return Err(ProgramError::InvalidAccountOwner);
    }
    let mut cover = Cover::read_from(&cover_account.try_borrow()?)?;
    validate_pda(
        cover_account,
        &[COVER_SEED, cover.owner.as_ref(), &nonce, &[cover.bump]],
    )?;
    let asset = load_demo_asset(asset_account)?;
    if cover.asset_id != asset.asset_id || cover.vault != asset.vault {
        return Err(AirbagError::NotDemoAsset.into());
    }
    let ts = clock_ts()?;
    let now = i64::from(ts);
    if cover.state != COVER_ACTIVE || now < cover.start_ts || now >= cover.expiry_ts {
        return Err(AirbagError::NotActive.into());
    }
    if cover.demo_wick_simulated {
        return Err(AirbagError::DemoWickAlreadySimulated.into());
    }
    // Round away from the limit so even the smallest representable barrier is crossed.
    let distance = cover
        .limit
        .checked_div(500)
        .and_then(|whole| whole.checked_add(u64::from(!cover.limit.is_multiple_of(500))))
        .ok_or(ProgramError::ArithmeticOverflow)?;
    let price = if cover.side == 0 {
        cover.limit.checked_sub(distance)
    } else {
        cover.limit.checked_add(distance)
    }
    .filter(|price| *price > 0)
    .ok_or(ProgramError::ArithmeticOverflow)?;
    append_demo_price(tape_account, &asset, price, ts)?;
    cover.demo_wick_simulated = true;
    cover.write_to(&mut cover_account.try_borrow_mut()?)?;
    emit_demo_wick_simulated(
        &accounts[4..],
        &DemoWickSimulatedEvent {
            cover: *cover_account.address(),
            price,
            ts: now,
        },
    )
}

fn load_demo_asset(account: &AccountView) -> Result<Asset, ProgramError> {
    let asset = load_asset(account)?;
    if asset.kind != DEMO_KIND
        || asset.asset_id != DEMO_ASSET_ID
        || asset.vault.as_array() != &DEMO_VAULT.0
    {
        return Err(AirbagError::NotDemoAsset.into());
    }
    Ok(asset)
}

fn clock_ts() -> Result<u32, ProgramError> {
    u32::try_from(Clock::get()?.unix_timestamp).map_err(|_| ProgramError::InvalidInstructionData)
}

fn validate_events(authority: &AccountView, program: &AccountView) -> ProgramResult {
    if authority.is_writable() || program.is_writable() {
        return Err(ProgramError::InvalidAccountData);
    }
    validate_event_accounts(authority, program)
}

fn append_demo_price(account: &AccountView, asset: &Asset, price: u64, ts: u32) -> ProgramResult {
    if !account.is_writable() {
        return Err(ProgramError::InvalidAccountData);
    }
    if !account.owned_by(&crate::ID) {
        return Err(ProgramError::InvalidAccountOwner);
    }
    if account.address() != &asset.tape
        || account.address().as_array() != &tape_address_and_bump(asset.asset_id).0
    {
        return Err(ProgramError::InvalidSeeds);
    }
    let mut data = account.try_borrow_mut()?;
    let mut tape = PriceTape::read_from(&data)?;
    if tape.asset_id != asset.asset_id {
        return Err(ProgramError::InvalidAccountData);
    }
    // Demo calls can share a clock second (including different covers' wicks).
    if ts < tape.last_ts_demo {
        return Err(AirbagError::NothingNew.into());
    }
    tape.append(
        &mut data,
        PriceTapeEntry {
            price,
            ts,
            source: SOURCE_DEMO,
        },
    )
}
