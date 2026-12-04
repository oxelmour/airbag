//! Price tape initialization and keeper observations.

use const_crypto::ed25519;
use pinocchio::{account::AccountView, error::ProgramError, ProgramResult};

#[cfg(target_os = "solana")]
use pinocchio::Address;

use crate::{
    errors::AirbagError,
    instructions::{
        deposit::validate_pda,
        initialize_vault::{create_account_with_initial_space, SYSTEM_PROGRAM_ID},
    },
    oracle::{parse_chainlink_price, parse_pyth_price, Price, PriceSource},
    state::{
        asset::{Asset, ASSET_SEED, DEMO_KIND, ORACLE_KIND},
        config::{Config, CONFIG_SEED},
        price_tape::{
            PriceTape, PriceTapeEntry, PRICE_TAPE_DISCRIMINATOR, PRICE_TAPE_SEED, SOURCE_CHAINLINK,
            SOURCE_DEMO, SOURCE_PYTH,
        },
    },
};

const CONFIG_ADDRESS_AND_BUMP: ([u8; 32], u8) =
    ed25519::derive_program_address(&[CONFIG_SEED], crate::ID.as_array());

/// Largest data growth the runtime allows in one instruction, for both a
/// CPI allocation and the program's own `resize` (see `create_account_with_initial_space`).
const MAX_RESIZE_INCREASE: usize = 10_240;

/// Bytes allocated by `init_tape`'s CPI (the runtime's per-instruction cap
/// on account growth, shared by CPI allocations and the program's own
/// `resize`, so `init_tape` cannot grow the tape any further itself).
const PRICE_TAPE_INITIAL_LEN: usize = MAX_RESIZE_INCREASE;

/// Create an asset's fixed-size price tape, with the admin paying rent.
pub fn init_tape(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    if !data.is_empty() {
        return Err(ProgramError::InvalidInstructionData);
    }
    let [admin, config_account, asset_account, tape_account, system_program] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !admin.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if !admin.is_writable() || !tape_account.is_writable() {
        return Err(ProgramError::InvalidAccountData);
    }
    let config = load_config(config_account)?;
    if admin.address() != &config.admin {
        return Err(AirbagError::UnauthorizedAdmin.into());
    }
    if system_program.address() != &SYSTEM_PROGRAM_ID || !system_program.executable() {
        return Err(ProgramError::IncorrectProgramId);
    }
    let asset = load_asset(asset_account)?;
    let (expected_tape, bump) = tape_address_and_bump(asset.asset_id);
    if tape_account.address().as_array() != &expected_tape
        || asset.tape.as_array() != &expected_tape
    {
        return Err(ProgramError::InvalidSeeds);
    }
    if !tape_account.owned_by(&SYSTEM_PROGRAM_ID) {
        return Err(AirbagError::TapeAlreadyInitialized.into());
    }
    if !tape_account.is_data_empty() {
        return Err(ProgramError::InvalidAccountData);
    }

    let asset_id_seed = [asset.asset_id];
    let bump_seed = [bump];
    let seeds = [
        pinocchio::cpi::Seed::from(PRICE_TAPE_SEED),
        pinocchio::cpi::Seed::from(&asset_id_seed),
        pinocchio::cpi::Seed::from(&bump_seed),
    ];
    create_account_with_initial_space(
        admin,
        tape_account,
        system_program,
        &crate::ID,
        PriceTape::LEN,
        PRICE_TAPE_INITIAL_LEN,
        &seeds,
    )?;
    // The tape is only 10,240 bytes here; `grow_tape` adds the rest, one
    // 10,240-byte chunk per instruction.
    PriceTape {
        discriminator: PRICE_TAPE_DISCRIMINATOR,
        asset_id: asset.asset_id,
        head: 0,
        count: 0,
        last_ts_pyth: 0,
        last_ts_chainlink: 0,
        last_ts_demo: 0,
    }
    .write_header(&mut tape_account.try_borrow_mut()?)
}

/// Grow a partially initialized tape by up to one runtime chunk.
///
/// `init_tape` leaves the tape at `PRICE_TAPE_INIT_LEN` bytes; call this
/// (admin only) until the tape reaches `PriceTape::LEN`. A tape that is not
/// yet full rejects `observe`, so a half-grown tape can never record prices.
pub fn grow_tape(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    if !data.is_empty() {
        return Err(ProgramError::InvalidInstructionData);
    }
    let [admin, config_account, asset_account, tape_account] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !admin.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if !tape_account.is_writable() {
        return Err(ProgramError::InvalidAccountData);
    }
    let config = load_config(config_account)?;
    if admin.address() != &config.admin {
        return Err(AirbagError::UnauthorizedAdmin.into());
    }
    let asset = load_asset(asset_account)?;
    let (expected_tape, _) = tape_address_and_bump(asset.asset_id);
    if tape_account.address().as_array() != &expected_tape
        || asset.tape.as_array() != &expected_tape
        || !tape_account.owned_by(&crate::ID)
    {
        return Err(ProgramError::InvalidSeeds);
    }
    let current = tape_account.data_len();
    let tape = PriceTape::read_header(&tape_account.try_borrow()?)?;
    if tape.asset_id != asset.asset_id {
        return Err(ProgramError::InvalidAccountData);
    }
    if current >= PriceTape::LEN {
        return Err(AirbagError::TapeAlreadyInitialized.into());
    }
    tape_account.resize((current + MAX_RESIZE_INCREASE).min(PriceTape::LEN))
}

/// Append every newer oracle price for up to three assets.
pub fn observe(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    if !data.is_empty() || accounts.len() < 2 || !(accounts.len() - 2).is_multiple_of(4) {
        return Err(ProgramError::InvalidInstructionData);
    }
    let [keeper, config_account, rest @ ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !keeper.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if config_account.is_writable() {
        return Err(ProgramError::InvalidAccountData);
    }
    let config = load_config(config_account)?;
    if keeper.address() != &config.keeper {
        return Err(AirbagError::UnauthorizedKeeper.into());
    }
    let asset_count = rest.len() / 4;
    if asset_count == 0 || asset_count > 3 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let mut appended = false;
    for group in rest.as_chunks::<4>().0 {
        let [asset_account, tape_account, pyth_account, chainlink_account] = group;
        if asset_account.is_writable()
            || pyth_account.is_writable()
            || chainlink_account.is_writable()
        {
            return Err(ProgramError::InvalidAccountData);
        }
        let asset = load_asset(asset_account)?;
        if asset.kind != ORACLE_KIND {
            if asset.kind != DEMO_KIND {
                return Err(ProgramError::InvalidAccountData);
            }
            continue;
        }
        if asset_account.address().as_array() != &asset_address_and_bump(asset.asset_id).0
            || tape_account.address() != &asset.tape
            || pyth_account.address() != &asset.pyth_account
            || chainlink_account.address() != &asset.chainlink_account
        {
            return Err(AirbagError::InvalidOracleAccount.into());
        }
        if !tape_account.is_writable() {
            return Err(ProgramError::InvalidAccountData);
        }
        let (expected_tape, _) = tape_address_and_bump(asset.asset_id);
        if tape_account.address().as_array() != &expected_tape || !tape_account.owned_by(&crate::ID)
        {
            return Err(ProgramError::InvalidSeeds);
        }
        if !pyth_account.owned_by(&asset.pyth_owner)
            || !chainlink_account.owned_by(&asset.chainlink_owner)
        {
            return Err(AirbagError::InvalidOracleAccount.into());
        }

        let mut tape = PriceTape::read_from(&tape_account.try_borrow()?)?;
        if tape.asset_id != asset.asset_id {
            return Err(ProgramError::InvalidAccountData);
        }
        let pyth = match parse_pyth_price(&asset.pyth_owner, &pyth_account.try_borrow()?, &asset) {
            Ok(price) => Some(price),
            Err(error) if error == AirbagError::OracleConfidenceTooWide.into() => None,
            Err(error) => return Err(error),
        };
        let chainlink = parse_chainlink_price(
            &asset.chainlink_owner,
            &chainlink_account.try_borrow()?,
            &asset,
        )?;
        let mut tape_data = tape_account.try_borrow_mut()?;
        if let Some(pyth) = pyth {
            if append_if_new(&mut tape, &mut tape_data, pyth)? {
                appended = true;
            }
        }
        if append_if_new(&mut tape, &mut tape_data, chainlink)? {
            appended = true;
        }
    }
    if appended {
        Ok(())
    } else {
        Err(AirbagError::NothingNew.into())
    }
}

fn append_if_new(
    tape: &mut PriceTape,
    data: &mut [u8],
    price: Price,
) -> Result<bool, ProgramError> {
    if price.publish_ts < 0 || price.publish_ts > i64::from(u32::MAX) {
        return Err(ProgramError::InvalidInstructionData);
    }
    let ts = u32::try_from(price.publish_ts).map_err(|_| ProgramError::InvalidInstructionData)?;
    let last = match price.source {
        PriceSource::Pyth => tape.last_ts_pyth,
        PriceSource::Chainlink => tape.last_ts_chainlink,
        PriceSource::Demo => tape.last_ts_demo,
    };
    if ts <= last {
        return Ok(false);
    }
    let source = match price.source {
        PriceSource::Pyth => SOURCE_PYTH,
        PriceSource::Chainlink => SOURCE_CHAINLINK,
        PriceSource::Demo => SOURCE_DEMO,
    };
    tape.append(
        data,
        PriceTapeEntry {
            price: price.value,
            ts,
            source,
        },
    )?;
    Ok(true)
}

fn load_config(config_account: &AccountView) -> Result<Config, ProgramError> {
    if !config_account.owned_by(&crate::ID)
        || config_account.address().as_array() != &CONFIG_ADDRESS_AND_BUMP.0
    {
        return Err(ProgramError::InvalidAccountOwner);
    }
    let config = Config::read_from(&config_account.try_borrow()?)?;
    super::deposit::validate_pda(config_account, &[CONFIG_SEED, &[config.bump]])?;
    Ok(config)
}

fn load_asset(asset_account: &AccountView) -> Result<Asset, ProgramError> {
    if !asset_account.owned_by(&crate::ID) {
        return Err(ProgramError::InvalidAccountOwner);
    }
    let asset = Asset::read_from(&asset_account.try_borrow()?)?;
    validate_pda(
        asset_account,
        &[ASSET_SEED, &[asset.asset_id], &[asset.bump]],
    )?;
    Ok(asset)
}

#[cfg(target_os = "solana")]
fn asset_address_and_bump(asset_id: u8) -> ([u8; 32], u8) {
    let (address, bump) = Address::find_program_address(&[ASSET_SEED, &[asset_id]], &crate::ID);
    (*address.as_array(), bump)
}

#[cfg(not(target_os = "solana"))]
fn asset_address_and_bump(asset_id: u8) -> ([u8; 32], u8) {
    ed25519::derive_program_address(&[ASSET_SEED, &[asset_id]], crate::ID.as_array())
}

#[cfg(target_os = "solana")]
fn tape_address_and_bump(asset_id: u8) -> ([u8; 32], u8) {
    let (address, bump) =
        Address::find_program_address(&[PRICE_TAPE_SEED, &[asset_id]], &crate::ID);
    (*address.as_array(), bump)
}

#[cfg(not(target_os = "solana"))]
fn tape_address_and_bump(asset_id: u8) -> ([u8; 32], u8) {
    ed25519::derive_program_address(&[PRICE_TAPE_SEED, &[asset_id]], crate::ID.as_array())
}
