//! Permissionless expiry of an untouched cover; premiums remain in custody.

use pinocchio::{
    account::AccountView,
    error::ProgramError,
    sysvars::{clock::Clock, Sysvar},
    ProgramResult,
};

use super::{
    deposit::validate_pda,
    trigger::{find_touch, tape_address_and_bump},
};
use crate::{
    errors::AirbagError,
    events::{emit_cover_expired, validate_event_accounts, CoverExpiredEvent},
    state::{
        cover::{Cover, COVER_ACTIVE, COVER_EXPIRED, COVER_SEED},
        vault::{Vault, DEMO_VAULT_ID, MAIN_VAULT_ID, VAULT_SEED},
    },
};

/// Nonce verifies the purchase PDA. No Config dependency, so expiry works while paused.
pub fn expire(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    let nonce: [u8; 8] = data
        .try_into()
        .map_err(|_| ProgramError::InvalidInstructionData)?;
    let [caller, cover_account, vault_account, owner, tape_account, event_authority, program] =
        accounts
    else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !caller.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    for account in [cover_account, vault_account, owner] {
        if !account.is_writable() {
            return Err(ProgramError::InvalidAccountData);
        }
    }
    for account in [tape_account, event_authority, program] {
        if account.is_writable() {
            return Err(ProgramError::InvalidAccountData);
        }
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
    if cover.state != COVER_ACTIVE {
        return Err(AirbagError::NotActive.into());
    }
    if Clock::get()?.unix_timestamp <= cover.expiry_ts {
        return Err(AirbagError::NotExpired.into());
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
    if vault.vault_id != expected_vault_id {
        return Err(ProgramError::InvalidAccountData);
    }
    let (expected_tape, _) = tape_address_and_bump(cover.asset_id);
    if tape_account.address().as_array() != &expected_tape {
        return Err(ProgramError::InvalidSeeds);
    }
    match find_touch(&tape_account.try_borrow()?, &cover) {
        Ok(_) => return Err(AirbagError::TouchExists.into()),
        Err(error) if error == ProgramError::from(AirbagError::NoTouch) => {}
        Err(error) => return Err(error),
    }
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

    vault.write_to(&mut vault_account.try_borrow_mut()?)?;
    cover.state = COVER_EXPIRED;
    cover.write_to(&mut cover_account.try_borrow_mut()?)?;
    owner.set_lamports(owner_lamports);
    cover_account.try_borrow_mut()?.fill(0);
    cover_account.close()?;
    emit_cover_expired(
        &accounts[5..],
        &CoverExpiredEvent {
            cover: *cover_account.address(),
            owner: cover.owner,
        },
    )
}
