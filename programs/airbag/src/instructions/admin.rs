//! Admin-only updates to the global Config PDA.

use const_crypto::ed25519;
use pinocchio::{account::AccountView, error::ProgramError, Address, ProgramResult};

use crate::{
    errors::AirbagError,
    state::config::{
        Config, CONFIG_SEED, EXPOSURE_CAP_MAX_BPS, EXPOSURE_CAP_MIN_BPS, PREMIUM_MARGIN_MAX_BPS,
        PREMIUM_MARGIN_MIN_BPS,
    },
};

const CONFIG_ADDRESS_AND_BUMP: ([u8; 32], u8) =
    ed25519::derive_program_address(&[CONFIG_SEED], crate::ID.as_array());

/// Set both tunable values, requiring each to remain within its hard-coded bounds.
pub fn set_params(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    if data.len() != 4 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let (admin, config_account) = validate_admin_config(accounts)?;
    let premium_margin_bps = read_u16(&data[..2]);
    let exposure_cap_bps = read_u16(&data[2..4]);

    if !(PREMIUM_MARGIN_MIN_BPS..=PREMIUM_MARGIN_MAX_BPS).contains(&premium_margin_bps)
        || !(EXPOSURE_CAP_MIN_BPS..=EXPOSURE_CAP_MAX_BPS).contains(&exposure_cap_bps)
    {
        return Err(AirbagError::ParamOutOfBounds.into());
    }

    let mut config = load_config(admin, config_account)?;
    config.premium_margin_bps = premium_margin_bps;
    config.exposure_cap_bps = exposure_cap_bps;
    write_config(config_account, &config)
}

/// Stop new cover purchases. Buy handlers enforce the flag when that instruction is added.
pub fn pause(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    if !data.is_empty() {
        return Err(ProgramError::InvalidInstructionData);
    }
    update_paused(accounts, true)
}

/// Resume new cover purchases.
pub fn unpause(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    if !data.is_empty() {
        return Err(ProgramError::InvalidInstructionData);
    }
    update_paused(accounts, false)
}

fn update_paused(accounts: &[AccountView], paused: bool) -> ProgramResult {
    let (admin, config_account) = validate_admin_config(accounts)?;
    let mut config = load_config(admin, config_account)?;
    config.paused = paused;
    write_config(config_account, &config)
}

/// Rotate the keeper key while retaining the admin authority.
pub fn set_keeper(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    if data.len() != 32 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let (admin, config_account) = validate_admin_config(accounts)?;
    let mut config = load_config(admin, config_account)?;
    let keeper = data
        .try_into()
        .map_err(|_| ProgramError::InvalidInstructionData)?;
    config.keeper = Address::new_from_array(keeper);
    write_config(config_account, &config)
}

fn validate_admin_config(
    accounts: &[AccountView],
) -> Result<(&AccountView, &AccountView), ProgramError> {
    let [admin, config] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !admin.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if !config.is_writable() {
        return Err(ProgramError::InvalidAccountData);
    }
    if !config.owned_by(&crate::ID) {
        return Err(ProgramError::InvalidAccountOwner);
    }
    if config.address().as_array() != &CONFIG_ADDRESS_AND_BUMP.0 {
        return Err(ProgramError::InvalidSeeds);
    }

    Ok((admin, config))
}

fn load_config(admin: &AccountView, config_account: &AccountView) -> Result<Config, ProgramError> {
    let data = config_account.try_borrow()?;
    let config = Config::read_from(&data)?;
    super::deposit::validate_pda(config_account, &[CONFIG_SEED, &[config.bump]])?;
    if admin.address() != &config.admin {
        return Err(AirbagError::UnauthorizedAdmin.into());
    }
    Ok(config)
}

fn write_config(config_account: &AccountView, config: &Config) -> ProgramResult {
    config.write_to(&mut config_account.try_borrow_mut()?)
}

fn read_u16(bytes: &[u8]) -> u16 {
    u16::from_le_bytes([bytes[0], bytes[1]])
}
