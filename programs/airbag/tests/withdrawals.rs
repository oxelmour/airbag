#[allow(dead_code)]
mod common;

use base64::{engine::general_purpose::STANDARD, Engine};
use common::{
    create_ausdc_mint, create_funded_payer, create_test_svm, create_token_account, event_authority,
    mint_to, read_token_balance, send_transaction, TransactionOutcome,
};
use litesvm::LiteSVM;
use solana_sdk::{
    account::Account,
    instruction::{AccountMeta, Instruction, InstructionError},
    pubkey::Pubkey,
    signature::{Keypair, Signer},
    transaction::TransactionError,
};
use std::str::FromStr;

const SYSTEM_PROGRAM: Pubkey = Pubkey::new_from_array([0; 32]);
const HUNDRED_AUSDC: u64 = 100_000_000;

#[test]
fn full_withdraw_returns_deposit_closes_position_refunds_rent_and_emits_event() {
    for vault_id in [0, 1] {
        let mut fixture = Fixture::new(vault_id);
        let rent = fixture
            .svm
            .get_account(&fixture.position())
            .unwrap()
            .lamports;
        let owner_lamports = fixture
            .svm
            .get_account(&fixture.owner.pubkey())
            .unwrap()
            .lamports;
        let result = fixture.withdraw(u128::from(HUNDRED_AUSDC));
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);
        assert_eq!(
            read_token_balance(&fixture.svm, &fixture.destination),
            HUNDRED_AUSDC
        );
        assert_eq!(fixture.custody_balance(), 0);
        assert_eq!(fixture.total_shares(), 0);
        assert!(fixture.svm.get_account(&fixture.position()).is_none());
        assert_eq!(
            fixture
                .svm
                .get_account(&fixture.owner.pubkey())
                .unwrap()
                .lamports,
            owner_lamports + rent
        );
        let mut expected = vec![228, 69, 165, 46, 81, 203, 154, 29, 2];
        expected.extend_from_slice(fixture.vault.as_ref());
        expected.extend_from_slice(fixture.owner.pubkey().as_ref());
        expected.extend_from_slice(&HUNDRED_AUSDC.to_le_bytes());
        expected.extend_from_slice(&u128::from(HUNDRED_AUSDC).to_le_bytes());
        assert!(result.inner_instruction_data.contains(&expected));
        assert!(result.logs.contains(&format!(
            "Program data: {}",
            STANDARD.encode(&expected[8..])
        )));
    }
}

#[test]
fn locked_funds_reject_excess_but_allow_partial_and_exactly_unlocked_withdrawals() {
    let mut fixture = Fixture::new(0);
    fixture.set_locked(60_000_000);
    let before = fixture.snapshot();
    let result = fixture.withdraw(40_000_001);
    assert_eq!(
        result.transaction_error,
        Some(TransactionError::InstructionError(
            0,
            InstructionError::Custom(6)
        )),
        "{:?}",
        result.logs
    );
    assert_eq!(fixture.snapshot(), before);

    let result = fixture.withdraw(30_000_000);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert_eq!(fixture.custody_balance(), 70_000_000);
    assert_eq!(fixture.total_shares(), 70_000_000);
    assert_eq!(fixture.position_shares(), 70_000_000);
    assert_eq!(
        read_token_balance(&fixture.svm, &fixture.destination),
        30_000_000
    );
    let result = fixture.withdraw(10_000_000);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert_eq!(fixture.custody_balance(), 60_000_000);
    assert_eq!(fixture.total_shares(), 60_000_000);
    assert_eq!(fixture.position_shares(), 60_000_000);
    assert_eq!(
        read_token_balance(&fixture.svm, &fixture.destination),
        40_000_000
    );
    let account = fixture.svm.get_account(&fixture.vault).unwrap();
    let vault = airbag::state::vault::Vault::read_from(&account.data).unwrap();
    assert_eq!(vault.locked, 60_000_000);
    assert_eq!(
        vault.locked_by_asset_side,
        [[60_000_000, 0], [0; 2], [0; 2], [0; 2]]
    );
}

#[test]
fn partial_withdraw_uses_current_value_rounds_down_and_preserves_the_remaining_shares() {
    let mut fixture = Fixture::new(0);
    let mut data = vec![7]; // SPL MintTo models premiums arriving in custody.
    data.extend_from_slice(&50_000_001u64.to_le_bytes());
    let result = send_transaction(
        &mut fixture.svm,
        &fixture.payer,
        &[Instruction {
            program_id: token_program(),
            accounts: vec![
                AccountMeta::new(fixture.mint.pubkey(), false),
                AccountMeta::new(fixture.custody, false),
                AccountMeta::new_readonly(fixture.payer.pubkey(), true),
            ],
            data,
        }],
        &[],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    let before_position = fixture.svm.get_account(&fixture.position()).unwrap();
    let owner_lamports = fixture
        .svm
        .get_account(&fixture.owner.pubkey())
        .unwrap()
        .lamports;
    let result = fixture.withdraw(33_333_333);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert_eq!(
        read_token_balance(&fixture.svm, &fixture.destination),
        49_999_999
    );
    assert_eq!(fixture.custody_balance(), 100_000_002);
    assert_eq!(fixture.total_shares(), 66_666_667);
    assert_eq!(fixture.position_shares(), 66_666_667);
    let position = fixture.svm.get_account(&fixture.position()).unwrap();
    assert_eq!(position.lamports, before_position.lamports);
    assert_eq!(&position.data[..65], &before_position.data[..65]);
    assert_eq!(position.data[81], before_position.data[81]);
    assert_eq!(
        fixture
            .svm
            .get_account(&fixture.owner.pubkey())
            .unwrap()
            .lamports,
        owner_lamports
    );
    let result = fixture.withdraw(66_666_667);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert_eq!(
        read_token_balance(&fixture.svm, &fixture.destination),
        150_000_001
    );
    assert_eq!(fixture.total_shares(), 0);
    assert_eq!(fixture.custody_balance(), 0);
}

#[test]
fn withdrawal_works_immediately_while_config_is_paused() {
    let mut fixture = Fixture::new(0);
    let config = Pubkey::find_program_address(&[b"config"], &airbag::ID).0;
    let instruction = Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new_readonly(fixture.payer.pubkey(), true),
            AccountMeta::new(config, false),
        ],
        data: vec![3],
    };
    let result = send_transaction(&mut fixture.svm, &fixture.payer, &[instruction], &[]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    let paused_config = fixture.svm.get_account(&config).unwrap();
    let result = fixture.withdraw(u128::from(HUNDRED_AUSDC));
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert_eq!(
        read_token_balance(&fixture.svm, &fixture.destination),
        HUNDRED_AUSDC
    );
    assert_eq!(fixture.svm.get_account(&config).unwrap(), paused_config);
}

#[test]
fn closing_one_lp_preserves_another_lps_shares_and_redemption() {
    let mut fixture = Fixture::new(0);
    let other_owner = create_funded_payer(&mut fixture.svm);
    let other_token = create_token_account(
        &mut fixture.svm,
        &fixture.payer,
        &fixture.mint,
        other_owner.pubkey(),
    );
    mint_to(
        &mut fixture.svm,
        &fixture.payer,
        &fixture.mint,
        &other_token,
        HUNDRED_AUSDC,
    );
    let other_position = Pubkey::find_program_address(
        &[b"lp", fixture.vault.as_ref(), other_owner.pubkey().as_ref()],
        &airbag::ID,
    )
    .0;
    let mut deposit = fixture.withdraw_instruction(0);
    deposit.accounts[0].pubkey = other_owner.pubkey();
    deposit.accounts[2].pubkey = other_position;
    deposit.accounts[3].pubkey = other_token.pubkey();
    deposit
        .accounts
        .insert(5, AccountMeta::new_readonly(SYSTEM_PROGRAM, false));
    deposit.data = vec![9];
    deposit.data.extend_from_slice(&HUNDRED_AUSDC.to_le_bytes());
    let result = send_transaction(
        &mut fixture.svm,
        &fixture.payer,
        &[deposit],
        &[&other_owner],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    let other_before = fixture.svm.get_account(&other_position).unwrap();
    let result = fixture.withdraw(u128::from(HUNDRED_AUSDC));
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert!(fixture.svm.get_account(&fixture.position()).is_none());
    assert_eq!(
        read_token_balance(&fixture.svm, &fixture.destination),
        HUNDRED_AUSDC
    );
    assert_eq!(fixture.total_shares(), u128::from(HUNDRED_AUSDC));
    assert_eq!(fixture.custody_balance(), HUNDRED_AUSDC);
    assert_eq!(
        fixture.svm.get_account(&other_position).unwrap(),
        other_before
    );
    fixture.owner = other_owner;
    fixture.destination = other_token;
    let result = fixture.withdraw(u128::from(HUNDRED_AUSDC));
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert_eq!(
        read_token_balance(&fixture.svm, &fixture.destination),
        HUNDRED_AUSDC
    );
    assert_eq!(fixture.total_shares(), 0);
    assert_eq!(fixture.custody_balance(), 0);
}

#[test]
fn another_owner_and_another_vault_cannot_redeem_the_position() {
    assert_invalid(
        |fixture, ix| {
            // Bob signs a withdrawal of Alice's existing LP position.
            fixture.owner = create_funded_payer(&mut fixture.svm);
            ix.accounts[0].pubkey = fixture.owner.pubkey();
        },
        InstructionError::InvalidAccountData,
    );
    assert_invalid(
        |fixture, ix| {
            let (vault, custody) =
                initialize_vault(&mut fixture.svm, &fixture.payer, &fixture.mint, 1);
            ix.accounts[1].pubkey = vault;
            ix.accounts[4].pubkey = custody;
        },
        InstructionError::InvalidAccountData,
    );
    for shares in [u128::from(HUNDRED_AUSDC) + 1, u128::MAX] {
        assert_invalid(
            |_, ix| ix.data[1..].copy_from_slice(&shares.to_le_bytes()),
            InstructionError::InvalidArgument,
        );
    }
}

#[test]
fn requires_owner_signature_and_every_mutated_account_writable() {
    assert_invalid(
        |_, ix| ix.accounts[0].is_signer = false,
        InstructionError::MissingRequiredSignature,
    );
    for index in 0..5 {
        assert_invalid(
            |_, ix| ix.accounts[index].is_writable = false,
            InstructionError::InvalidAccountData,
        );
    }
}

#[test]
#[allow(deprecated)]
fn rejects_zero_shares_malformed_payloads_and_missing_accounts() {
    assert_invalid(
        |_, ix| ix.data[1..].fill(0),
        InstructionError::InvalidInstructionData,
    );
    for length in [0, 1, 16, 18, 33] {
        assert_invalid(
            |_, ix| ix.data.resize(length, 0),
            InstructionError::InvalidInstructionData,
        );
    }
    assert_invalid(
        |_, ix| {
            ix.accounts.pop();
        },
        InstructionError::NotEnoughAccountKeys,
    );
}

#[test]
fn validates_program_account_owners_discriminators_lengths_and_relationships() {
    for index in [1, 2] {
        assert_invalid(
            |fixture, ix| {
                fixture.mutate_account(ix.accounts[index].pubkey, |a| a.owner = SYSTEM_PROGRAM)
            },
            InstructionError::InvalidAccountOwner,
        );
        assert_invalid(
            |fixture, ix| fixture.mutate_account(ix.accounts[index].pubkey, |a| a.data[0] = 255),
            InstructionError::InvalidAccountData,
        );
        let expected_len = if index == 1 { 155 } else { 82 };
        for length in [expected_len - 1, expected_len + 1] {
            assert_invalid(
                |fixture, ix| {
                    fixture.mutate_account(ix.accounts[index].pubkey, |a| a.data.resize(length, 0))
                },
                InstructionError::InvalidAccountData,
            );
        }
    }
    assert_invalid(
        |fixture, _| fixture.mutate_account(fixture.vault, |a| a.data[1] = 255),
        InstructionError::InvalidAccountData,
    );
    for offset in [1, 33] {
        assert_invalid(
            |fixture, _| {
                fixture.mutate_account(fixture.position(), |a| {
                    a.data[offset..offset + 32].copy_from_slice(Pubkey::new_unique().as_ref());
                })
            },
            InstructionError::InvalidAccountData,
        );
    }
}

#[test]
fn validates_vault_and_position_addresses_and_stored_bumps() {
    for (index, bump_offset) in [(1, 154), (2, 81)] {
        assert_invalid(
            |fixture, ix| {
                fixture.mutate_account(ix.accounts[index].pubkey, |a| {
                    a.data[bump_offset] = a.data[bump_offset].wrapping_sub(1)
                })
            },
            InstructionError::InvalidSeeds,
        );
        assert_invalid(
            |fixture, ix| {
                let copied = fixture.svm.get_account(&ix.accounts[index].pubkey).unwrap();
                ix.accounts[index].pubkey = Pubkey::new_unique();
                fixture
                    .svm
                    .set_account(ix.accounts[index].pubkey, copied)
                    .unwrap();
            },
            InstructionError::InvalidSeeds,
        );
    }
}

#[test]
fn validates_token_account_owners_mints_authorities_lengths_and_state() {
    for index in [3, 4] {
        assert_invalid(
            |fixture, ix| {
                fixture.mutate_account(ix.accounts[index].pubkey, |a| a.owner = SYSTEM_PROGRAM)
            },
            InstructionError::InvalidAccountOwner,
        );
        for offset in [0, 32] {
            assert_invalid(
                |fixture, ix| {
                    fixture.mutate_account(ix.accounts[index].pubkey, |a| {
                        a.data[offset..offset + 32].copy_from_slice(Pubkey::new_unique().as_ref());
                    })
                },
                InstructionError::InvalidAccountData,
            );
        }
        for state in [0, 2] {
            assert_invalid(
                |fixture, ix| {
                    fixture.mutate_account(ix.accounts[index].pubkey, |a| a.data[108] = state)
                },
                InstructionError::InvalidAccountData,
            );
        }
        for length in [164, 166] {
            assert_invalid(
                |fixture, ix| {
                    fixture.mutate_account(ix.accounts[index].pubkey, |a| a.data.resize(length, 0))
                },
                InstructionError::InvalidAccountData,
            );
        }
    }
    assert_invalid(
        |_, ix| ix.accounts[3].pubkey = ix.accounts[4].pubkey,
        InstructionError::InvalidArgument,
    );
    assert_invalid(
        |fixture, ix| {
            let other = create_token_account(
                &mut fixture.svm,
                &fixture.payer,
                &fixture.mint,
                fixture.vault,
            );
            ix.accounts[4].pubkey = other.pubkey();
        },
        InstructionError::InvalidAccountData,
    );
}

#[test]
fn validates_cpi_programs_and_event_authority() {
    assert_invalid(
        |_, ix| ix.accounts[6].is_writable = true,
        InstructionError::InvalidAccountData,
    );
    for index in [5, 7] {
        assert_invalid(
            |_, ix| ix.accounts[index].pubkey = Pubkey::new_unique(),
            InstructionError::IncorrectProgramId,
        );
    }
    assert_invalid(
        |fixture, _| fixture.mutate_account(token_program(), |a| a.executable = false),
        InstructionError::IncorrectProgramId,
    );
    assert_invalid(
        |_, ix| ix.accounts[6].pubkey = Pubkey::new_unique(),
        InstructionError::Custom(0),
    );
}

#[test]
fn checked_math_rejects_overflow_zero_supply_and_insolvent_locks() {
    assert_invalid(
        |fixture, ix| {
            fixture.set_shares(u128::MAX);
            ix.data[1..].copy_from_slice(&u128::MAX.to_le_bytes());
        },
        InstructionError::ArithmeticOverflow,
    );
    assert_invalid(
        |fixture, _| fixture.mutate_account(fixture.vault, |a| a.data[66..82].fill(0)),
        InstructionError::ArithmeticOverflow,
    );
    assert_invalid(
        |fixture, _| {
            fixture.mutate_account(fixture.vault, |a| {
                a.data[66..82].copy_from_slice(&1u128.to_le_bytes())
            });
            fixture.mutate_account(fixture.custody, |a| a.data[64..72].fill(0));
        },
        InstructionError::ArithmeticOverflow,
    );
    assert_invalid(
        |fixture, ix| {
            fixture.set_shares(u128::MAX);
            fixture.mutate_account(fixture.vault, |a| {
                a.data[66..82].copy_from_slice(&1u128.to_le_bytes())
            });
            ix.data[1..].copy_from_slice(&18_446_744_073_709_551_616u128.to_le_bytes());
        },
        InstructionError::ArithmeticOverflow,
    );
    assert_invalid(
        |fixture, _| fixture.set_locked(HUNDRED_AUSDC + 1),
        InstructionError::ArithmeticOverflow,
    );
    assert_invalid(
        |fixture, _| fixture.set_locked(HUNDRED_AUSDC),
        InstructionError::Custom(6),
    );
    // At a higher share price the lock check must compare token amounts, not shares.
    assert_invalid(
        |fixture, _| {
            fixture.set_locked(HUNDRED_AUSDC);
            fixture.mutate_account(fixture.custody, |a| {
                a.data[64..72].copy_from_slice(&150_000_000u64.to_le_bytes())
            });
        },
        InstructionError::Custom(6),
    );
}

#[test]
fn event_cpi_failure_rolls_back_tokens_shares_and_position_closure() {
    let mut fixture = Fixture::new(0);
    let before = fixture.snapshot();
    let withdraw = fixture.withdraw_instruction(u128::from(HUNDRED_AUSDC));
    let mut data = vec![2]; // Compute Budget SetComputeUnitLimit.
    data.extend_from_slice(&6_100u32.to_le_bytes());
    let budget = Instruction {
        program_id: Pubkey::from_str("ComputeBudget111111111111111111111111111111").unwrap(),
        accounts: vec![],
        data,
    };
    let result = send_transaction(
        &mut fixture.svm,
        &fixture.payer,
        &[budget, withdraw],
        &[&fixture.owner],
    );
    assert_eq!(
        result.transaction_error,
        Some(TransactionError::InstructionError(
            1,
            InstructionError::ComputationalBudgetExceeded
        )),
        "{:?}",
        result.logs
    );
    assert!(result
        .logs
        .contains(&format!("Program {} success", token_program())));
    assert_eq!(fixture.snapshot(), before);
}

#[test]
fn shares_above_u64_are_not_truncated_and_zero_value_positions_can_close() {
    for value in [0u64, HUNDRED_AUSDC] {
        let mut fixture = Fixture::new(0);
        fixture.set_shares(18_446_744_073_709_551_616);
        fixture.mutate_account(fixture.custody, |a| {
            a.data[64..72].copy_from_slice(&value.to_le_bytes())
        });
        let result = fixture.withdraw(18_446_744_073_709_551_616);
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);
        assert_eq!(
            read_token_balance(&fixture.svm, &fixture.destination),
            value
        );
        assert_eq!(fixture.custody_balance(), 0);
        assert_eq!(fixture.total_shares(), 0);
        assert!(fixture.svm.get_account(&fixture.position()).is_none());
    }
}

#[test]
fn refunding_closed_position_in_the_same_transaction_cannot_revive_its_shares() {
    let mut fixture = Fixture::new(0);
    let position = fixture.position();
    let rent = fixture.svm.get_account(&position).unwrap().lamports;
    let withdraw = fixture.withdraw_instruction(u128::from(HUNDRED_AUSDC));
    let refund =
        solana_system_interface::instruction::transfer(&fixture.payer.pubkey(), &position, rent);
    let result = send_transaction(
        &mut fixture.svm,
        &fixture.payer,
        &[withdraw, refund],
        &[&fixture.owner],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    let account = fixture.svm.get_account(&position).unwrap();
    assert_eq!(account.owner, SYSTEM_PROGRAM);
    assert_eq!(account.lamports, rent);
    assert!(account.data.is_empty());
    assert_eq!(fixture.total_shares(), 0);
    let before = fixture.snapshot();
    let result = fixture.withdraw(1);
    assert_eq!(
        result.transaction_error,
        Some(TransactionError::InstructionError(
            0,
            InstructionError::InvalidAccountOwner
        ))
    );
    assert_eq!(fixture.snapshot(), before);
}

#[test]
fn external_callers_cannot_forge_a_withdraw_event() {
    let mut fixture = Fixture::new(0);
    let mut data = vec![228, 69, 165, 46, 81, 203, 154, 29, 2];
    data.resize(97, 0);
    let instruction = Instruction {
        program_id: airbag::ID,
        accounts: vec![AccountMeta::new_readonly(event_authority(), false)],
        data,
    };
    let result = send_transaction(&mut fixture.svm, &fixture.payer, &[instruction], &[]);
    assert_eq!(
        result.transaction_error,
        Some(TransactionError::InstructionError(
            0,
            InstructionError::MissingRequiredSignature
        ))
    );
}

#[test]
fn full_withdraw_rejects_rent_destination_overflow_atomically() {
    assert_invalid(
        |fixture, instruction| {
            instruction.data[1..].copy_from_slice(&u128::from(HUNDRED_AUSDC).to_le_bytes());
            let owner = fixture.owner.pubkey();
            let mut account = fixture.svm.get_account(&owner).unwrap();
            account.lamports = u64::MAX;
            fixture.svm.set_account(owner, account).unwrap();
        },
        InstructionError::ArithmeticOverflow,
    );
}

fn assert_invalid(mutate: impl FnOnce(&mut Fixture, &mut Instruction), expected: InstructionError) {
    let mut fixture = Fixture::new(0);
    let mut instruction = fixture.withdraw_instruction(50_000_000);
    mutate(&mut fixture, &mut instruction);
    let mut addresses = vec![
        fixture.owner.pubkey(),
        fixture.vault,
        fixture.position(),
        fixture.destination.pubkey(),
        fixture.custody,
    ];
    addresses.extend(
        instruction
            .accounts
            .iter()
            .filter(|a| a.is_writable)
            .map(|a| a.pubkey),
    );
    addresses.sort();
    addresses.dedup();
    let before: Vec<_> = addresses
        .iter()
        .map(|key| fixture.svm.get_account(key))
        .collect();
    let signers = if instruction.accounts[0].is_signer {
        vec![&fixture.owner]
    } else {
        vec![]
    };
    let result = send_transaction(&mut fixture.svm, &fixture.payer, &[instruction], &signers);
    assert_eq!(
        result.transaction_error,
        Some(TransactionError::InstructionError(0, expected)),
        "{:?}",
        result.logs
    );
    for (key, before) in addresses.iter().zip(before) {
        assert_eq!(
            fixture.svm.get_account(key),
            before,
            "failed withdrawal changed {key}"
        );
    }
    assert!(!result
        .inner_instruction_data
        .iter()
        .any(|data| data.len() == 97 && data[8] == 2));
}

struct Fixture {
    svm: LiteSVM,
    payer: Keypair,
    owner: Keypair,
    mint: Keypair,
    destination: Keypair,
    vault: Pubkey,
    custody: Pubkey,
}

impl Fixture {
    fn new(vault_id: u8) -> Self {
        let mut svm = create_test_svm();
        let payer = create_funded_payer(&mut svm);
        let owner = create_funded_payer(&mut svm);
        let config = Pubkey::find_program_address(&[b"config"], &airbag::ID).0;
        let mut data = vec![1];
        for key in [payer.pubkey(), Pubkey::new_unique(), Pubkey::new_unique()] {
            data.extend_from_slice(key.as_ref());
        }
        let result = send_transaction(
            &mut svm,
            &payer,
            &[Instruction {
                program_id: airbag::ID,
                accounts: vec![
                    AccountMeta::new(payer.pubkey(), true),
                    AccountMeta::new(config, false),
                    AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
                    AccountMeta::new_readonly(common::program_data_address(), false),
                ],
                data,
            }],
            &[],
        );
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);
        let mint = create_ausdc_mint(&mut svm, &payer);
        let (vault, custody) = initialize_vault(&mut svm, &payer, &mint, vault_id);
        let destination = create_token_account(&mut svm, &payer, &mint, owner.pubkey());
        mint_to(&mut svm, &payer, &mint, &destination, HUNDRED_AUSDC);
        let mut fixture = Self {
            svm,
            payer,
            owner,
            mint,
            destination,
            vault,
            custody,
        };
        let mut deposit = fixture.withdraw_instruction(0);
        deposit.data = vec![9];
        deposit.data.extend_from_slice(&HUNDRED_AUSDC.to_le_bytes());
        deposit
            .accounts
            .insert(5, AccountMeta::new_readonly(SYSTEM_PROGRAM, false));
        let result = send_transaction(
            &mut fixture.svm,
            &fixture.payer,
            &[deposit],
            &[&fixture.owner],
        );
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);
        fixture
    }

    fn position(&self) -> Pubkey {
        Pubkey::find_program_address(
            &[b"lp", self.vault.as_ref(), self.owner.pubkey().as_ref()],
            &airbag::ID,
        )
        .0
    }

    fn withdraw_instruction(&self, shares: u128) -> Instruction {
        let mut data = vec![10];
        data.extend_from_slice(&shares.to_le_bytes());
        Instruction {
            program_id: airbag::ID,
            accounts: vec![
                AccountMeta::new(self.owner.pubkey(), true),
                AccountMeta::new(self.vault, false),
                AccountMeta::new(self.position(), false),
                AccountMeta::new(self.destination.pubkey(), false),
                AccountMeta::new(self.custody, false),
                AccountMeta::new_readonly(token_program(), false),
                AccountMeta::new_readonly(event_authority(), false),
                AccountMeta::new_readonly(airbag::ID, false),
            ],
            data,
        }
    }

    fn withdraw(&mut self, shares: u128) -> TransactionOutcome {
        let instruction = self.withdraw_instruction(shares);
        send_transaction(&mut self.svm, &self.payer, &[instruction], &[&self.owner])
    }

    fn custody_balance(&self) -> u64 {
        let account = self.svm.get_account(&self.custody).unwrap();
        u64::from_le_bytes(account.data[64..72].try_into().unwrap())
    }

    fn total_shares(&self) -> u128 {
        let account = self.svm.get_account(&self.vault).unwrap();
        u128::from_le_bytes(account.data[66..82].try_into().unwrap())
    }

    fn position_shares(&self) -> u128 {
        let account = self.svm.get_account(&self.position()).unwrap();
        u128::from_le_bytes(account.data[65..81].try_into().unwrap())
    }

    // Buy is not implemented yet; model an open cover without adding a program instruction.
    fn set_locked(&mut self, locked: u64) {
        self.mutate_account(self.vault, |account| {
            let mut vault = airbag::state::vault::Vault::read_from(&account.data).unwrap();
            vault.locked = locked;
            vault.locked_by_asset_side[0][0] = locked;
            vault.write_to(&mut account.data).unwrap();
        });
    }

    fn set_shares(&mut self, shares: u128) {
        self.mutate_account(self.vault, |a| {
            a.data[66..82].copy_from_slice(&shares.to_le_bytes())
        });
        self.mutate_account(self.position(), |a| {
            a.data[65..81].copy_from_slice(&shares.to_le_bytes())
        });
    }

    fn snapshot(&self) -> Vec<Option<Account>> {
        [
            self.owner.pubkey(),
            self.vault,
            self.position(),
            self.destination.pubkey(),
            self.custody,
        ]
        .iter()
        .map(|key| self.svm.get_account(key))
        .collect()
    }

    fn mutate_account(&mut self, address: Pubkey, mutate: impl FnOnce(&mut Account)) {
        let mut account = self.svm.get_account(&address).unwrap();
        mutate(&mut account);
        self.svm.set_account(address, account).unwrap();
    }
}

fn initialize_vault(
    svm: &mut LiteSVM,
    payer: &Keypair,
    mint: &Keypair,
    vault_id: u8,
) -> (Pubkey, Pubkey) {
    let config = Pubkey::find_program_address(&[b"config"], &airbag::ID).0;
    let vault = Pubkey::find_program_address(&[b"vault", &[vault_id]], &airbag::ID).0;
    let custody = Pubkey::find_program_address(&[b"vault_token", &[vault_id]], &airbag::ID).0;
    let mut data = vec![8, vault_id];
    data.extend_from_slice(mint.pubkey().as_ref());
    let result = send_transaction(
        svm,
        payer,
        &[Instruction {
            program_id: airbag::ID,
            accounts: vec![
                AccountMeta::new(payer.pubkey(), true),
                AccountMeta::new_readonly(config, false),
                AccountMeta::new(vault, false),
                AccountMeta::new_readonly(mint.pubkey(), false),
                AccountMeta::new(custody, false),
                AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
                AccountMeta::new_readonly(token_program(), false),
            ],
            data,
        }],
        &[],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    (vault, custody)
}

fn token_program() -> Pubkey {
    Pubkey::from_str("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA").unwrap()
}
