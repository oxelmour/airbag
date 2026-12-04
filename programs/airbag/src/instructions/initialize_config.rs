use const_crypto::ed25519;
use pinocchio::{account::AccountView, cpi::Seed, error::ProgramError, Address, ProgramResult};

use crate::{
    errors::AirbagError,
    state::config::{Config, CONFIG_SEED},
};

const SYSTEM_PROGRAM_ID: Address = Address::new_from_array([0; 32]);
const INITIALIZE_CONFIG_DATA_LEN: usize = 3 * 32;
const LOADER_ID: Address = Address::new_from_array([
    2, 168, 246, 145, 78, 136, 161, 176, 226, 16, 21, 62, 247, 99, 174, 43, 0, 194, 185, 61, 22,
    193, 36, 210, 192, 83, 122, 16, 4, 128, 0, 0,
]);
const PROGRAM_DATA: ([u8; 32], u8) =
    ed25519::derive_program_address(&[crate::ID.as_array()], LOADER_ID.as_array());
const CONFIG_ADDRESS_AND_BUMP: ([u8; 32], u8) =
    ed25519::derive_program_address(&[CONFIG_SEED], crate::ID.as_array());

pub fn initialize_config(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    if data.len() != INITIALIZE_CONFIG_DATA_LEN {
        return Err(ProgramError::InvalidInstructionData);
    }
    let [payer, config, system_program, program_data] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };

    if !payer.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if !payer.is_writable() || !config.is_writable() {
        return Err(ProgramError::InvalidAccountData);
    }
    if system_program.address() != &SYSTEM_PROGRAM_ID || !system_program.executable() {
        return Err(ProgramError::IncorrectProgramId);
    }
    if program_data.is_writable() {
        return Err(ProgramError::InvalidAccountData);
    }
    if program_data.address().as_array() != &PROGRAM_DATA.0 {
        return Err(ProgramError::InvalidSeeds);
    }
    if !program_data.owned_by(&LOADER_ID) {
        return Err(ProgramError::InvalidAccountOwner);
    }
    {
        let metadata = program_data.try_borrow()?;
        if metadata.len() < 45 || metadata[..4] != 3u32.to_le_bytes() {
            return Err(ProgramError::InvalidAccountData);
        }
        if metadata[12] != 1 || &metadata[13..45] != payer.address().as_array() {
            return Err(AirbagError::UnauthorizedAdmin.into());
        }
    }

    let (expected_config, bump) = CONFIG_ADDRESS_AND_BUMP;
    if config.address().as_array() != &expected_config {
        return Err(ProgramError::InvalidSeeds);
    }
    if !config.owned_by(&SYSTEM_PROGRAM_ID) {
        return Err(AirbagError::ConfigAlreadyInitialized.into());
    }
    if !config.is_data_empty() {
        return Err(ProgramError::InvalidAccountData);
    }

    let admin = read_address(&data[..32])?;
    let keeper = read_address(&data[32..64])?;
    let demo_authority = read_address(&data[64..96])?;
    if [admin, keeper, demo_authority].contains(&Address::default()) {
        return Err(ProgramError::InvalidInstructionData);
    }
    let bump_seed = [bump];
    let seeds = [Seed::from(CONFIG_SEED), Seed::from(&bump_seed)];
    super::initialize_vault::create_account(
        payer,
        config,
        system_program,
        &crate::ID,
        Config::LEN,
        &seeds,
    )?;

    let account_data = Config::with_defaults(admin, keeper, demo_authority, bump);
    account_data.write_to(&mut config.try_borrow_mut()?)
}

fn read_address(bytes: &[u8]) -> Result<Address, ProgramError> {
    let address = bytes
        .try_into()
        .map_err(|_| ProgramError::InvalidInstructionData)?;
    Ok(Address::new_from_array(address))
}
