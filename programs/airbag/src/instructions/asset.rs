//! Asset creation and keeper-controlled volatility updates.

use const_crypto::ed25519;
use pinocchio::{
    account::AccountView,
    cpi::{invoke_signed, Seed, Signer},
    error::ProgramError,
    instruction::{InstructionAccount, InstructionView},
    sysvars::{rent::Rent, Sysvar},
    Address, ProgramResult,
};

use crate::{
    errors::AirbagError,
    state::{
        asset::{Asset, ASSET_DISCRIMINATOR, ASSET_SEED, DEMO_KIND, ORACLE_KIND},
        config::{Config, CONFIG_SEED},
    },
};

const SYSTEM_PROGRAM_ID: Address = Address::new_from_array([0; 32]);
const ADD_ASSET_DATA_LEN: usize = 2 + 7 * 32;
const CREATE_ACCOUNT_DATA_LEN: usize = 4 + 8 + 8 + 32;
const CONFIG_ADDRESS_AND_BUMP: ([u8; 32], u8) =
    ed25519::derive_program_address(&[CONFIG_SEED], crate::ID.as_array());

/// Create an Asset PDA, with the admin paying its rent.
pub fn add_asset(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    if data.len() != ADD_ASSET_DATA_LEN {
        return Err(ProgramError::InvalidInstructionData);
    }
    let [admin, config_account, asset_account, system_program] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !admin.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if !admin.is_writable() || !asset_account.is_writable() {
        return Err(ProgramError::InvalidAccountData);
    }
    let config = load_config(config_account)?;
    if admin.address() != &config.admin {
        return Err(AirbagError::UnauthorizedAdmin.into());
    }
    if system_program.address() != &SYSTEM_PROGRAM_ID || !system_program.executable() {
        return Err(ProgramError::IncorrectProgramId);
    }

    let mut offset = 0;
    let asset_id = read_u8(data, &mut offset)?;
    let kind = read_u8(data, &mut offset)?;
    let vault = read_address(data, &mut offset)?;
    let pyth_account = read_address(data, &mut offset)?;
    let pyth_owner = read_address(data, &mut offset)?;
    let pyth_feed_id = read_array(data, &mut offset)?;
    let chainlink_account = read_address(data, &mut offset)?;
    let chainlink_owner = read_address(data, &mut offset)?;
    let tape = read_address(data, &mut offset)?;

    validate_oracles(
        kind,
        pyth_account,
        pyth_owner,
        &pyth_feed_id,
        chainlink_account,
        chainlink_owner,
    )?;
    let (expected_asset, bump) = asset_address_and_bump(asset_id);
    if asset_account.address().as_array() != &expected_asset {
        return Err(ProgramError::InvalidSeeds);
    }
    if !asset_account.owned_by(&SYSTEM_PROGRAM_ID) {
        return Err(ProgramError::InvalidAccountOwner);
    }
    if !asset_account.is_data_empty() {
        return Err(ProgramError::InvalidAccountData);
    }

    create_asset_account(admin, asset_account, system_program, asset_id, bump)?;
    let asset = Asset {
        discriminator: ASSET_DISCRIMINATOR,
        asset_id,
        kind,
        vault,
        pyth_account,
        pyth_owner,
        pyth_feed_id,
        chainlink_account,
        chainlink_owner,
        tape,
        volatility_bps: config.vol_min_bps,
        bump,
    };
    asset.write_to(&mut asset_account.try_borrow_mut()?)
}

/// Set an asset's volatility, clamping the keeper input to Config's configured range.
pub fn set_volatility(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    if data.len() != 2 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let [keeper, config_account, asset_account] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !keeper.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if !asset_account.is_writable() {
        return Err(ProgramError::InvalidAccountData);
    }
    let config = load_config(config_account)?;
    if keeper.address() != &config.keeper {
        return Err(AirbagError::UnauthorizedKeeper.into());
    }
    if config.vol_min_bps > config.vol_max_bps {
        return Err(ProgramError::InvalidAccountData);
    }
    if !asset_account.owned_by(&crate::ID) {
        return Err(ProgramError::InvalidAccountOwner);
    }

    let mut asset = Asset::read_from(&asset_account.try_borrow()?)?;
    let (expected_asset, expected_bump) = asset_address_and_bump(asset.asset_id);
    if asset_account.address().as_array() != &expected_asset || asset.bump != expected_bump {
        return Err(ProgramError::InvalidSeeds);
    }

    let requested_volatility_bps = read_u16(data, 0);
    asset.volatility_bps = requested_volatility_bps.clamp(config.vol_min_bps, config.vol_max_bps);
    asset.write_to(&mut asset_account.try_borrow_mut()?)
}

fn load_config(config_account: &AccountView) -> Result<Config, ProgramError> {
    if !config_account.owned_by(&crate::ID) {
        return Err(ProgramError::InvalidAccountOwner);
    }
    if config_account.address().as_array() != &CONFIG_ADDRESS_AND_BUMP.0 {
        return Err(ProgramError::InvalidSeeds);
    }
    let config = Config::read_from(&config_account.try_borrow()?)?;
    super::deposit::validate_pda(config_account, &[CONFIG_SEED, &[config.bump]])?;
    Ok(config)
}

fn validate_oracles(
    kind: u8,
    pyth_account: Address,
    pyth_owner: Address,
    pyth_feed_id: &[u8; 32],
    chainlink_account: Address,
    chainlink_owner: Address,
) -> ProgramResult {
    match kind {
        ORACLE_KIND => {
            if pyth_account == Address::default()
                || pyth_owner == Address::default()
                || pyth_feed_id == &[0; 32]
                || chainlink_account == Address::default()
                || chainlink_owner == Address::default()
            {
                return Err(ProgramError::InvalidInstructionData);
            }
        }
        DEMO_KIND => {
            if pyth_account != Address::default()
                || pyth_owner != Address::default()
                || pyth_feed_id != &[0; 32]
                || chainlink_account != Address::default()
                || chainlink_owner != Address::default()
            {
                return Err(ProgramError::InvalidInstructionData);
            }
        }
        _ => return Err(ProgramError::InvalidInstructionData),
    }
    Ok(())
}

#[cfg(target_os = "solana")]
fn asset_address_and_bump(asset_id: u8) -> ([u8; 32], u8) {
    let asset_id_seed = [asset_id];
    let (address, bump) = Address::find_program_address(&[ASSET_SEED, &asset_id_seed], &crate::ID);
    (*address.as_array(), bump)
}

#[cfg(not(target_os = "solana"))]
fn asset_address_and_bump(asset_id: u8) -> ([u8; 32], u8) {
    let asset_id_seed = [asset_id];
    ed25519::derive_program_address(&[ASSET_SEED, &asset_id_seed], crate::ID.as_array())
}

fn create_asset_account(
    admin: &AccountView,
    asset: &AccountView,
    system_program: &AccountView,
    asset_id: u8,
    bump: u8,
) -> ProgramResult {
    let rent = Rent::get()?;
    let lamports = rent.try_minimum_balance(Asset::LEN)?;
    let space = u64::try_from(Asset::LEN).map_err(|_| ProgramError::InvalidAccountData)?;
    let mut data = [0; CREATE_ACCOUNT_DATA_LEN];
    data[..4].copy_from_slice(&0u32.to_le_bytes());
    data[4..12].copy_from_slice(&lamports.to_le_bytes());
    data[12..20].copy_from_slice(&space.to_le_bytes());
    data[20..52].copy_from_slice(crate::ID.as_array());

    let metas = [
        InstructionAccount::writable_signer(admin.address()),
        InstructionAccount::writable_signer(asset.address()),
    ];
    let instruction = InstructionView {
        program_id: &SYSTEM_PROGRAM_ID,
        accounts: &metas,
        data: &data,
    };
    let asset_id_seed = [asset_id];
    let bump_seed = [bump];
    let seeds = [
        Seed::from(ASSET_SEED),
        Seed::from(&asset_id_seed),
        Seed::from(&bump_seed),
    ];
    let signer = Signer::from(&seeds);
    invoke_signed(&instruction, &[admin, asset, system_program], &[signer])
}

fn read_u8(data: &[u8], offset: &mut usize) -> Result<u8, ProgramError> {
    let value = *data
        .get(*offset)
        .ok_or(ProgramError::InvalidInstructionData)?;
    *offset += 1;
    Ok(value)
}

fn read_address(data: &[u8], offset: &mut usize) -> Result<Address, ProgramError> {
    let bytes = read_array(data, offset)?;
    Ok(Address::new_from_array(bytes))
}

fn read_array(data: &[u8], offset: &mut usize) -> Result<[u8; 32], ProgramError> {
    let end = offset
        .checked_add(32)
        .ok_or(ProgramError::InvalidInstructionData)?;
    let bytes = data
        .get(*offset..end)
        .ok_or(ProgramError::InvalidInstructionData)?
        .try_into()
        .map_err(|_| ProgramError::InvalidInstructionData)?;
    *offset = end;
    Ok(bytes)
}

fn read_u16(data: &[u8], offset: usize) -> u16 {
    u16::from_le_bytes([data[offset], data[offset + 1]])
}
