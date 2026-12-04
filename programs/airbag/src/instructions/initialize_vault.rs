//! Admin-only creation of main/demo accounting and SPL custody accounts.

use const_crypto::ed25519;
use pinocchio::{
    account::AccountView,
    cpi::{invoke, invoke_signed, Seed, Signer},
    error::ProgramError,
    instruction::{InstructionAccount, InstructionView},
    sysvars::{rent::Rent, Sysvar},
    Address, ProgramResult,
};

use crate::{
    errors::AirbagError,
    state::{
        config::{Config, CONFIG_SEED},
        vault::{
            Vault, DEMO_VAULT_ID, MAIN_VAULT_ID, VAULT_DISCRIMINATOR, VAULT_SEED, VAULT_TOKEN_SEED,
        },
    },
};

pub(super) const SYSTEM_PROGRAM_ID: Address = Address::new_from_array([0; 32]);
// Standard SPL Token only; no Token-2022 extension semantics.
pub(super) const TOKEN_PROGRAM_ID: Address = Address::new_from_array([
    6, 221, 246, 225, 215, 101, 161, 147, 217, 203, 225, 70, 206, 235, 121, 172, 28, 180, 133, 237,
    95, 91, 55, 145, 58, 140, 245, 133, 126, 255, 0, 169,
]);
const TOKEN_ACCOUNT_LEN: usize = 165;
const CONFIG_ADDRESS_AND_BUMP: ([u8; 32], u8) =
    ed25519::derive_program_address(&[CONFIG_SEED], crate::ID.as_array());

pub fn initialize_vault(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    if data.len() != 33 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let [admin, config_account, vault_account, mint, token_account, system_program, token_program] =
        accounts
    else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !admin.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if !admin.is_writable()
        || !vault_account.is_writable()
        || !token_account.is_writable()
        || config_account.is_writable()
        || mint.is_writable()
    {
        return Err(ProgramError::InvalidAccountData);
    }
    if !config_account.owned_by(&crate::ID) {
        return Err(ProgramError::InvalidAccountOwner);
    }
    if config_account.address().as_array() != &CONFIG_ADDRESS_AND_BUMP.0 {
        return Err(ProgramError::InvalidSeeds);
    }
    let config = Config::read_from(&config_account.try_borrow()?)?;
    super::deposit::validate_pda(config_account, &[CONFIG_SEED, &[config.bump]])?;
    if admin.address() != &config.admin {
        return Err(AirbagError::UnauthorizedAdmin.into());
    }
    if system_program.address() != &SYSTEM_PROGRAM_ID
        || !system_program.executable()
        || token_program.address() != &TOKEN_PROGRAM_ID
        || !token_program.executable()
    {
        return Err(ProgramError::IncorrectProgramId);
    }
    let vault_id = data[0];
    if vault_id != MAIN_VAULT_ID && vault_id != DEMO_VAULT_ID {
        return Err(ProgramError::InvalidInstructionData);
    }
    if mint.address().as_array() != &data[1..33] {
        return Err(ProgramError::InvalidInstructionData);
    }
    if !mint.owned_by(&TOKEN_PROGRAM_ID) {
        return Err(ProgramError::InvalidAccountOwner);
    }
    {
        let mint_data = mint.try_borrow()?;
        if mint_data.len() != 82 || mint_data[44] != 6 || mint_data[45] != 1 {
            return Err(ProgramError::InvalidAccountData);
        }
    }
    let (expected_vault, bump) = address_and_bump(VAULT_SEED, vault_id);
    let (expected_token, token_bump) = address_and_bump(VAULT_TOKEN_SEED, vault_id);
    if vault_account.address().as_array() != &expected_vault
        || token_account.address().as_array() != &expected_token
    {
        return Err(ProgramError::InvalidSeeds);
    }
    if !vault_account.owned_by(&SYSTEM_PROGRAM_ID) {
        return Err(AirbagError::VaultAlreadyInitialized.into());
    }
    if !token_account.owned_by(&SYSTEM_PROGRAM_ID) {
        return Err(ProgramError::InvalidAccountOwner);
    }
    if !vault_account.is_data_empty() || !token_account.is_data_empty() {
        return Err(ProgramError::InvalidAccountData);
    }

    let id_seed = [vault_id];
    let bump_seed = [bump];
    let vault_seeds = [
        Seed::from(VAULT_SEED),
        Seed::from(&id_seed),
        Seed::from(&bump_seed),
    ];
    create_account(
        admin,
        vault_account,
        system_program,
        &crate::ID,
        Vault::LEN,
        &vault_seeds,
    )?;
    let token_bump_seed = [token_bump];
    let token_seeds = [
        Seed::from(VAULT_TOKEN_SEED),
        Seed::from(&id_seed),
        Seed::from(&token_bump_seed),
    ];
    create_account(
        admin,
        token_account,
        system_program,
        &TOKEN_PROGRAM_ID,
        TOKEN_ACCOUNT_LEN,
        &token_seeds,
    )?;

    // SPL InitializeAccount3: authority in instruction data, so no authority signature is needed.
    let mut initialize_data = [0; 33];
    initialize_data[0] = 18;
    initialize_data[1..].copy_from_slice(vault_account.address().as_array());
    let metas = [
        InstructionAccount::writable(token_account.address()),
        InstructionAccount::readonly(mint.address()),
    ];
    let instruction = InstructionView {
        program_id: &TOKEN_PROGRAM_ID,
        accounts: &metas,
        data: &initialize_data,
    };
    invoke(&instruction, &[token_account, mint, token_program])?;

    Vault {
        discriminator: VAULT_DISCRIMINATOR,
        vault_id,
        mint: *mint.address(),
        token_account: *token_account.address(),
        total_shares: 0,
        locked: 0,
        locked_by_asset_side: [[0; 2]; 4],
        bump,
    }
    .write_to(&mut vault_account.try_borrow_mut()?)
}

#[cfg(target_os = "solana")]
fn address_and_bump(seed: &[u8], vault_id: u8) -> ([u8; 32], u8) {
    let (address, bump) = Address::find_program_address(&[seed, &[vault_id]], &crate::ID);
    (*address.as_array(), bump)
}

#[cfg(not(target_os = "solana"))]
fn address_and_bump(seed: &[u8], vault_id: u8) -> ([u8; 32], u8) {
    ed25519::derive_program_address(&[seed, &[vault_id]], crate::ID.as_array())
}

pub(crate) fn create_account(
    admin: &AccountView,
    account: &AccountView,
    system_program: &AccountView,
    owner: &Address,
    space: usize,
    seeds: &[Seed],
) -> ProgramResult {
    let rent = Rent::get()?.try_minimum_balance(space)?;
    let space = u64::try_from(space).map_err(|_| ProgramError::InvalidAccountData)?;
    // A third party can send lamports to either PDA before initialization. Top up only
    // the deficit, then allocate and assign instead of failing CreateAccount's in-use check.
    if account.lamports() != 0 {
        if account.lamports() < rent {
            let deficit = rent
                .checked_sub(account.lamports())
                .ok_or(ProgramError::ArithmeticOverflow)?;
            let mut transfer_data = [0; 12];
            transfer_data[..4].copy_from_slice(&2u32.to_le_bytes());
            transfer_data[4..].copy_from_slice(&deficit.to_le_bytes());
            let metas = [
                InstructionAccount::writable_signer(admin.address()),
                InstructionAccount::writable(account.address()),
            ];
            let transfer = InstructionView {
                program_id: &SYSTEM_PROGRAM_ID,
                accounts: &metas,
                data: &transfer_data,
            };
            invoke(&transfer, &[admin, account, system_program])?;
        }
        let metas = [InstructionAccount::writable_signer(account.address())];
        let mut allocate_data = [0; 12];
        allocate_data[..4].copy_from_slice(&8u32.to_le_bytes());
        allocate_data[4..].copy_from_slice(&space.to_le_bytes());
        let allocate = InstructionView {
            program_id: &SYSTEM_PROGRAM_ID,
            accounts: &metas,
            data: &allocate_data,
        };
        invoke_signed(
            &allocate,
            &[account, system_program],
            &[Signer::from(seeds)],
        )?;
        let mut assign_data = [0; 36];
        assign_data[..4].copy_from_slice(&1u32.to_le_bytes());
        assign_data[4..].copy_from_slice(owner.as_array());
        let assign = InstructionView {
            program_id: &SYSTEM_PROGRAM_ID,
            accounts: &metas,
            data: &assign_data,
        };
        return invoke_signed(&assign, &[account, system_program], &[Signer::from(seeds)]);
    }
    let mut data = [0; 52];
    data[4..12].copy_from_slice(&rent.to_le_bytes());
    data[12..20].copy_from_slice(&space.to_le_bytes());
    data[20..].copy_from_slice(owner.as_array());
    let metas = [
        InstructionAccount::writable_signer(admin.address()),
        InstructionAccount::writable_signer(account.address()),
    ];
    let instruction = InstructionView {
        program_id: &SYSTEM_PROGRAM_ID,
        accounts: &metas,
        data: &data,
    };
    invoke_signed(
        &instruction,
        &[admin, account, system_program],
        &[Signer::from(seeds)],
    )
}

/// Creates a PDA-owned account funded for `space` bytes but initially
/// allocated only `initial_space` bytes, then assigns it to `owner`.
///
/// The runtime caps inner-instruction data growth at 10,240 bytes, so a
/// single CreateAccount CPI cannot allocate a larger account (the 32 KB price
/// tape). The caller grows the account further with `AccountView::resize`,
/// at most 10,240 bytes per instruction, and the System Program's Allocate
/// instruction can only run once per account, so it cannot be used for the
/// repeated growth.
pub(crate) fn create_account_with_initial_space(
    admin: &AccountView,
    account: &AccountView,
    system_program: &AccountView,
    owner: &Address,
    space: usize,
    initial_space: usize,
    seeds: &[Seed],
) -> ProgramResult {
    let rent = Rent::get()?.try_minimum_balance(space)?;
    let initial_space =
        u64::try_from(initial_space).map_err(|_| ProgramError::InvalidAccountData)?;
    if account.lamports() < rent {
        let deficit = rent
            .checked_sub(account.lamports())
            .ok_or(ProgramError::ArithmeticOverflow)?;
        let mut transfer_data = [0; 12];
        transfer_data[..4].copy_from_slice(&2u32.to_le_bytes());
        transfer_data[4..].copy_from_slice(&deficit.to_le_bytes());
        let metas = [
            InstructionAccount::writable_signer(admin.address()),
            InstructionAccount::writable(account.address()),
        ];
        let transfer = InstructionView {
            program_id: &SYSTEM_PROGRAM_ID,
            accounts: &metas,
            data: &transfer_data,
        };
        invoke(&transfer, &[admin, account, system_program])?;
    }
    let metas = [InstructionAccount::writable_signer(account.address())];
    let mut allocate_data = [0; 12];
    allocate_data[..4].copy_from_slice(&8u32.to_le_bytes());
    allocate_data[4..].copy_from_slice(&initial_space.to_le_bytes());
    let allocate = InstructionView {
        program_id: &SYSTEM_PROGRAM_ID,
        accounts: &metas,
        data: &allocate_data,
    };
    invoke_signed(
        &allocate,
        &[account, system_program],
        &[Signer::from(seeds)],
    )?;
    let mut assign_data = [0; 36];
    assign_data[..4].copy_from_slice(&1u32.to_le_bytes());
    assign_data[4..].copy_from_slice(owner.as_array());
    let assign = InstructionView {
        program_id: &SYSTEM_PROGRAM_ID,
        accounts: &metas,
        data: &assign_data,
    };
    invoke_signed(&assign, &[account, system_program], &[Signer::from(seeds)])
}
