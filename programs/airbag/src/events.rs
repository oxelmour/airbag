//! Minimal adaptation of the official template's authenticated event self-CPI.
use codama::CodamaType;
use const_crypto::ed25519;
use pinocchio::{
    account::AccountView,
    cpi::{invoke_signed, Seed, Signer},
    error::ProgramError,
    instruction::{InstructionAccount, InstructionView},
    Address, ProgramResult,
};

use crate::errors::AirbagError;

const EVENT_AUTHORITY_SEED: &[u8] = b"event_authority";
const EVENT_AUTHORITY_AND_BUMP: ([u8; 32], u8) =
    ed25519::derive_program_address(&[EVENT_AUTHORITY_SEED], crate::ID.as_array());
const EVENT_AUTHORITY: Address = Address::new_from_array(EVENT_AUTHORITY_AND_BUMP.0);
// Anchor-compatible event instruction prefix, followed by a one-byte event type.
const EVENT_IX_TAG: [u8; 8] = 0x1d9acb512ea545e4_u64.to_le_bytes();
const PLACEHOLDER_EVENT: [u8; 9] = [
    EVENT_IX_TAG[0],
    EVENT_IX_TAG[1],
    EVENT_IX_TAG[2],
    EVENT_IX_TAG[3],
    EVENT_IX_TAG[4],
    EVENT_IX_TAG[5],
    EVENT_IX_TAG[6],
    EVENT_IX_TAG[7],
    0,
];
const DEPOSIT_EVENT_TYPE: u8 = 1;
const DEPOSIT_EVENT_LEN: usize = 8 + 1 + 32 + 32 + 8 + 16;

/// Empty event payload; discriminator 0 is reserved for the skeleton placeholder.
#[derive(CodamaType)]
pub struct PlaceholderEvent {}

/// Deposit event type 1; amount is in raw token units and shares are u128.
#[derive(CodamaType)]
pub struct DepositEvent {
    pub vault: Address,
    pub owner: Address,
    pub amount: u64,
    pub shares: u128,
}

fn verify_event_authority(account: &AccountView) -> ProgramResult {
    if account.address() != &EVENT_AUTHORITY {
        return Err(AirbagError::InvalidEventAuthority.into());
    }
    Ok(())
}

pub(crate) fn validate_event_accounts(
    event_authority: &AccountView,
    program: &AccountView,
) -> ProgramResult {
    verify_event_authority(event_authority)?;
    if program.address() != &crate::ID || !program.executable() {
        return Err(ProgramError::IncorrectProgramId);
    }
    Ok(())
}

pub fn emit_placeholder(accounts: &[AccountView]) -> ProgramResult {
    emit_event(accounts, &PLACEHOLDER_EVENT)
}

pub fn emit_deposit(accounts: &[AccountView], event: &DepositEvent) -> ProgramResult {
    let mut data = [0; DEPOSIT_EVENT_LEN];
    data[..8].copy_from_slice(&EVENT_IX_TAG);
    data[8] = DEPOSIT_EVENT_TYPE;
    data[9..41].copy_from_slice(event.vault.as_array());
    data[41..73].copy_from_slice(event.owner.as_array());
    data[73..81].copy_from_slice(&event.amount.to_le_bytes());
    data[81..97].copy_from_slice(&event.shares.to_le_bytes());
    emit_event(accounts, &data)
}

fn emit_event(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    let [event_authority, program] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    validate_event_accounts(event_authority, program)?;
    let bump = [EVENT_AUTHORITY_AND_BUMP.1];
    let seeds = [Seed::from(EVENT_AUTHORITY_SEED), Seed::from(&bump)];
    let signer = Signer::from(&seeds);
    let metas = [InstructionAccount::readonly_signer(
        event_authority.address(),
    )];
    let instruction = InstructionView {
        program_id: &crate::ID,
        accounts: &metas,
        data,
    };
    invoke_signed(&instruction, &[event_authority, program], &[signer])
}

pub fn receive_event(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    let [event_authority] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    verify_event_authority(event_authority)?;
    if !event_authority.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    let is_deposit = data.len() == DEPOSIT_EVENT_LEN
        && data[..8] == EVENT_IX_TAG
        && data[8] == DEPOSIT_EVENT_TYPE;
    if data != PLACEHOLDER_EVENT && !is_deposit {
        return Err(ProgramError::InvalidInstructionData);
    }
    if is_deposit {
        #[cfg(target_os = "solana")]
        {
            let fields = [&data[8..]];
            // SAFETY: fields holds one valid byte slice alive for the syscall.
            unsafe { pinocchio::syscalls::sol_log_data(fields.as_ptr().cast(), 1) };
        }
    }
    Ok(())
}
