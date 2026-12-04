//! SPL Token deposits priced against the vault's pre-transfer custody balance.

#[cfg(not(target_os = "solana"))]
use const_crypto::ed25519;
use pinocchio::{
    account::AccountView,
    cpi::{invoke, Seed},
    error::ProgramError,
    instruction::{InstructionAccount, InstructionView},
    Address, ProgramResult,
};

use super::initialize_vault::{create_account, SYSTEM_PROGRAM_ID, TOKEN_PROGRAM_ID};
use crate::{
    events::{emit_deposit, validate_event_accounts, DepositEvent},
    state::{
        lp_position::{LpPosition, LP_POSITION_DISCRIMINATOR, LP_SEED},
        vault::{Vault, VAULT_SEED},
    },
};

pub fn deposit(accounts: &[AccountView], data: &[u8]) -> ProgramResult {
    let amount = u64::from_le_bytes(
        data.try_into()
            .map_err(|_| ProgramError::InvalidInstructionData)?,
    );
    if amount == 0 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let [owner, vault_account, position_account, source, custody, system_program, token_program, event_authority, program] =
        accounts
    else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !owner.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    for account in [owner, vault_account, position_account, source, custody] {
        if !account.is_writable() {
            return Err(ProgramError::InvalidAccountData);
        }
    }
    if system_program.address() != &SYSTEM_PROGRAM_ID
        || !system_program.executable()
        || token_program.address() != &TOKEN_PROGRAM_ID
        || !token_program.executable()
    {
        return Err(ProgramError::IncorrectProgramId);
    }
    if event_authority.is_writable() {
        return Err(ProgramError::InvalidAccountData);
    }
    validate_event_accounts(event_authority, program)?;
    if !vault_account.owned_by(&crate::ID) {
        return Err(ProgramError::InvalidAccountOwner);
    }
    let mut vault = Vault::read_from(&vault_account.try_borrow()?)?;
    validate_pda(
        vault_account,
        &[VAULT_SEED, &[vault.vault_id], &[vault.bump]],
    )?;
    if custody.address() != &vault.token_account {
        return Err(ProgramError::InvalidAccountData);
    }
    if source.address() == custody.address() {
        return Err(ProgramError::InvalidArgument);
    }
    token_balance(source, &vault.mint, owner.address())?;
    let vault_value = token_balance(custody, &vault.mint, vault_account.address())?;

    let new_position = position_account.owned_by(&SYSTEM_PROGRAM_ID);
    let mut position = if new_position {
        if !position_account.is_data_empty() {
            return Err(ProgramError::InvalidAccountData);
        }
        let (expected, bump) = lp_address_and_bump(vault_account.address(), owner.address());
        if position_account.address().as_array() != &expected {
            return Err(ProgramError::InvalidSeeds);
        }
        LpPosition {
            discriminator: LP_POSITION_DISCRIMINATOR,
            owner: *owner.address(),
            vault: *vault_account.address(),
            shares: 0,
            bump,
        }
    } else {
        if !position_account.owned_by(&crate::ID) {
            return Err(ProgramError::InvalidAccountOwner);
        }
        let position = LpPosition::read_from(&position_account.try_borrow()?)?;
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
        position
    };

    let shares = if vault.total_shares == 0 {
        u128::from(amount)
    } else {
        u128::from(amount)
            .checked_mul(vault.total_shares)
            .and_then(|value| value.checked_div(u128::from(vault_value)))
            .ok_or(ProgramError::ArithmeticOverflow)?
    };
    // Do not accept tokens that would round down to no ownership in the vault.
    if shares == 0 {
        return Err(ProgramError::InvalidArgument);
    }
    vault.total_shares = vault
        .total_shares
        .checked_add(shares)
        .ok_or(ProgramError::ArithmeticOverflow)?;
    position.shares = position
        .shares
        .checked_add(shares)
        .ok_or(ProgramError::ArithmeticOverflow)?;

    if new_position {
        let bump = [position.bump];
        let seeds = [
            Seed::from(LP_SEED),
            Seed::from(vault_account.address().as_ref()),
            Seed::from(owner.address().as_ref()),
            Seed::from(&bump),
        ];
        create_account(
            owner,
            position_account,
            system_program,
            &crate::ID,
            LpPosition::LEN,
            &seeds,
        )?;
    }
    // Standard SPL Token Transfer: both mint and authority were validated above.
    let mut transfer_data = [0; 9];
    transfer_data[0] = 3;
    transfer_data[1..].copy_from_slice(&amount.to_le_bytes());
    let metas = [
        InstructionAccount::writable(source.address()),
        InstructionAccount::writable(custody.address()),
        InstructionAccount::readonly_signer(owner.address()),
    ];
    let transfer = InstructionView {
        program_id: &TOKEN_PROGRAM_ID,
        accounts: &metas,
        data: &transfer_data,
    };
    invoke(&transfer, &[source, custody, owner, token_program])?;
    vault.write_to(&mut vault_account.try_borrow_mut()?)?;
    position.write_to(&mut position_account.try_borrow_mut()?)?;
    emit_deposit(
        &accounts[7..],
        &DepositEvent {
            vault: *vault_account.address(),
            owner: *owner.address(),
            amount,
            shares,
        },
    )
}

pub(super) fn token_balance(
    account: &AccountView,
    mint: &Address,
    authority: &Address,
) -> Result<u64, ProgramError> {
    if !account.owned_by(&TOKEN_PROGRAM_ID) {
        return Err(ProgramError::InvalidAccountOwner);
    }
    let data = account.try_borrow()?;
    if data.len() != 165
        || data[108] != 1
        || &data[..32] != mint.as_array()
        || &data[32..64] != authority.as_array()
    {
        return Err(ProgramError::InvalidAccountData);
    }
    Ok(u64::from_le_bytes(data[64..72].try_into().unwrap()))
}

#[cfg(target_os = "solana")]
fn lp_address_and_bump(vault: &Address, owner: &Address) -> ([u8; 32], u8) {
    let (address, bump) =
        Address::find_program_address(&[LP_SEED, vault.as_ref(), owner.as_ref()], &crate::ID);
    (*address.as_array(), bump)
}

#[cfg(not(target_os = "solana"))]
fn lp_address_and_bump(vault: &Address, owner: &Address) -> ([u8; 32], u8) {
    ed25519::derive_program_address(
        &[LP_SEED, vault.as_ref(), owner.as_ref()],
        crate::ID.as_array(),
    )
}

#[cfg(target_os = "solana")]
pub(super) fn validate_pda(account: &AccountView, seeds_with_bump: &[&[u8]]) -> ProgramResult {
    let expected = Address::create_program_address(seeds_with_bump, &crate::ID)
        .map_err(|_| ProgramError::InvalidSeeds)?;
    if account.address() != &expected {
        return Err(ProgramError::InvalidSeeds);
    }
    Ok(())
}

#[cfg(not(target_os = "solana"))]
pub(super) fn validate_pda(account: &AccountView, seeds_with_bump: &[&[u8]]) -> ProgramResult {
    let (bump, seeds) = seeds_with_bump
        .split_last()
        .ok_or(ProgramError::InvalidSeeds)?;
    let (expected, expected_bump) = ed25519::derive_program_address(seeds, crate::ID.as_array());
    if account.address().as_array() != &expected || *bump != [expected_bump] {
        return Err(ProgramError::InvalidSeeds);
    }
    Ok(())
}
