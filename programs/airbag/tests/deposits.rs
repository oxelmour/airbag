#[allow(dead_code)]
mod common;

use base64::{engine::general_purpose::STANDARD, Engine};
use common::{
    create_ausdc_mint, create_funded_payer, create_test_svm, create_token_account, event_authority,
    mint_to, read_token_balance, send_transaction,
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
fn first_deposit_transfers_tokens_creates_shares_and_emits_deposit() {
    let mut fixture = Fixture::new(0);
    let instruction = fixture.deposit_instruction(HUNDRED_AUSDC);
    let result = send_transaction(
        &mut fixture.svm,
        &fixture.payer,
        &[instruction],
        &[&fixture.owner],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert_eq!(read_token_balance(&fixture.svm, &fixture.source), 0);
    assert_eq!(fixture.custody_balance(), HUNDRED_AUSDC);
    let position = fixture.svm.get_account(&fixture.position()).unwrap();
    assert_eq!(position.owner, airbag::ID);
    assert_eq!(position.data.len(), 82);
    assert_eq!(position.data[0], 4);
    assert_eq!(&position.data[1..33], fixture.owner.pubkey().as_ref());
    assert_eq!(&position.data[33..65], fixture.vault.as_ref());
    assert_eq!(&position.data[65..81], &100_000_000u128.to_le_bytes());
    assert_eq!(position.data[81], fixture.position_and_bump().1);
    assert_eq!(fixture.total_shares(), 100_000_000);
    assert!(result
        .logs
        .contains(&format!("Program {} invoke [2]", airbag::ID)));
    // Template's Anchor-compatible self-CPI tag, event type 1, then the payload.
    let mut expected_event = vec![228, 69, 165, 46, 81, 203, 154, 29, 1];
    expected_event.extend_from_slice(fixture.vault.as_ref());
    expected_event.extend_from_slice(fixture.owner.pubkey().as_ref());
    expected_event.extend_from_slice(&HUNDRED_AUSDC.to_le_bytes());
    expected_event.extend_from_slice(&100_000_000u128.to_le_bytes());
    assert!(result.inner_instruction_data.contains(&expected_event));
    assert!(result.logs.contains(&format!(
        "Program data: {}",
        STANDARD.encode(&expected_event[8..])
    )));
}

#[test]
fn a_second_lp_receives_proportional_shares_after_vault_growth_rounded_down() {
    let mut fixture = Fixture::new(0);
    fixture.deposit(HUNDRED_AUSDC);
    let first_position = fixture.position();
    fixture.grow_vault(50_000_000);
    fixture.owner = create_funded_payer(&mut fixture.svm);
    fixture.source = create_token_account(
        &mut fixture.svm,
        &fixture.payer,
        &fixture.mint,
        fixture.owner.pubkey(),
    );
    mint_to(
        &mut fixture.svm,
        &fixture.payer,
        &fixture.mint,
        &fixture.source,
        HUNDRED_AUSDC,
    );
    fixture.deposit(HUNDRED_AUSDC);
    assert_eq!(fixture.position_shares(), 66_666_666);
    assert_eq!(fixture.total_shares(), 166_666_666);
    assert_eq!(fixture.custody_balance(), 250_000_000);
    let first = fixture.svm.get_account(&first_position).unwrap();
    assert_eq!(&first.data[65..81], &100_000_000u128.to_le_bytes());
    assert_eq!(read_token_balance(&fixture.svm, &fixture.source), 0);
}

#[test]
fn repeat_deposits_accumulate_shares_without_recreating_the_position() {
    let mut fixture = Fixture::new(0);
    fixture.deposit(40_000_000);
    let position_lamports = fixture
        .svm
        .get_account(&fixture.position())
        .unwrap()
        .lamports;
    let owner_lamports = fixture
        .svm
        .get_account(&fixture.owner.pubkey())
        .unwrap()
        .lamports;
    fixture.deposit(60_000_000);
    assert_eq!(fixture.position_shares(), 100_000_000);
    assert_eq!(fixture.total_shares(), 100_000_000);
    assert_eq!(fixture.custody_balance(), HUNDRED_AUSDC);
    assert_eq!(
        fixture
            .svm
            .get_account(&fixture.position())
            .unwrap()
            .lamports,
        position_lamports
    );
    assert_eq!(
        fixture
            .svm
            .get_account(&fixture.owner.pubkey())
            .unwrap()
            .lamports,
        owner_lamports
    );
}

#[test]
fn demo_deposits_use_a_separate_vault_and_position() {
    let mut fixture = Fixture::new(1);
    fixture.deposit(HUNDRED_AUSDC);
    assert_eq!(fixture.position_shares(), 100_000_000);
    assert_eq!(fixture.total_shares(), 100_000_000);
    let main = Pubkey::find_program_address(&[b"vault", &[0]], &airbag::ID).0;
    let main_position = Pubkey::find_program_address(
        &[b"lp", main.as_ref(), fixture.owner.pubkey().as_ref()],
        &airbag::ID,
    )
    .0;
    assert!(fixture.svm.get_account(&main_position).is_none());
}

#[test]
fn first_deposit_handles_a_prefunded_lp_position() {
    for lamports in [1_000_000, 10_000_000] {
        let mut fixture = Fixture::new(0);
        fixture.svm.airdrop(&fixture.position(), lamports).unwrap();
        let before = fixture
            .svm
            .get_account(&fixture.owner.pubkey())
            .unwrap()
            .lamports;
        fixture.deposit(HUNDRED_AUSDC);
        let rent = fixture.svm.minimum_balance_for_rent_exemption(82);
        assert_eq!(fixture.position_shares(), 100_000_000);
        assert_eq!(
            fixture
                .svm
                .get_account(&fixture.position())
                .unwrap()
                .lamports,
            lamports.max(rent)
        );
        assert_eq!(
            fixture
                .svm
                .get_account(&fixture.owner.pubkey())
                .unwrap()
                .lamports,
            before - rent.saturating_sub(lamports)
        );
    }
}

#[test]
fn requires_owner_signature_and_every_mutated_account_to_be_writable() {
    assert_invalid(
        false,
        |_, ix| ix.accounts[0].is_signer = false,
        InstructionError::MissingRequiredSignature,
    );
    for index in 0..5 {
        for existing in [false, true] {
            assert_invalid(
                existing,
                |_, ix| ix.accounts[index].is_writable = false,
                InstructionError::InvalidAccountData,
            );
        }
    }
}

#[test]
#[allow(deprecated)]
fn rejects_zero_amount_malformed_data_and_missing_accounts() {
    for existing in [false, true] {
        assert_invalid(
            existing,
            |_, ix| ix.data[1..].fill(0),
            InstructionError::InvalidInstructionData,
        );
    }
    for length in [1, 8, 10] {
        assert_invalid(
            false,
            |_, ix| ix.data.resize(length, 0),
            InstructionError::InvalidInstructionData,
        );
    }
    assert_invalid(
        false,
        |_, ix| {
            ix.accounts.pop();
        },
        InstructionError::NotEnoughAccountKeys,
    );
}

#[test]
fn rejects_wrong_mint_and_wrong_vault_token_account() {
    assert_invalid(
        false,
        |fixture, ix| {
            let other_mint = create_ausdc_mint(&mut fixture.svm, &fixture.payer);
            let source = create_token_account(
                &mut fixture.svm,
                &fixture.payer,
                &other_mint,
                fixture.owner.pubkey(),
            );
            ix.accounts[3].pubkey = source.pubkey();
        },
        InstructionError::InvalidAccountData,
    );
    assert_invalid(
        false,
        |fixture, ix| {
            // Even a correctly initialized same-mint account controlled by this vault is not custody.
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
    assert_invalid(
        false,
        |_, ix| ix.accounts[3].pubkey = ix.accounts[4].pubkey,
        InstructionError::InvalidArgument,
    );
}

#[test]
fn validates_token_owners_mints_authorities_lengths_and_initialization() {
    for index in [3, 4] {
        assert_invalid(
            false,
            |fixture, ix| {
                fixture.mutate_account(ix.accounts[index].pubkey, |account| {
                    account.owner = SYSTEM_PROGRAM
                });
            },
            InstructionError::InvalidAccountOwner,
        );
        for offset in [0, 32] {
            assert_invalid(
                false,
                |fixture, ix| {
                    fixture.mutate_account(ix.accounts[index].pubkey, |account| {
                        account.data[offset..offset + 32]
                            .copy_from_slice(Pubkey::new_unique().as_ref())
                    });
                },
                InstructionError::InvalidAccountData,
            );
        }
        for state in [0, 2] {
            assert_invalid(
                false,
                |fixture, ix| {
                    fixture.mutate_account(ix.accounts[index].pubkey, |account| {
                        account.data[108] = state
                    });
                },
                InstructionError::InvalidAccountData,
            );
        }
        for length in [164, 166] {
            assert_invalid(
                false,
                |fixture, ix| {
                    fixture.mutate_account(ix.accounts[index].pubkey, |account| {
                        account.data.resize(length, 0)
                    });
                },
                InstructionError::InvalidAccountData,
            );
        }
    }
}

#[test]
fn validates_vault_owner_discriminator_length_and_stored_pda_bump() {
    assert_invalid(
        false,
        |fixture, _| fixture.mutate_account(fixture.vault, |a| a.owner = SYSTEM_PROGRAM),
        InstructionError::InvalidAccountOwner,
    );
    for offset in [0, 1] {
        assert_invalid(
            false,
            |fixture, _| fixture.mutate_account(fixture.vault, |a| a.data[offset] = 255),
            InstructionError::InvalidAccountData,
        );
    }
    for length in [154, 156] {
        assert_invalid(
            false,
            |fixture, _| fixture.mutate_account(fixture.vault, |a| a.data.resize(length, 0)),
            InstructionError::InvalidAccountData,
        );
    }
    assert_invalid(
        false,
        |fixture, _| {
            fixture.mutate_account(fixture.vault, |a| a.data[154] = a.data[154].wrapping_sub(1))
        },
        InstructionError::InvalidSeeds,
    );
    assert_invalid(
        false,
        |fixture, ix| {
            let copied = fixture.svm.get_account(&fixture.vault).unwrap();
            ix.accounts[1].pubkey = Pubkey::new_unique();
            fixture
                .svm
                .set_account(ix.accounts[1].pubkey, copied)
                .unwrap();
        },
        InstructionError::InvalidSeeds,
    );
}

#[test]
fn validates_new_and_existing_position_owners_and_pdas() {
    for existing in [false, true] {
        assert_invalid(
            existing,
            |fixture, ix| {
                let account = fixture.svm.get_account(&fixture.position());
                ix.accounts[2].pubkey = Pubkey::new_unique();
                if let Some(account) = account {
                    fixture
                        .svm
                        .set_account(ix.accounts[2].pubkey, account)
                        .unwrap();
                }
            },
            InstructionError::InvalidSeeds,
        );
        assert_invalid(
            existing,
            |fixture, _| {
                let account = Account {
                    lamports: 10_000_000,
                    data: vec![],
                    owner: token_program(),
                    executable: false,
                    rent_epoch: 0,
                };
                fixture
                    .svm
                    .set_account(fixture.position(), account)
                    .unwrap();
            },
            InstructionError::InvalidAccountOwner,
        );
    }
    assert_invalid(
        false,
        |fixture, _| {
            fixture
                .svm
                .set_account(
                    fixture.position(),
                    Account {
                        lamports: 10_000_000,
                        data: vec![0],
                        owner: SYSTEM_PROGRAM,
                        executable: false,
                        rent_epoch: 0,
                    },
                )
                .unwrap();
        },
        InstructionError::InvalidAccountData,
    );
}

#[test]
fn validates_existing_position_discriminator_length_relationships_and_bump() {
    assert_invalid(
        true,
        |fixture, _| fixture.mutate_account(fixture.position(), |a| a.data[0] = 3),
        InstructionError::InvalidAccountData,
    );
    for length in [81, 83] {
        assert_invalid(
            true,
            |fixture, _| fixture.mutate_account(fixture.position(), |a| a.data.resize(length, 0)),
            InstructionError::InvalidAccountData,
        );
    }
    for offset in [1, 33] {
        assert_invalid(
            true,
            |fixture, _| {
                fixture.mutate_account(fixture.position(), |a| {
                    a.data[offset..offset + 32].copy_from_slice(Pubkey::new_unique().as_ref())
                })
            },
            InstructionError::InvalidAccountData,
        );
    }
    assert_invalid(
        true,
        |fixture, _| {
            fixture.mutate_account(fixture.position(), |a| {
                a.data[81] = a.data[81].wrapping_sub(1)
            })
        },
        InstructionError::InvalidSeeds,
    );
}

#[test]
fn validates_cpi_programs_and_event_authority_before_depositing() {
    assert_invalid(
        true,
        |_, ix| ix.accounts[7].is_writable = true,
        InstructionError::InvalidAccountData,
    );
    for index in [5, 6, 8] {
        assert_invalid(
            false,
            |_, ix| ix.accounts[index].pubkey = Pubkey::new_unique(),
            InstructionError::IncorrectProgramId,
        );
    }
    assert_invalid(
        false,
        |_, ix| ix.accounts[7].pubkey = Pubkey::new_unique(),
        InstructionError::Custom(0),
    );
}

#[test]
fn fails_atomically_if_the_token_transfer_cannot_complete() {
    assert_invalid(
        false,
        |_, ix| ix.data[1..].copy_from_slice(&(HUNDRED_AUSDC + 1).to_le_bytes()),
        InstructionError::Custom(1),
    );
    assert_invalid(
        true,
        |_, ix| ix.data[1..].copy_from_slice(&HUNDRED_AUSDC.to_le_bytes()),
        InstructionError::Custom(1),
    );
    assert_invalid(
        false,
        |fixture, _| fixture.mutate_account(fixture.owner.pubkey(), |a| a.lamports = 1_000_000),
        InstructionError::Custom(1),
    );
}

#[test]
fn checked_share_math_rejects_overflow_zero_value_and_zero_rounded_shares() {
    // Product overflow, then total-shares addition overflow with a product that fits.
    for (amount, value) in [(2u64, 1u64), (1, 1)] {
        assert_invalid(
            false,
            |fixture, ix| {
                fixture.mutate_account(fixture.vault, |a| {
                    a.data[66..82].copy_from_slice(&u128::MAX.to_le_bytes())
                });
                fixture.mutate_account(fixture.custody, |a| {
                    a.data[64..72].copy_from_slice(&value.to_le_bytes())
                });
                ix.data[1..].copy_from_slice(&amount.to_le_bytes());
            },
            InstructionError::ArithmeticOverflow,
        );
    }
    assert_invalid(
        true,
        |fixture, ix| {
            fixture.mutate_account(fixture.position(), |a| {
                a.data[65..81].copy_from_slice(&u128::MAX.to_le_bytes())
            });
            ix.data[1..].copy_from_slice(&2u64.to_le_bytes());
        },
        InstructionError::ArithmeticOverflow,
    );
    assert_invalid(
        false,
        |fixture, _| {
            fixture.mutate_account(fixture.vault, |a| {
                a.data[66..82].copy_from_slice(&1u128.to_le_bytes())
            });
        },
        InstructionError::ArithmeticOverflow,
    );
    assert_invalid(
        true,
        |fixture, ix| {
            fixture.mutate_account(fixture.custody, |a| {
                a.data[64..72].copy_from_slice(&HUNDRED_AUSDC.to_le_bytes())
            });
            ix.data[1..].copy_from_slice(&2u64.to_le_bytes());
        },
        InstructionError::InvalidArgument,
    );
}

#[test]
fn shares_remain_u128_when_they_exceed_u64() {
    let mut fixture = Fixture::new(0);
    fixture.grow_vault(1);
    fixture.mutate_account(fixture.vault, |a| {
        a.data[66..82].copy_from_slice(&18_446_744_073_709_551_616u128.to_le_bytes())
    });
    fixture.deposit(1);
    assert_eq!(fixture.position_shares(), 18_446_744_073_709_551_616);
    assert_eq!(fixture.total_shares(), 36_893_488_147_419_103_232);
    assert_eq!(fixture.custody_balance(), 2);
}

#[test]
fn external_callers_cannot_forge_a_deposit_event() {
    let mut fixture = Fixture::new(0);
    let mut data = vec![228, 69, 165, 46, 81, 203, 154, 29, 1];
    data.resize(97, 0);
    let instruction = Instruction {
        program_id: airbag::ID,
        accounts: vec![AccountMeta::new_readonly(event_authority(), false)],
        data,
    };
    let result = send_transaction(&mut fixture.svm, &fixture.payer, &[instruction], &[]);
    assert_error(&result, InstructionError::MissingRequiredSignature);
}

fn assert_invalid(
    existing: bool,
    mutate: impl FnOnce(&mut Fixture, &mut Instruction),
    expected: InstructionError,
) {
    let mut fixture = Fixture::new(0);
    if existing {
        fixture.deposit(1);
    }
    let mut instruction = fixture.deposit_instruction(50_000_000);
    mutate(&mut fixture, &mut instruction);
    let mut addresses = vec![
        fixture.owner.pubkey(),
        fixture.vault,
        fixture.position(),
        fixture.source.pubkey(),
        fixture.custody,
    ];
    addresses.extend(
        instruction
            .accounts
            .iter()
            .filter(|meta| meta.is_writable)
            .map(|meta| meta.pubkey),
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
    assert_error(&result, expected);
    for (key, before) in addresses.iter().zip(before) {
        assert_eq!(
            fixture.svm.get_account(key),
            before,
            "failed deposit changed {key}"
        );
    }
}

fn assert_error(result: &common::TransactionOutcome, expected: InstructionError) {
    assert_eq!(
        result.transaction_error,
        Some(TransactionError::InstructionError(0, expected)),
        "{:?}",
        result.logs
    );
}

struct Fixture {
    svm: LiteSVM,
    payer: Keypair,
    owner: Keypair,
    mint: Keypair,
    source: Keypair,
    vault: Pubkey,
    custody: Pubkey,
}

impl Fixture {
    fn deposit(&mut self, amount: u64) {
        let instruction = self.deposit_instruction(amount);
        let result = send_transaction(&mut self.svm, &self.payer, &[instruction], &[&self.owner]);
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    }

    fn grow_vault(&mut self, amount: u64) {
        let mut data = vec![7]; // SPL MintTo models value arriving from outside deposits.
        data.extend_from_slice(&amount.to_le_bytes());
        let instruction = Instruction {
            program_id: token_program(),
            accounts: vec![
                AccountMeta::new(self.mint.pubkey(), false),
                AccountMeta::new(self.custody, false),
                AccountMeta::new_readonly(self.payer.pubkey(), true),
            ],
            data,
        };
        let result = send_transaction(&mut self.svm, &self.payer, &[instruction], &[]);
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    }

    fn mutate_account(&mut self, address: Pubkey, mutate: impl FnOnce(&mut Account)) {
        let mut account = self.svm.get_account(&address).unwrap();
        mutate(&mut account);
        self.svm.set_account(address, account).unwrap();
    }

    fn position_shares(&self) -> u128 {
        let account = self.svm.get_account(&self.position()).unwrap();
        u128::from_le_bytes(account.data[65..81].try_into().unwrap())
    }

    fn new(vault_id: u8) -> Self {
        let mut svm = create_test_svm();
        let payer = create_funded_payer(&mut svm);
        let owner = create_funded_payer(&mut svm);
        let config = Pubkey::find_program_address(&[b"config"], &airbag::ID).0;
        let mut data = vec![1];
        data.extend_from_slice(payer.pubkey().as_ref());
        data.extend_from_slice(Pubkey::new_unique().as_ref());
        data.extend_from_slice(Pubkey::new_unique().as_ref());
        let instruction = Instruction {
            program_id: airbag::ID,
            accounts: vec![
                AccountMeta::new(payer.pubkey(), true),
                AccountMeta::new(config, false),
                AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
                AccountMeta::new_readonly(common::program_data_address(), false),
            ],
            data,
        };
        let result = send_transaction(&mut svm, &payer, &[instruction], &[]);
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);
        let mint = create_ausdc_mint(&mut svm, &payer);
        let vault = Pubkey::find_program_address(&[b"vault", &[vault_id]], &airbag::ID).0;
        let custody = Pubkey::find_program_address(&[b"vault_token", &[vault_id]], &airbag::ID).0;
        let mut data = vec![8, vault_id];
        data.extend_from_slice(mint.pubkey().as_ref());
        let instruction = Instruction {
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
        };
        let result = send_transaction(&mut svm, &payer, &[instruction], &[]);
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);
        let source = create_token_account(&mut svm, &payer, &mint, owner.pubkey());
        mint_to(&mut svm, &payer, &mint, &source, HUNDRED_AUSDC);
        Self {
            svm,
            payer,
            owner,
            mint,
            source,
            vault,
            custody,
        }
    }

    fn position_and_bump(&self) -> (Pubkey, u8) {
        Pubkey::find_program_address(
            &[b"lp", self.vault.as_ref(), self.owner.pubkey().as_ref()],
            &airbag::ID,
        )
    }

    fn position(&self) -> Pubkey {
        self.position_and_bump().0
    }

    fn deposit_instruction(&self, amount: u64) -> Instruction {
        let mut data = vec![9];
        data.extend_from_slice(&amount.to_le_bytes());
        Instruction {
            program_id: airbag::ID,
            accounts: vec![
                AccountMeta::new(self.owner.pubkey(), true),
                AccountMeta::new(self.vault, false),
                AccountMeta::new(self.position(), false),
                AccountMeta::new(self.source.pubkey(), false),
                AccountMeta::new(self.custody, false),
                AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
                AccountMeta::new_readonly(token_program(), false),
                AccountMeta::new_readonly(event_authority(), false),
                AccountMeta::new_readonly(airbag::ID, false),
            ],
            data,
        }
    }

    fn custody_balance(&self) -> u64 {
        let account = self.svm.get_account(&self.custody).unwrap();
        u64::from_le_bytes(account.data[64..72].try_into().unwrap())
    }

    fn total_shares(&self) -> u128 {
        let account = self.svm.get_account(&self.vault).unwrap();
        u128::from_le_bytes(account.data[66..82].try_into().unwrap())
    }
}

fn token_program() -> Pubkey {
    Pubkey::from_str("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA").unwrap()
}
