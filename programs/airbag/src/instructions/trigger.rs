//! Permissionless settlement of a cover against its asset's recorded price tape.

#[cfg(not(target_os = "solana"))]
use const_crypto::ed25519;
use pinocchio::{
    account::AccountView,
    cpi::{invoke_signed, Seed, Signer},
    error::ProgramError,
    instruction::{InstructionAccount, InstructionView},
    sysvars::{clock::Clock, Sysvar},
    ProgramResult,
};

#[cfg(target_os = "solana")]
use pinocchio::Address;

use super::{
    deposit::{token_balance, validate_pda},
    initialize_vault::TOKEN_PROGRAM_ID,
};
use crate::{
    errors::AirbagError,
    events::{emit_cover_triggered, validate_event_accounts, CoverTriggeredEvent},
    state::{
        cover::{Cover, COVER_ACTIVE, COVER_SEED, COVER_TRIGGERED},
        price_tape::{
            PriceTape, PriceTapeEntry, PRICE_TAPE_ENTRY_LEN, PRICE_TAPE_HEADER_LEN,
            PRICE_TAPE_SEED, SOURCE_DEMO,
        },
        vault::{Vault, DEMO_VAULT_ID, MAIN_VAULT_ID, VAULT_SEED},
    },
};

/// The purchase nonce is needed to validate the Cover PDA; it is not stored in Cover.
/// No Config dependency: pausing purchases cannot prevent settlement.
pub fn trigger(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    let nonce: [u8; 8] = data
        .try_into()
        .map_err(|_| ProgramError::InvalidInstructionData)?;
    let [caller, cover_account, vault_account, owner, destination, custody, tape_account, token_program, event_authority, program] =
        accounts
    else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !caller.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    for account in [cover_account, vault_account, owner, destination, custody] {
        if !account.is_writable() {
            return Err(ProgramError::InvalidAccountData);
        }
    }
    for account in [tape_account, token_program, event_authority, program] {
        if account.is_writable() {
            return Err(ProgramError::InvalidAccountData);
        }
    }
    if token_program.address() != &TOKEN_PROGRAM_ID || !token_program.executable() {
        return Err(ProgramError::IncorrectProgramId);
    }
    validate_event_accounts(event_authority, program)?;
    for account in [cover_account, vault_account, tape_account] {
        if !account.owned_by(&crate::ID) {
            return Err(ProgramError::InvalidAccountOwner);
        }
    }
    let mut cover = Cover::read_from(&cover_account.try_borrow()?)?;
    validate_pda(
        cover_account,
        &[COVER_SEED, cover.owner.as_ref(), &nonce, &[cover.bump]],
    )?;
    if cover.owner != *owner.address() || cover.vault != *vault_account.address() {
        return Err(ProgramError::InvalidAccountData);
    }
    if cover.state != COVER_ACTIVE || Clock::get()?.unix_timestamp < cover.start_ts {
        return Err(AirbagError::NotActive.into());
    }
    if cover.asset_id >= 4 {
        return Err(ProgramError::InvalidAccountData);
    }
    let mut vault = Vault::read_from(&vault_account.try_borrow()?)?;
    validate_pda(
        vault_account,
        &[VAULT_SEED, &[vault.vault_id], &[vault.bump]],
    )?;
    let expected_vault_id = if cover.asset_id == 3 {
        DEMO_VAULT_ID
    } else {
        MAIN_VAULT_ID
    };
    if vault.vault_id != expected_vault_id || custody.address() != &vault.token_account {
        return Err(ProgramError::InvalidAccountData);
    }
    if destination.address() == custody.address() {
        return Err(ProgramError::InvalidArgument);
    }
    token_balance(destination, &vault.mint, &cover.owner)?;
    let vault_value = token_balance(custody, &vault.mint, vault_account.address())?;
    if vault_value < vault.locked {
        return Err(AirbagError::VaultInsolvent.into());
    }
    let (expected_tape, _) = tape_address_and_bump(cover.asset_id);
    if tape_account.address().as_array() != &expected_tape {
        return Err(ProgramError::InvalidSeeds);
    }
    let touch = find_touch(&tape_account.try_borrow()?, &cover)?;
    vault.locked = vault
        .locked
        .checked_sub(cover.payout)
        .ok_or(ProgramError::ArithmeticOverflow)?;
    let exposure =
        &mut vault.locked_by_asset_side[usize::from(cover.asset_id)][usize::from(cover.side)];
    *exposure = exposure
        .checked_sub(cover.payout)
        .ok_or(ProgramError::ArithmeticOverflow)?;
    let owner_lamports = owner
        .lamports()
        .checked_add(cover_account.lamports())
        .ok_or(ProgramError::ArithmeticOverflow)?;

    // Standard SPL Token Transfer, authorized by the same vault PDA as withdraw.
    let vault_id = [vault.vault_id];
    let bump = [vault.bump];
    let seeds = [
        Seed::from(VAULT_SEED),
        Seed::from(&vault_id),
        Seed::from(&bump),
    ];
    let mut transfer_data = [0; 9];
    transfer_data[0] = 3;
    transfer_data[1..].copy_from_slice(&cover.payout.to_le_bytes());
    let metas = [
        InstructionAccount::writable(custody.address()),
        InstructionAccount::writable(destination.address()),
        InstructionAccount::readonly_signer(vault_account.address()),
    ];
    let transfer = InstructionView {
        program_id: &TOKEN_PROGRAM_ID,
        accounts: &metas,
        data: &transfer_data,
    };
    invoke_signed(
        &transfer,
        &[custody, destination, vault_account, token_program],
        &[Signer::from(&seeds)],
    )?;
    vault.write_to(&mut vault_account.try_borrow_mut()?)?;
    cover.state = COVER_TRIGGERED;
    cover.write_to(&mut cover_account.try_borrow_mut()?)?;
    owner.set_lamports(owner_lamports);
    cover_account.try_borrow_mut()?.fill(0);
    cover_account.close()?;
    emit_cover_triggered(
        &accounts[8..],
        &CoverTriggeredEvent {
            cover: *cover_account.address(),
            owner: cover.owner,
            payout: cover.payout,
            price: touch.price,
            ts: i64::from(touch.ts),
            source: touch.source,
        },
    )
}

pub(super) fn find_touch(data: &[u8], cover: &Cover) -> Result<PriceTapeEntry, ProgramError> {
    let tape = PriceTape::read_from(data)?;
    let now = Clock::get()?.unix_timestamp;
    if tape.asset_id != cover.asset_id {
        return Err(ProgramError::InvalidAccountData);
    }
    // Before the first wrap, populated slots are [0, count). Once wrapped,
    // every slot is live, so physical order suffices to find any retained touch.
    for slot in data[PRICE_TAPE_HEADER_LEN..]
        .as_chunks::<PRICE_TAPE_ENTRY_LEN>()
        .0
        .iter()
        .take(usize::from(tape.count))
    {
        let ts = u32::from_le_bytes(
            slot[8..12]
                .try_into()
                .map_err(|_| ProgramError::InvalidAccountData)?,
        );
        if i64::from(ts) < cover.start_ts || i64::from(ts) > cover.expiry_ts || i64::from(ts) > now
        {
            continue;
        }
        let price = u64::from_le_bytes(
            slot[..8]
                .try_into()
                .map_err(|_| ProgramError::InvalidAccountData)?,
        );
        if price == 0 || slot[12] > SOURCE_DEMO {
            return Err(ProgramError::InvalidAccountData);
        }
        if (cover.side == 0 && price <= cover.limit) || (cover.side == 1 && price >= cover.limit) {
            return Ok(PriceTapeEntry {
                price,
                ts,
                source: slot[12],
            });
        }
    }
    Err(AirbagError::NoTouch.into())
}

#[cfg(target_os = "solana")]
pub(super) fn tape_address_and_bump(asset_id: u8) -> ([u8; 32], u8) {
    let (address, bump) =
        Address::find_program_address(&[PRICE_TAPE_SEED, &[asset_id]], &crate::ID);
    (*address.as_array(), bump)
}

#[cfg(not(target_os = "solana"))]
pub(super) fn tape_address_and_bump(asset_id: u8) -> ([u8; 32], u8) {
    ed25519::derive_program_address(&[PRICE_TAPE_SEED, &[asset_id]], crate::ID.as_array())
}
