//! Immediate LP redemptions from the vault's live SPL Token custody balance.

use pinocchio::{
    account::AccountView,
    cpi::{invoke_signed, Seed, Signer},
    error::ProgramError,
    instruction::{InstructionAccount, InstructionView},
    ProgramResult,
};

use super::{
    deposit::{token_balance, validate_pda},
    initialize_vault::TOKEN_PROGRAM_ID,
};
use crate::{
    errors::AirbagError,
    events::{emit_withdraw, validate_event_accounts, WithdrawEvent},
    state::{
        lp_position::{LpPosition, LP_SEED},
        vault::{Vault, VAULT_SEED},
    },
};

pub fn withdraw(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    let shares = u128::from_le_bytes(
        data.try_into()
            .map_err(|_| ProgramError::InvalidInstructionData)?,
    );
    if shares == 0 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let [owner, vault_account, position_account, destination, custody, token_program, event_authority, program] =
        accounts
    else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !owner.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    for account in [owner, vault_account, position_account, destination, custody] {
        if !account.is_writable() {
            return Err(ProgramError::InvalidAccountData);
        }
    }
    if token_program.address() != &TOKEN_PROGRAM_ID || !token_program.executable() {
        return Err(ProgramError::IncorrectProgramId);
    }
    if event_authority.is_writable() {
        return Err(ProgramError::InvalidAccountData);
    }
    validate_event_accounts(event_authority, program)?;
    for account in [vault_account, position_account] {
        if !account.owned_by(&crate::ID) {
            return Err(ProgramError::InvalidAccountOwner);
        }
    }
    let mut vault = Vault::read_from(&vault_account.try_borrow()?)?;
    validate_pda(
        vault_account,
        &[VAULT_SEED, &[vault.vault_id], &[vault.bump]],
    )?;
    let mut position = LpPosition::read_from(&position_account.try_borrow()?)?;
    if position.owner != *owner.address() || position.vault != *vault_account.address() {
        return Err(ProgramError::InvalidAccountData);
    }
    validate_pda(
        position_account,
        &[
            LP_SEED,
            vault_account.address().as_ref(),
            owner.address().as_ref(),
            &[position.bump],
        ],
    )?;
    if custody.address() != &vault.token_account {
        return Err(ProgramError::InvalidAccountData);
    }
    if destination.address() == custody.address() {
        return Err(ProgramError::InvalidArgument);
    }
    token_balance(destination, &vault.mint, owner.address())?;
    let vault_value = token_balance(custody, &vault.mint, vault_account.address())?;
    position.shares = position
        .shares
        .checked_sub(shares)
        .ok_or(ProgramError::InvalidArgument)?;
    let amount = shares
        .checked_mul(u128::from(vault_value))
        .and_then(|value| value.checked_div(vault.total_shares))
        .and_then(|value| u64::try_from(value).ok())
        .ok_or(ProgramError::ArithmeticOverflow)?;
    let unlocked = vault_value
        .checked_sub(vault.locked)
        .ok_or(ProgramError::ArithmeticOverflow)?;
    if amount > unlocked {
        return Err(AirbagError::InsufficientUnlocked.into());
    }
    vault.total_shares = vault
        .total_shares
        .checked_sub(shares)
        .ok_or(ProgramError::ArithmeticOverflow)?;

    // Standard SPL Token Transfer, authorized by the validated vault PDA.
    let vault_id = [vault.vault_id];
    let bump = [vault.bump];
    let seeds = [
        Seed::from(VAULT_SEED),
        Seed::from(&vault_id),
        Seed::from(&bump),
    ];
    let mut transfer_data = [0; 9];
    transfer_data[0] = 3;
    transfer_data[1..].copy_from_slice(&amount.to_le_bytes());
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
    if position.shares == 0 {
        let lamports = owner
            .lamports()
            .checked_add(position_account.lamports())
            .ok_or(ProgramError::ArithmeticOverflow)?;
        owner.set_lamports(lamports);
        position_account.try_borrow_mut()?.fill(0);
        position_account.close()?;
    } else {
        position.write_to(&mut position_account.try_borrow_mut()?)?;
    }
    emit_withdraw(
        &accounts[6..],
        &WithdrawEvent {
            vault: *vault_account.address(),
            owner: *owner.address(),
            amount,
            shares,
        },
    )
}
