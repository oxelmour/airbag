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

/// Empty event payload; discriminator 0 is reserved for the skeleton placeholder.
#[derive(CodamaType)]
pub struct PlaceholderEvent {}

fn verify_event_authority(account: &AccountView) -> ProgramResult {
    if account.address() != &EVENT_AUTHORITY {
        return Err(AirbagError::InvalidEventAuthority.into());
    }
    Ok(())
}

pub fn emit_placeholder(accounts: &[AccountView]) -> ProgramResult {
    let [event_authority, program] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    verify_event_authority(event_authority)?;
    if program.address() != &crate::ID || !program.executable() {
        return Err(ProgramError::IncorrectProgramId);
    }
    let bump = [EVENT_AUTHORITY_AND_BUMP.1];
    let seeds = [Seed::from(EVENT_AUTHORITY_SEED), Seed::from(&bump)];
    let signer = Signer::from(&seeds);
    let metas = [InstructionAccount::readonly_signer(event_authority.address())];
    let instruction = InstructionView {
        program_id: &crate::ID,
        accounts: &metas,
        data: &PLACEHOLDER_EVENT,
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
    if data != PLACEHOLDER_EVENT {
        return Err(ProgramError::InvalidInstructionData);
    }
    Ok(())
}
