//! T24 validation transactions complement the instruction-specific suites.
use super::*;
use solana_sdk::{account::Account, instruction::InstructionError, transaction::TransactionError};

fn instruction(data: Vec<u8>, accounts: Vec<AccountMeta>) -> Instruction {
    Instruction {
        program_id: airbag::ID,
        accounts,
        data,
    }
}

fn tape_instruction(f: &Fixture, tag: u8) -> Instruction {
    let mut accounts = vec![
        if tag == 11 {
            AccountMeta::new(f.admin.pubkey(), true)
        } else {
            AccountMeta::new_readonly(f.admin.pubkey(), true)
        },
        AccountMeta::new_readonly(f.config, false),
        AccountMeta::new_readonly(f.asset, false),
        AccountMeta::new(f.tape, false),
    ];
    if tag == 11 {
        accounts.push(AccountMeta::new_readonly(SYSTEM_PROGRAM, false));
    }
    instruction(vec![tag], accounts)
}

fn expect_failure(f: &mut Fixture, ix: Instruction, error: InstructionError) {
    // Snapshot every transaction account except the fee payer (whose fee is charged on failure).
    let before: Vec<_> = ix
        .accounts
        .iter()
        .filter(|a| a.pubkey != f.payer.pubkey())
        .map(|a| (a.pubkey, f.svm.get_account(&a.pubkey)))
        .collect();
    let signers: Vec<_> = [&f.admin, &f.keeper, &f.buyer]
        .into_iter()
        .filter(|key| {
            ix.accounts
                .iter()
                .any(|a| a.is_signer && a.pubkey == key.pubkey())
        })
        .collect();
    let tag = ix.data[0];
    let result = send_transaction(&mut f.svm, &f.payer, &[ix], &signers);
    assert_eq!(
        result.transaction_error,
        Some(TransactionError::InstructionError(0, error)),
        "instruction {tag}: {:?}",
        result.logs
    );
    for (address, account) in before {
        assert_eq!(
            f.svm.get_account(&address),
            account,
            "instruction {tag} changed {address} on failure"
        );
    }
}

pub(super) fn succeeds(f: &mut Fixture, ix: Instruction) {
    let signers: Vec<_> = [&f.admin, &f.keeper, &f.buyer]
        .into_iter()
        .filter(|key| {
            ix.accounts
                .iter()
                .any(|a| a.is_signer && a.pubkey == key.pubkey())
        })
        .collect();
    let result = send_transaction(&mut f.svm, &f.payer, &[ix], &signers);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
}

fn mutate_account(f: &mut Fixture, address: Pubkey, mutate: impl FnOnce(&mut Account)) -> Account {
    let original = f.svm.get_account(&address).unwrap();
    let mut changed = original.clone();
    mutate(&mut changed);
    f.svm.set_account(address, changed).unwrap();
    original
}

#[test]
fn grow_tape_rejects_mismatched_type_and_wrong_asset_header_before_resizing() {
    for (offset, value) in [(0, 3), (1, 1)] {
        let mut f = Fixture::new();
        let init = tape_instruction(&f, 11);
        succeeds(&mut f, init);
        let tape = f.tape;
        mutate_account(&mut f, tape, |a| a.data[offset] = value);
        let grow = tape_instruction(&f, 13);
        expect_failure(&mut f, grow, InstructionError::InvalidAccountData);
    }
}

#[test]
fn tape_initialization_and_growth_reject_an_asset_copied_to_an_invalid_address() {
    for tag in [11, 13] {
        let mut f = Fixture::new();
        if tag == 13 {
            let init = tape_instruction(&f, 11);
            succeeds(&mut f, init);
        }
        let invalid = Pubkey::new_unique();
        f.svm
            .set_account(invalid, f.svm.get_account(&f.asset).unwrap())
            .unwrap();
        let mut ix = tape_instruction(&f, tag);
        ix.accounts[2].pubkey = invalid;
        expect_failure(&mut f, ix, InstructionError::InvalidSeeds);
    }
}

fn admin_instruction(f: &Fixture, tag: u8) -> Instruction {
    let mut data = vec![tag];
    match tag {
        2 => {
            data.extend_from_slice(&2_500_u16.to_le_bytes());
            data.extend_from_slice(&2_500_u16.to_le_bytes());
        }
        5 => data.extend_from_slice(f.keeper.pubkey().as_ref()),
        _ => {}
    }
    instruction(
        data,
        vec![
            AccountMeta::new_readonly(f.admin.pubkey(), true),
            AccountMeta::new(f.config, false),
        ],
    )
}

fn add_asset_instruction(f: &Fixture) -> Instruction {
    let mut data = vec![6];
    data.extend_from_slice(&f.svm.get_account(&f.asset).unwrap().data[1..227]);
    data[1] = 1;
    instruction(
        data,
        vec![
            AccountMeta::new(f.admin.pubkey(), true),
            AccountMeta::new_readonly(f.config, false),
            AccountMeta::new(
                Pubkey::find_program_address(&[b"asset", &[1]], &airbag::ID).0,
                false,
            ),
            AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
        ],
    )
}

fn volatility_instruction(f: &Fixture) -> Instruction {
    instruction(
        vec![7, 0x10, 0x27],
        vec![
            AccountMeta::new_readonly(f.keeper.pubkey(), true),
            AccountMeta::new_readonly(f.config, false),
            AccountMeta::new(f.asset, false),
        ],
    )
}

pub(super) fn observe_instruction(f: &Fixture) -> Instruction {
    instruction(
        vec![12],
        vec![
            AccountMeta::new_readonly(f.keeper.pubkey(), true),
            AccountMeta::new_readonly(f.config, false),
            AccountMeta::new_readonly(f.asset, false),
            AccountMeta::new(f.tape, false),
            AccountMeta::new_readonly(f.pyth, false),
            AccountMeta::new_readonly(f.chainlink, false),
        ],
    )
}

#[test]
fn observe_rejects_writable_config_asset_and_oracles() {
    for index in [1, 2, 4, 5] {
        let mut f = Fixture::new();
        let mut ix = observe_instruction(&f);
        ix.accounts[index].is_writable = true;
        expect_failure(&mut f, ix, InstructionError::InvalidAccountData);
    }
}

fn initialize_vault_instruction(f: &Fixture) -> Instruction {
    let mut data = vec![8, 1];
    data.extend_from_slice(f.mint.pubkey().as_ref());
    instruction(
        data,
        vec![
            AccountMeta::new(f.admin.pubkey(), true),
            AccountMeta::new_readonly(f.config, false),
            AccountMeta::new(
                Pubkey::find_program_address(&[b"vault", &[1]], &airbag::ID).0,
                false,
            ),
            AccountMeta::new_readonly(f.mint.pubkey(), false),
            AccountMeta::new(
                Pubkey::find_program_address(&[b"vault_token", &[1]], &airbag::ID).0,
                false,
            ),
            AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
            AccountMeta::new_readonly(token_program(), false),
        ],
    )
}

fn config_instructions(f: &Fixture) -> Vec<Instruction> {
    let mut all: Vec<_> = [2, 3, 4, 5].map(|tag| admin_instruction(f, tag)).into();
    all.extend([
        add_asset_instruction(f),
        volatility_instruction(f),
        initialize_vault_instruction(f),
        tape_instruction(f, 11),
        observe_instruction(f),
        tape_instruction(f, 13),
        f.buy_instruction(42, 0, 14_250_000_000, 900, 1_000_000, u64::MAX),
    ]);
    all
}

#[test]
fn every_config_consumer_rejects_a_corrupted_stored_bump() {
    let mut f = Fixture::new();
    let config = f.config;
    mutate_account(&mut f, config, |a| a.data[164] ^= 1);
    for ix in config_instructions(&f) {
        expect_failure(&mut f, ix, InstructionError::InvalidSeeds);
    }
}

#[test]
fn grow_tape_requires_writable_before_attempting_resize() {
    let mut f = Fixture::new();
    let init = tape_instruction(&f, 11);
    succeeds(&mut f, init);
    let mut ix = tape_instruction(&f, 13);
    ix.accounts[3].is_writable = false;
    expect_failure(&mut f, ix, InstructionError::InvalidAccountData);
}

#[test]
fn config_instructions_require_signatures_and_writable_mutation_targets() {
    let mut f = Fixture::new();
    let init = tape_instruction(&f, 11);
    succeeds(&mut f, init);
    for valid in config_instructions(&f) {
        let mut unsigned = valid.clone();
        unsigned.accounts[0].is_signer = false;
        expect_failure(&mut f, unsigned, InstructionError::MissingRequiredSignature);
        for index in 0..valid.accounts.len() {
            if valid.accounts[index].is_writable {
                let mut readonly = valid.clone();
                readonly.accounts[index].is_writable = false;
                expect_failure(&mut f, readonly, InstructionError::InvalidAccountData);
            }
        }
    }
}

#[test]
fn config_instructions_reject_wrong_owner_type_length_and_address() {
    let mut f = Fixture::new();
    let config = f.config;
    for valid in config_instructions(&f) {
        for field in 0..3 {
            let original = mutate_account(&mut f, config, |a| match field {
                0 => a.owner = SYSTEM_PROGRAM,
                1 => a.data[0] = 3, // Vault discriminator in Config's slot.
                _ => {
                    a.data.pop();
                }
            });
            expect_failure(
                &mut f,
                valid.clone(),
                if field == 0 {
                    InstructionError::InvalidAccountOwner
                } else {
                    InstructionError::InvalidAccountData
                },
            );
            f.svm.set_account(config, original).unwrap();
        }
        let invalid = Pubkey::new_unique();
        f.svm
            .set_account(invalid, f.svm.get_account(&config).unwrap())
            .unwrap();
        let mut wrong_address = valid.clone();
        wrong_address.accounts[1].pubkey = invalid;
        let expected = if [11, 12, 13, 15].contains(&valid.data[0]) {
            InstructionError::InvalidAccountOwner
        } else {
            InstructionError::InvalidSeeds
        };
        expect_failure(&mut f, wrong_address, expected);
    }
}

#[test]
fn keeper_cannot_change_params_rotate_keeper_add_assets_initialize_vaults_or_pause() {
    let mut f = Fixture::new();
    for mut ix in config_instructions(&f)
        .into_iter()
        .filter(|ix| [2, 3, 4, 5, 6, 8, 11, 13].contains(&ix.data[0]))
    {
        ix.accounts[0].pubkey = f.keeper.pubkey();
        expect_failure(&mut f, ix, InstructionError::Custom(2));
    }
    let mut ix = volatility_instruction(&f);
    ix.accounts[0].pubkey = f.admin.pubkey();
    expect_failure(&mut f, ix, InstructionError::Custom(4));
    let mut ix = observe_instruction(&f);
    ix.accounts[0].pubkey = f.admin.pubkey();
    expect_failure(&mut f, ix, InstructionError::Custom(4));
}

#[test]
fn add_asset_rejects_invalid_pda_non_system_owner_and_existing_data() {
    let mut f = Fixture::new();
    let valid = add_asset_instruction(&f);
    let mut wrong_pda = valid.clone();
    wrong_pda.accounts[2].pubkey = Pubkey::new_unique();
    expect_failure(&mut f, wrong_pda, InstructionError::InvalidSeeds);
    let target = valid.accounts[2].pubkey;
    for (owner, data, expected) in [
        (
            airbag::ID,
            vec![0; 230],
            InstructionError::InvalidAccountOwner,
        ),
        (
            SYSTEM_PROGRAM,
            vec![3; 230],
            InstructionError::InvalidAccountData,
        ),
    ] {
        f.svm
            .set_account(
                target,
                Account {
                    lamports: 10_000_000,
                    data,
                    owner,
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
        expect_failure(&mut f, valid.clone(), expected);
    }
}

#[test]
fn add_asset_rejects_invalid_oracle_configuration_and_invalid_system_program() {
    let mut f = Fixture::new();
    let valid = add_asset_instruction(&f);
    for offset in [35, 67, 99, 131, 163] {
        // Feed addresses, owners and Pyth feed ID in instruction data.
        let mut ix = valid.clone();
        ix.data[offset..offset + 32].fill(0);
        expect_failure(&mut f, ix, InstructionError::InvalidInstructionData);
    }
    let mut ix = valid;
    ix.accounts[3].pubkey = token_program();
    expect_failure(&mut f, ix, InstructionError::IncorrectProgramId);
}

#[test]
fn asset_consumers_reject_owner_discriminator_length_address_and_stored_bump() {
    let mut f = Fixture::new();
    let init = tape_instruction(&f, 11);
    succeeds(&mut f, init);
    for valid in [
        volatility_instruction(&f),
        tape_instruction(&f, 11),
        tape_instruction(&f, 13),
        observe_instruction(&f),
    ] {
        for field in 0..5 {
            let address = f.asset;
            let original = mutate_account(&mut f, address, |a| match field {
                0 => a.owner = SYSTEM_PROGRAM,
                1 => a.data[0] = 6,
                2 => {
                    a.data.pop();
                }
                3 => a.data[229] ^= 1,
                _ => a.data[1] = 1,
            });
            let error = match field {
                0 => InstructionError::InvalidAccountOwner,
                1 | 2 => InstructionError::InvalidAccountData,
                _ => InstructionError::InvalidSeeds,
            };
            expect_failure(&mut f, valid.clone(), error);
            f.svm.set_account(address, original).unwrap();
        }
    }
}

#[test]
fn tape_instructions_reject_wrong_tape_owner_type_relationship_and_address() {
    let mut f = Fixture::new();
    let init = tape_instruction(&f, 11);
    succeeds(&mut f, init.clone());
    let grow = tape_instruction(&f, 13);
    let tape = f.tape;
    let original = mutate_account(&mut f, tape, |a| a.owner = SYSTEM_PROGRAM);
    expect_failure(&mut f, grow.clone(), InstructionError::InvalidSeeds);
    f.svm.set_account(tape, original).unwrap();
    for (offset, value) in [(0, 6), (1, 1), (3, 255), (5, 255)] {
        let original = mutate_account(&mut f, tape, |a| a.data[offset] = value);
        expect_failure(&mut f, grow.clone(), InstructionError::InvalidAccountData);
        f.svm.set_account(tape, original).unwrap();
    }
    for valid in [init, grow] {
        let mut ix = valid.clone();
        ix.accounts[3].pubkey = Pubkey::new_unique();
        expect_failure(&mut f, ix, InstructionError::InvalidSeeds);
        let asset = f.asset;
        let original = mutate_account(&mut f, asset, |a| a.data[195..227].fill(0));
        expect_failure(&mut f, valid, InstructionError::InvalidSeeds);
        f.svm.set_account(asset, original).unwrap();
    }
}

#[test]
fn init_tape_rejects_existing_non_system_account_nonempty_data_and_invalid_program() {
    let mut f = Fixture::new();
    let valid = tape_instruction(&f, 11);
    for (owner, data, error) in [
        (airbag::ID, vec![6; 110], InstructionError::Custom(16)),
        (
            SYSTEM_PROGRAM,
            vec![0; 18],
            InstructionError::InvalidAccountData,
        ),
    ] {
        f.svm
            .set_account(
                f.tape,
                Account {
                    lamports: 10_000_000,
                    data,
                    owner,
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
        expect_failure(&mut f, valid.clone(), error);
    }
    let mut ix = valid;
    ix.accounts[4].pubkey = token_program();
    expect_failure(&mut f, ix, InstructionError::IncorrectProgramId);
}

pub(super) fn initialize_full_tape(f: &mut Fixture) {
    let init = tape_instruction(f, 11);
    succeeds(f, init);
    for _ in 0..3 {
        let grow = tape_instruction(f, 13);
        succeeds(f, grow);
    }
}

#[test]
fn observe_checks_tape_and_both_oracle_owners_discriminators_feed_identity_and_time_overflow() {
    let mut f = Fixture::new();
    initialize_full_tape(&mut f);
    let valid = observe_instruction(&f);
    for (address, wrong_owner, discriminator_offset) in [
        (f.tape, InstructionError::InvalidSeeds, 0),
        (f.pyth, InstructionError::Custom(14), 0),
        (f.chainlink, InstructionError::Custom(14), 0),
    ] {
        let original = mutate_account(&mut f, address, |a| a.owner = SYSTEM_PROGRAM);
        expect_failure(&mut f, valid.clone(), wrong_owner);
        f.svm.set_account(address, original).unwrap();
        let original = mutate_account(&mut f, address, |a| a.data[discriminator_offset] ^= 255);
        let error = if address == f.tape {
            InstructionError::InvalidAccountData
        } else {
            InstructionError::Custom(8)
        };
        expect_failure(&mut f, valid.clone(), error);
        f.svm.set_account(address, original).unwrap();
    }
    let pyth = f.pyth;
    let original = mutate_account(&mut f, pyth, |a| a.data[41] ^= 1);
    expect_failure(&mut f, valid.clone(), InstructionError::Custom(9));
    f.svm.set_account(pyth, original).unwrap();
    let pyth = f.pyth;
    let original = mutate_account(&mut f, pyth, |a| {
        a.data[93..101].copy_from_slice(&i64::MAX.to_le_bytes())
    });
    expect_failure(
        &mut f,
        valid.clone(),
        InstructionError::InvalidInstructionData,
    );
    f.svm.set_account(pyth, original).unwrap();
    let tape = f.tape;
    let original = mutate_account(&mut f, tape, |a| a.data[1] = 1);
    expect_failure(&mut f, valid.clone(), InstructionError::InvalidAccountData);
    f.svm.set_account(tape, original).unwrap();
    succeeds(&mut f, valid);
}

fn valid_buy(f: &Fixture) -> Instruction {
    f.buy_instruction(42, 0, 14_250_000_000, 900, 1_000_000, u64::MAX)
}

#[test]
fn buy_rejects_pyth_confidence_above_two_percent_and_accepts_the_boundary() {
    for (confidence, accepted) in [(300_000_000, true), (300_000_001, false), (u64::MAX, false)] {
        let mut f = Fixture::new();
        let pyth = f.pyth;
        mutate_account(&mut f, pyth, |a| {
            a.data[73..81].copy_from_slice(&15_000_000_000i64.to_le_bytes());
            a.data[81..89].copy_from_slice(&confidence.to_le_bytes());
            a.data[89..93].copy_from_slice(&(-8i32).to_le_bytes());
            a.data[93..101].copy_from_slice(&TEST_TS.to_le_bytes());
        });
        let chainlink = f.chainlink;
        mutate_account(&mut f, chainlink, |a| {
            a.data[208..212].copy_from_slice(&0u32.to_le_bytes())
        });
        let ix = valid_buy(&f);
        if accepted {
            succeeds(&mut f, ix);
        } else {
            expect_failure(&mut f, ix, InstructionError::Custom(25));
            mutate_account(&mut f, chainlink, |a| {
                a.data[208..212].copy_from_slice(&u32::try_from(TEST_TS).unwrap().to_le_bytes())
            });
            let fallback = valid_buy(&f);
            succeeds(&mut f, fallback);
        }
    }
}

#[test]
fn observe_skips_wide_pyth_confidence_keeps_chainlink_and_accepts_two_percent() {
    let mut f = Fixture::new();
    initialize_full_tape(&mut f);
    let pyth = f.pyth;
    mutate_account(&mut f, pyth, |a| {
        a.data[73..81].copy_from_slice(&15_000_000_000i64.to_le_bytes());
        a.data[81..89].copy_from_slice(&300_000_001u64.to_le_bytes());
        a.data[89..93].copy_from_slice(&(-8i32).to_le_bytes());
        a.data[93..101].copy_from_slice(&TEST_TS.to_le_bytes());
    });
    let ix = observe_instruction(&f);
    succeeds(&mut f, ix.clone());
    let tape = f.svm.get_account(&f.tape).unwrap();
    assert_eq!(u16::from_le_bytes(tape.data[4..6].try_into().unwrap()), 1);
    assert_eq!(u32::from_le_bytes(tape.data[6..10].try_into().unwrap()), 0);
    assert_eq!(tape.data[30], 1, "only Chainlink appended");
    expect_failure(&mut f, ix.clone(), InstructionError::Custom(15));
    mutate_account(&mut f, pyth, |a| {
        a.data[81..89].copy_from_slice(&300_000_000u64.to_le_bytes())
    });
    succeeds(&mut f, ix);
    let tape = f.svm.get_account(&f.tape).unwrap();
    assert_eq!(u16::from_le_bytes(tape.data[4..6].try_into().unwrap()), 2);
    assert_eq!(
        u32::from_le_bytes(tape.data[6..10].try_into().unwrap()),
        u32::try_from(TEST_TS).unwrap()
    );
}

#[test]
fn observe_ignores_chainlink_timestamp_padding() {
    let mut f = Fixture::new();
    initialize_full_tape(&mut f);
    let chainlink = f.chainlink;
    mutate_account(&mut f, chainlink, |a| {
        a.data[208..212].copy_from_slice(&u32::MAX.to_le_bytes());
        a.data[212..216].fill(255);
    });
    let ix = observe_instruction(&f);
    succeeds(&mut f, ix);
    let tape = f.svm.get_account(&f.tape).unwrap();
    assert_eq!(
        u32::from_le_bytes(tape.data[10..14].try_into().unwrap()),
        u32::MAX
    );
    assert_eq!(
        u32::from_le_bytes(tape.data[42..46].try_into().unwrap()),
        u32::MAX
    );
}

#[test]
fn buy_rejects_invalid_asset_and_vault_owners_types_lengths_addresses_and_bumps() {
    let mut f = Fixture::new();
    let valid = valid_buy(&f);
    for index in [2, 3] {
        let address = valid.accounts[index].pubkey;
        for field in 0..4 {
            let original = mutate_account(&mut f, address, |a| match field {
                0 => a.owner = SYSTEM_PROGRAM,
                1 => a.data[0] = 6,
                2 => {
                    a.data.pop();
                }
                _ => {
                    *a.data.last_mut().unwrap() ^= 1;
                }
            });
            let error = match field {
                0 => InstructionError::InvalidAccountOwner,
                1 | 2 => InstructionError::InvalidAccountData,
                _ => InstructionError::InvalidSeeds,
            };
            expect_failure(&mut f, valid.clone(), error);
            f.svm.set_account(address, original).unwrap();
        }
        let invalid = Pubkey::new_unique();
        f.svm
            .set_account(invalid, f.svm.get_account(&address).unwrap())
            .unwrap();
        let mut ix = valid.clone();
        ix.accounts[index].pubkey = invalid;
        // The asset-vault relationship precedes loading the Vault itself.
        expect_failure(
            &mut f,
            ix,
            if index == 2 {
                InstructionError::InvalidSeeds
            } else {
                InstructionError::Custom(31)
            },
        );
    }
}

#[test]
fn buy_checks_cover_creation_pda_owner_empty_data_and_reinitialization() {
    let mut f = Fixture::new();
    let valid = valid_buy(&f);
    let mut ix = valid.clone();
    ix.accounts[4].pubkey = Pubkey::new_unique();
    expect_failure(&mut f, ix, InstructionError::InvalidSeeds);
    let cover = f.cover_address(42);
    for (owner, data, error) in [
        (airbag::ID, vec![3; 155], InstructionError::Custom(20)),
        (
            SYSTEM_PROGRAM,
            vec![6; 110],
            InstructionError::InvalidAccountData,
        ),
    ] {
        f.svm
            .set_account(
                cover,
                Account {
                    lamports: 10_000_000,
                    data,
                    owner,
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
        expect_failure(&mut f, valid.clone(), error);
    }
    f.svm.set_account(cover, Account::default()).unwrap();
    succeeds(&mut f, valid.clone());
    expect_failure(&mut f, valid, InstructionError::Custom(20));
}

#[test]
fn buy_checks_token_program_owners_mints_authorities_state_lengths_and_custody_identity() {
    let mut f = Fixture::new();
    let valid = valid_buy(&f);
    for address in [f.buyer_token.pubkey(), f.custody] {
        for field in 0..5 {
            let original = mutate_account(&mut f, address, |a| match field {
                0 => a.owner = SYSTEM_PROGRAM,
                1 => a.data[..32].fill(0),
                2 => a.data[32..64].fill(0),
                3 => a.data[108] = 0,
                _ => {
                    a.data.pop();
                }
            });
            expect_failure(
                &mut f,
                valid.clone(),
                if field == 0 {
                    InstructionError::InvalidAccountOwner
                } else {
                    InstructionError::InvalidAccountData
                },
            );
            f.svm.set_account(address, original).unwrap();
        }
    }
    let mut ix = valid.clone();
    ix.accounts[6].pubkey = f.buyer_token.pubkey();
    expect_failure(&mut f, ix, InstructionError::InvalidAccountData);
    for index in [10, 11, 12, 13] {
        let mut ix = valid.clone();
        ix.accounts[index].pubkey = f.keeper.pubkey();
        expect_failure(
            &mut f,
            ix,
            if index == 12 {
                InstructionError::Custom(0)
            } else {
                InstructionError::IncorrectProgramId
            },
        );
    }
}

#[test]
fn buy_rejects_invalid_oracle_addresses_and_invalid_remaining_feed() {
    let mut f = Fixture::new();
    let valid = valid_buy(&f);
    for index in [7, 8, 9] {
        let mut ix = valid.clone();
        ix.accounts[index].pubkey = Pubkey::new_unique();
        expect_failure(&mut f, ix, InstructionError::Custom(14));
    }
    // Buying may use either healthy feed. Isolate each source so a healthy fallback
    // cannot mask its owner's, discriminator's or embedded feed ID's validation.
    for (address, other, timestamp_offset) in
        [(f.pyth, f.chainlink, 208), (f.chainlink, f.pyth, 93)]
    {
        let other_original = mutate_account(&mut f, other, |a| {
            a.data[timestamp_offset..timestamp_offset + 8].fill(0)
        });
        for field in 0..if address == f.pyth { 3 } else { 2 } {
            let original = mutate_account(&mut f, address, |a| match field {
                0 => a.owner = SYSTEM_PROGRAM,
                1 => a.data[0] ^= 255,
                _ => a.data[41] ^= 1,
            });
            expect_failure(&mut f, valid.clone(), InstructionError::Custom(25));
            f.svm.set_account(address, original).unwrap();
        }
        f.svm.set_account(other, other_original).unwrap();
    }
}

#[test]
fn buy_rejects_lock_and_timestamp_overflow_and_premium_slippage_atomically() {
    let mut f = Fixture::new();
    let valid = valid_buy(&f);
    let custody = f.custody;
    mutate_account(&mut f, custody, |a| {
        a.data[64..72].copy_from_slice(&u64::MAX.to_le_bytes())
    });
    for offset in [82, 90] {
        let vault = f.vault;
        let original = mutate_account(&mut f, vault, |a| {
            a.data[offset..offset + 8].copy_from_slice(&u64::MAX.to_le_bytes())
        });
        expect_failure(&mut f, valid.clone(), InstructionError::ArithmeticOverflow);
        f.svm.set_account(vault, original).unwrap();
    }
    for offset in [106, 114] {
        // Staleness and activation seconds must fit a signed timestamp.
        let config = f.config;
        let original = mutate_account(&mut f, config, |a| {
            a.data[offset..offset + 8].copy_from_slice(&u64::MAX.to_le_bytes())
        });
        expect_failure(&mut f, valid.clone(), InstructionError::ArithmeticOverflow);
        f.svm.set_account(config, original).unwrap();
    }
    let mut ix = valid;
    ix.data[34..42].fill(0); // max_premium = 0, below the 0.10 aUSDC floor.
    expect_failure(&mut f, ix, InstructionError::Custom(17));
}

pub(super) fn lp_instruction(
    tag: u8,
    owner: Pubkey,
    user_token: Pubkey,
    vault: Pubkey,
    custody: Pubkey,
    amount: u128,
) -> Instruction {
    let position =
        Pubkey::find_program_address(&[b"lp", vault.as_ref(), owner.as_ref()], &airbag::ID).0;
    let mut data = vec![tag];
    if tag == 9 {
        data.extend_from_slice(&u64::try_from(amount).unwrap().to_le_bytes());
    } else {
        data.extend_from_slice(&amount.to_le_bytes());
    }
    let mut accounts = vec![
        AccountMeta::new(owner, true),
        AccountMeta::new(vault, false),
        AccountMeta::new(position, false),
        AccountMeta::new(user_token, false),
        AccountMeta::new(custody, false),
    ];
    if tag == 9 {
        accounts.push(AccountMeta::new_readonly(SYSTEM_PROGRAM, false));
    }
    accounts.extend([
        AccountMeta::new_readonly(token_program(), false),
        AccountMeta::new_readonly(event_authority(), false),
        AccountMeta::new_readonly(airbag::ID, false),
    ]);
    instruction(data, accounts)
}

pub(super) fn expire_instruction(f: &Fixture, nonce: u64) -> Instruction {
    let mut data = vec![17];
    data.extend_from_slice(&nonce.to_le_bytes());
    instruction(
        data,
        vec![
            AccountMeta::new_readonly(f.payer.pubkey(), true),
            AccountMeta::new(f.cover_address(nonce), false),
            AccountMeta::new(f.vault, false),
            AccountMeta::new(f.buyer.pubkey(), false),
            AccountMeta::new_readonly(f.tape, false),
            AccountMeta::new_readonly(event_authority(), false),
            AccountMeta::new_readonly(airbag::ID, false),
        ],
    )
}

#[test]
fn admin_has_no_override_to_trigger_or_expire_or_redirect_a_claim() {
    let mut f = Fixture::new();
    buy_trigger_cover(&mut f, 0);
    install_trigger_tape(&mut f, &[]);
    set_clock_timestamp(&mut f.svm, TEST_TS + 140);
    let mut trigger = trigger_instruction(&f, 42);
    trigger.accounts[0].pubkey = f.admin.pubkey();
    expect_failure(&mut f, trigger.clone(), InstructionError::Custom(32));
    let mut expire = expire_instruction(&f, 42);
    expire.accounts[0].pubkey = f.admin.pubkey();
    expect_failure(&mut f, expire.clone(), InstructionError::Custom(34));
    install_trigger_tape(&mut f, &[(14_250_000_000, TEST_TS + 140, 0)]);
    let mut redirected = trigger.clone();
    redirected.accounts[3].pubkey = f.admin.pubkey();
    expect_failure(&mut f, redirected, InstructionError::InvalidAccountData);
    set_clock_timestamp(&mut f.svm, TEST_TS + 14_541);
    expect_failure(&mut f, expire, InstructionError::Custom(35));
    // Admin remains an ordinary permissionless caller for a legitimately touched cover.
    succeeds(&mut f, trigger);
}

#[test]
fn admin_and_keeper_cannot_withdraw_another_lps_shares_or_move_custody_tokens() {
    let mut f = Fixture::new();
    let deposit = lp_instruction(
        9,
        f.buyer.pubkey(),
        f.buyer_token.pubkey(),
        f.vault,
        f.custody,
        100_000_000,
    );
    succeeds(&mut f, deposit);
    let valid = lp_instruction(
        10,
        f.buyer.pubkey(),
        f.buyer_token.pubkey(),
        f.vault,
        f.custody,
        1,
    );
    for role in [f.admin.pubkey(), f.keeper.pubkey()] {
        let mut unauthorized = valid.clone();
        unauthorized.accounts[0].pubkey = role;
        expect_failure(&mut f, unauthorized, InstructionError::InvalidAccountData);
        let destination = create_token_account(&mut f.svm, &f.payer, &f.mint, role);
        let before = token_amount(&f.svm, f.custody);
        let mut data = vec![3];
        data.extend_from_slice(&1_u64.to_le_bytes());
        let transfer = Instruction {
            program_id: token_program(),
            data,
            accounts: vec![
                AccountMeta::new(f.custody, false),
                AccountMeta::new(destination.pubkey(), false),
                AccountMeta::new_readonly(role, true),
            ],
        };
        expect_failure(&mut f, transfer, InstructionError::Custom(4)); // SPL Token OwnerMismatch.
        assert_eq!(token_amount(&f.svm, f.custody), before);
    }
}

#[test]
fn trigger_and_expire_closes_cannot_be_revived_by_same_transaction_refunding() {
    for tag in [16, 17] {
        let mut f = Fixture::new();
        buy_trigger_cover(&mut f, 0);
        if tag == 16 {
            install_trigger_tape(&mut f, &[(14_250_000_000, TEST_TS + 140, 0)]);
            set_clock_timestamp(&mut f.svm, TEST_TS + 140);
        } else {
            install_trigger_tape(&mut f, &[]);
            set_clock_timestamp(&mut f.svm, TEST_TS + 14_541);
        }
        let settle = if tag == 16 {
            trigger_instruction(&f, 42)
        } else {
            expire_instruction(&f, 42)
        };
        let cover = f.cover_address(42);
        let rent = f.svm.get_account(&cover).unwrap().lamports;
        let before_owner = f.svm.get_account(&f.buyer.pubkey()).unwrap().lamports;
        let refund =
            solana_system_interface::instruction::transfer(&f.payer.pubkey(), &cover, rent);
        let result = send_transaction(&mut f.svm, &f.payer, &[settle.clone(), refund], &[]);
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);
        let closed = f.svm.get_account(&cover).unwrap();
        assert_eq!(closed.owner, SYSTEM_PROGRAM);
        assert!(closed.data.is_empty());
        assert_eq!(closed.lamports, rent);
        assert_eq!(
            f.svm.get_account(&f.buyer.pubkey()).unwrap().lamports,
            before_owner + rent
        );
        expect_failure(&mut f, settle, InstructionError::InvalidAccountOwner);
    }
}

#[test]
fn buy_rejects_unexpected_writable_readonly_accounts() {
    let mut f = Fixture::new();
    let valid = valid_buy(&f);
    for index in [1, 2, 7, 8, 9, 12] {
        let mut ix = valid.clone();
        ix.accounts[index].is_writable = true;
        expect_failure(&mut f, ix, InstructionError::InvalidAccountData);
    }
}

#[test]
fn settlement_rejects_rent_destination_overflow_atomically() {
    for tag in [16, 17] {
        let mut f = Fixture::new();
        buy_trigger_cover(&mut f, 0);
        let entries = if tag == 16 {
            vec![(14_250_000_000, TEST_TS + 140, 0)]
        } else {
            vec![]
        };
        install_trigger_tape(&mut f, &entries);
        set_clock_timestamp(&mut f.svm, TEST_TS + 14_541);
        let owner = f.buyer.pubkey();
        mutate_account(&mut f, owner, |a| a.lamports = u64::MAX);
        let settle = if tag == 16 {
            trigger_instruction(&f, 42)
        } else {
            expire_instruction(&f, 42)
        };
        expect_failure(&mut f, settle, InstructionError::ArithmeticOverflow);
    }
}

#[test]
fn pause_allows_deposits_observations_volatility_and_admin_operations() {
    let mut f = Fixture::new();
    let pause = admin_instruction(&f, 3);
    succeeds(&mut f, pause);
    let buy = valid_buy(&f);
    expect_failure(&mut f, buy, InstructionError::Custom(24));
    for ix in [
        admin_instruction(&f, 2),
        admin_instruction(&f, 5),
        add_asset_instruction(&f),
        initialize_vault_instruction(&f),
        volatility_instruction(&f),
    ] {
        succeeds(&mut f, ix);
    }
    initialize_full_tape(&mut f);
    let observe = observe_instruction(&f);
    succeeds(&mut f, observe);
    let deposit = lp_instruction(
        9,
        f.buyer.pubkey(),
        f.buyer_token.pubkey(),
        f.vault,
        f.custody,
        100_000_000,
    );
    succeeds(&mut f, deposit);
    let unpause = admin_instruction(&f, 4);
    succeeds(&mut f, unpause);
    let buy = valid_buy(&f);
    succeeds(&mut f, buy);
}
