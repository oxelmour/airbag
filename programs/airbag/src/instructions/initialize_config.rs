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
    state::config::{Config, CONFIG_SEED},
};

const SYSTEM_PROGRAM_ID: Address = Address::new_from_array([0; 32]);
const INITIALIZE_CONFIG_DATA_LEN: usize = 3 * 32;
const CREATE_ACCOUNT_DATA_LEN: usize = 4 + 8 + 8 + 32;
const CONFIG_ADDRESS_AND_BUMP: ([u8; 32], u8) =
    ed25519::derive_program_address(&[CONFIG_SEED], crate::ID.as_array());

pub fn initialize_config(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    if data.len() != INITIALIZE_CONFIG_DATA_LEN {
        return Err(ProgramError::InvalidInstructionData);
    }
    let [payer, config, system_program] = accounts else {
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
    create_config_account(payer, config, system_program, bump)?;

    let account_data = Config::with_defaults(admin, keeper, demo_authority, bump);
    account_data.write_to(&mut config.try_borrow_mut()?)
}

fn create_config_account(
    payer: &AccountView,
    config: &AccountView,
    system_program: &AccountView,
    bump: u8,
) -> ProgramResult {
    let rent = Rent::get()?;
    let lamports = rent.try_minimum_balance(Config::LEN)?;
    let mut data = [0; CREATE_ACCOUNT_DATA_LEN];
    data[..4].copy_from_slice(&0u32.to_le_bytes());
    data[4..12].copy_from_slice(&lamports.to_le_bytes());
    data[12..20].copy_from_slice(&(Config::LEN as u64).to_le_bytes());
    data[20..52].copy_from_slice(crate::ID.as_array());

    let metas = [
        InstructionAccount::writable_signer(payer.address()),
        InstructionAccount::writable_signer(config.address()),
    ];
    let instruction = InstructionView {
        program_id: &SYSTEM_PROGRAM_ID,
        accounts: &metas,
        data: &data,
    };
    let bump_seed = [bump];
    let seeds = [Seed::from(CONFIG_SEED), Seed::from(&bump_seed)];
    let signer = Signer::from(&seeds);
    invoke_signed(&instruction, &[payer, config, system_program], &[signer])
}

fn read_address(bytes: &[u8]) -> Result<Address, ProgramError> {
    let address = bytes
        .try_into()
        .map_err(|_| ProgramError::InvalidInstructionData)?;
    Ok(Address::new_from_array(address))
}
