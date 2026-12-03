use super::*;
use solana_sdk::instruction::InstructionError;

pub(super) fn initialize_demo(fixture: &mut Fixture) -> (Pubkey, Pubkey, Pubkey, Pubkey) {
    let (demo_vault, _) = Pubkey::find_program_address(&[VAULT_SEED, &[1]], &airbag::ID);
    let demo_custody = Pubkey::find_program_address(&[b"vault_token", &[1]], &airbag::ID).0;
    let mut init_vault_data = vec![8, 1];
    init_vault_data.extend_from_slice(fixture.mint.pubkey().as_ref());
    let init_vault = Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new(fixture.admin.pubkey(), true),
            AccountMeta::new_readonly(fixture.config, false),
            AccountMeta::new(demo_vault, false),
            AccountMeta::new_readonly(fixture.mint.pubkey(), false),
            AccountMeta::new(demo_custody, false),
            AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
            AccountMeta::new_readonly(token_program(), false),
        ],
        data: init_vault_data,
    };
    let result = send_transaction(
        &mut fixture.svm,
        &fixture.payer,
        &[init_vault],
        &[&fixture.admin],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    mint_tokens(
        &mut fixture.svm,
        &fixture.payer,
        &fixture.mint,
        demo_custody,
        1_000_000_000,
    );

    let tape = Pubkey::find_program_address(&[b"tape", &[3]], &airbag::ID).0;
    let mut tape_data = vec![0; 32_786];
    tape_data[0] = 5;
    tape_data[1] = 3;
    let tape_account = solana_sdk::account::Account {
        lamports: fixture
            .svm
            .minimum_balance_for_rent_exemption(tape_data.len()),
        data: tape_data,
        owner: airbag::ID,
        executable: false,
        rent_epoch: 0,
    };
    fixture.svm.set_account(tape, tape_account).unwrap();

    let demo_asset = Pubkey::find_program_address(&[b"asset", &[3]], &airbag::ID).0;
    let mut add_demo_data = vec![6, 3, 1];
    add_demo_data.extend_from_slice(demo_vault.as_ref());
    add_demo_data.extend_from_slice(Pubkey::default().as_ref());
    add_demo_data.extend_from_slice(Pubkey::default().as_ref());
    add_demo_data.extend_from_slice(&[0; 32]);
    add_demo_data.extend_from_slice(Pubkey::default().as_ref());
    add_demo_data.extend_from_slice(Pubkey::default().as_ref());
    add_demo_data.extend_from_slice(tape.as_ref());
    let add_demo = Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new(fixture.admin.pubkey(), true),
            AccountMeta::new_readonly(fixture.config, false),
            AccountMeta::new(demo_asset, false),
            AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
        ],
        data: add_demo_data,
    };
    let result = send_transaction(
        &mut fixture.svm,
        &fixture.payer,
        &[add_demo],
        &[&fixture.admin],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);

    (demo_asset, demo_vault, demo_custody, tape)
}

fn set_price_instruction(f: &Fixture, price: u64) -> Instruction {
    let mut data = vec![18];
    data.extend_from_slice(&price.to_le_bytes());
    Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new_readonly(f.keeper.pubkey(), true),
            AccountMeta::new_readonly(f.config, false),
            AccountMeta::new_readonly(f.asset, false),
            AccountMeta::new(f.tape, false),
            AccountMeta::new_readonly(event_authority(), false),
            AccountMeta::new_readonly(airbag::ID, false),
        ],
        data,
    }
}

fn wick_instruction(f: &Fixture) -> Instruction {
    let mut data = vec![19];
    data.extend_from_slice(&42_u64.to_le_bytes());
    Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new_readonly(f.payer.pubkey(), true),
            AccountMeta::new(f.cover_address(42), false),
            AccountMeta::new_readonly(f.asset, false),
            AccountMeta::new(f.tape, false),
            AccountMeta::new_readonly(event_authority(), false),
            AccountMeta::new_readonly(airbag::ID, false),
        ],
        data,
    }
}

fn demo_fixture(side: u8) -> Fixture {
    let mut f = Fixture::new();
    (f.asset, f.vault, f.custody, f.tape) = initialize_demo(&mut f);
    f.pyth = SYSTEM_PROGRAM;
    f.chainlink = SYSTEM_PROGRAM;
    let instruction = set_price_instruction(&f, 15_000_000_000);
    let result = send_transaction(&mut f.svm, &f.payer, &[instruction], &[&f.keeper]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    let limit = if side == 0 {
        14_250_000_000
    } else {
        15_750_000_000
    };
    let instruction = f.buy_instruction(42, side, limit, 300, 100_000_000, u64::MAX);
    let result = send_transaction(&mut f.svm, &f.payer, &[instruction], &[&f.buyer]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    f
}

fn assert_failure(f: &mut Fixture, instruction: Instruction, error: InstructionError) {
    let addresses = [
        f.config,
        f.asset,
        f.tape,
        f.cover_address(42),
        f.vault,
        f.custody,
        f.buyer_token.pubkey(),
    ];
    let before = addresses.map(|address| f.svm.get_account(&address));
    let signers = if instruction.accounts[0].is_signer
        && instruction.accounts[0].pubkey == f.keeper.pubkey()
    {
        vec![&f.keeper]
    } else {
        vec![]
    };
    let result = send_transaction(&mut f.svm, &f.payer, &[instruction], &signers);
    assert_eq!(
        result.transaction_error,
        Some(solana_sdk::transaction::TransactionError::InstructionError(
            0, error
        )),
        "{:?}",
        result.logs
    );
    assert_eq!(addresses.map(|address| f.svm.get_account(&address)), before);
}

#[test]
fn simulated_wick_requires_demo_cover_active_window_and_unused_flag() {
    let mut real = Fixture::new();
    buy_trigger_cover(&mut real, 0);
    install_trigger_tape(&mut real, &[]);
    set_clock_timestamp(&mut real.svm, TEST_TS + 140);
    let instruction = wick_instruction(&real);
    assert_failure(&mut real, instruction, InstructionError::Custom(37));

    let mut f = demo_fixture(0);
    let instruction = wick_instruction(&f);
    assert_failure(&mut f, instruction.clone(), InstructionError::Custom(33));
    set_clock_timestamp(&mut f.svm, TEST_TS + 140);
    let result = send_transaction(&mut f.svm, &f.payer, &[instruction.clone()], &[]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert_failure(&mut f, instruction, InstructionError::Custom(38));

    let mut expired = demo_fixture(0);
    set_clock_timestamp(&mut expired.svm, TEST_TS + 440);
    let instruction = wick_instruction(&expired);
    assert_failure(&mut expired, instruction, InstructionError::Custom(33));
}

#[test]
fn short_wick_is_above_limit_emits_event_and_pays_only_when_triggered() {
    let mut f = demo_fixture(1);
    set_clock_timestamp(&mut f.svm, TEST_TS + 140);
    let before = token_amount(&f.svm, f.custody);
    let instruction = wick_instruction(&f);
    let result = send_transaction(&mut f.svm, &f.payer, &[instruction], &[]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert_eq!(token_amount(&f.svm, f.custody), before);
    let event = result
        .inner_instruction_data
        .iter()
        .find(|data| data.len() == 57 && data[8] == 7)
        .unwrap();
    assert_eq!(&event[9..41], f.cover_address(42).as_ref());
    assert_eq!(read_u64(event, 41), 15_781_500_000);
    assert_eq!(read_u64(event, 49), u64::try_from(TEST_TS + 140).unwrap());
    let instruction = trigger_instruction(&f, 42);
    let result = send_transaction(&mut f.svm, &f.payer, &[instruction], &[]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert_eq!(token_amount(&f.svm, f.custody), before - 100_000_000);
}

#[test]
fn set_demo_price_requires_config_authority_and_positive_price() {
    let mut f = demo_fixture(0);
    let valid = set_price_instruction(&f, 15_100_000_000);
    let mut wrong_authority = valid.clone();
    wrong_authority.accounts[0] = AccountMeta::new_readonly(f.payer.pubkey(), true);
    assert_failure(&mut f, wrong_authority, InstructionError::Custom(36));
    let mut missing_signer = valid.clone();
    missing_signer.accounts[0].is_signer = false;
    assert_failure(
        &mut f,
        missing_signer,
        InstructionError::MissingRequiredSignature,
    );
    let zero = set_price_instruction(&f, 0);
    assert_failure(&mut f, zero, InstructionError::InvalidInstructionData);
    let result = send_transaction(&mut f.svm, &f.payer, &[valid], &[&f.keeper]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    let event = result
        .inner_instruction_data
        .iter()
        .find(|data| data.len() == 57 && data[8] == 6)
        .unwrap();
    assert_eq!(&event[9..41], f.asset.as_ref());
    assert_eq!(read_u64(event, 41), 15_100_000_000);
    assert_eq!(read_u64(event, 49), u64::try_from(TEST_TS + 20).unwrap());
}

#[test]
fn demo_instructions_validate_writable_accounts_signer_nonce_data_and_event_programs() {
    let mut f = demo_fixture(0);
    set_clock_timestamp(&mut f.svm, TEST_TS + 140);
    for valid in [
        wick_instruction(&f),
        set_price_instruction(&f, 15_100_000_000),
    ] {
        let wick = valid.data[0] == 19;
        for index in if wick { vec![1, 3] } else { vec![3] } {
            let mut instruction = valid.clone();
            instruction.accounts[index].is_writable = false;
            assert_failure(&mut f, instruction, InstructionError::InvalidAccountData);
        }
        for index in if wick { vec![2, 4] } else { vec![1, 2, 4] } {
            let mut instruction = valid.clone();
            instruction.accounts[index].is_writable = true;
            assert_failure(&mut f, instruction, InstructionError::InvalidAccountData);
        }
        for (index, error) in [
            (4, InstructionError::Custom(0)),
            (5, InstructionError::IncorrectProgramId),
        ] {
            let mut instruction = valid.clone();
            instruction.accounts[index].pubkey = f.admin.pubkey();
            assert_failure(&mut f, instruction, error);
        }
        for data in [
            vec![valid.data[0]],
            vec![valid.data[0]; 8],
            vec![valid.data[0]; 10],
        ] {
            let mut instruction = valid.clone();
            instruction.data = data;
            assert_failure(
                &mut f,
                instruction,
                InstructionError::InvalidInstructionData,
            );
        }
        let mut missing_account = valid;
        missing_account.accounts.pop();
        #[allow(deprecated)]
        let expected = InstructionError::NotEnoughAccountKeys;
        assert_failure(&mut f, missing_account, expected);
    }
    let mut missing_signer = wick_instruction(&f);
    missing_signer.accounts[0] = AccountMeta::new_readonly(f.admin.pubkey(), false);
    assert_failure(
        &mut f,
        missing_signer,
        InstructionError::MissingRequiredSignature,
    );
    let mut nonce = wick_instruction(&f);
    nonce.data[1..].copy_from_slice(&43_u64.to_le_bytes());
    assert_failure(&mut f, nonce, InstructionError::InvalidSeeds);
}

#[test]
fn demo_instructions_validate_owners_discriminators_lengths_and_pdas() {
    let mut f = demo_fixture(0);
    set_clock_timestamp(&mut f.svm, TEST_TS + 140);
    for valid in [
        wick_instruction(&f),
        set_price_instruction(&f, 15_100_000_000),
    ] {
        for index in [1, 2, 3] {
            let address = valid.accounts[index].pubkey;
            let original = f.svm.get_account(&address).unwrap();
            for field in 0..3 {
                let mut changed = original.clone();
                let error = match field {
                    0 => {
                        changed.owner = SYSTEM_PROGRAM;
                        InstructionError::InvalidAccountOwner
                    }
                    1 => {
                        changed.data[0] = 99;
                        InstructionError::InvalidAccountData
                    }
                    _ => {
                        changed.data.pop();
                        InstructionError::InvalidAccountData
                    }
                };
                f.svm.set_account(address, changed).unwrap();
                assert_failure(&mut f, valid.clone(), error);
            }
            f.svm.set_account(address, original.clone()).unwrap();
            let spoofed = Pubkey::new_unique();
            f.svm.set_account(spoofed, original.clone()).unwrap();
            let mut instruction = valid.clone();
            instruction.accounts[index].pubkey = spoofed;
            let error = if valid.data[0] == 18 && index == 1 {
                InstructionError::InvalidAccountOwner
            } else {
                InstructionError::InvalidSeeds
            };
            assert_failure(&mut f, instruction, error);
            if index != 3 {
                let mut changed = original.clone();
                let bump = changed.data.last_mut().unwrap();
                *bump = bump.wrapping_sub(1);
                f.svm.set_account(address, changed).unwrap();
                assert_failure(&mut f, valid.clone(), InstructionError::InvalidSeeds);
                f.svm.set_account(address, original).unwrap();
            }
        }
    }
}

#[test]
fn demo_rejects_wrong_asset_vault_tape_and_cover_relationships() {
    let mut f = demo_fixture(0);
    set_clock_timestamp(&mut f.svm, TEST_TS + 140);
    let wick = wick_instruction(&f);
    let price = set_price_instruction(&f, 15_100_000_000);
    for (address, offset, bytes, error) in [
        (f.asset, 2, vec![0], InstructionError::Custom(37)),
        (
            f.asset,
            3,
            Pubkey::new_unique().to_bytes().to_vec(),
            InstructionError::Custom(37),
        ),
        (
            f.asset,
            195,
            Pubkey::new_unique().to_bytes().to_vec(),
            InstructionError::InvalidSeeds,
        ),
        (f.tape, 1, vec![0], InstructionError::InvalidAccountData),
    ] {
        let original = f.svm.get_account(&address).unwrap();
        let mut changed = original.clone();
        changed.data[offset..offset + bytes.len()].copy_from_slice(&bytes);
        f.svm.set_account(address, changed).unwrap();
        for instruction in [wick.clone(), price.clone()] {
            assert_failure(&mut f, instruction, error.clone());
        }
        f.svm.set_account(address, original).unwrap();
    }
    for (offset, bytes, error) in [
        (33, vec![0], InstructionError::Custom(37)),
        (
            34,
            Pubkey::new_unique().to_bytes().to_vec(),
            InstructionError::Custom(37),
        ),
        (107, vec![1], InstructionError::Custom(33)),
        (108, vec![2], InstructionError::InvalidAccountData),
        (
            67,
            u64::MAX.to_le_bytes().to_vec(),
            InstructionError::ArithmeticOverflow,
        ),
    ] {
        let address = f.cover_address(42);
        let original = f.svm.get_account(&address).unwrap();
        let mut changed = original.clone();
        // The overflow case needs a short cover; long prices cannot overflow.
        if offset == 67 {
            changed.data[66] = 1;
        }
        changed.data[offset..offset + bytes.len()].copy_from_slice(&bytes);
        f.svm.set_account(address, changed).unwrap();
        assert_failure(&mut f, wick.clone(), error);
        f.svm.set_account(address, original).unwrap();
    }
}

#[test]
fn demo_instructions_reject_timestamp_overflow_and_older_demo_prices() {
    for tag in [18, 19] {
        let mut f = demo_fixture(0);
        set_clock_timestamp(&mut f.svm, TEST_TS + 140);
        let valid = if tag == 18 {
            set_price_instruction(&f, 15_100_000_000)
        } else {
            wick_instruction(&f)
        };
        let original = f.svm.get_account(&f.tape).unwrap();
        let mut changed = original.clone();
        changed.data[14..18].copy_from_slice(&u32::try_from(TEST_TS + 141).unwrap().to_le_bytes());
        f.svm.set_account(f.tape, changed).unwrap();
        assert_failure(&mut f, valid.clone(), InstructionError::Custom(15));
        f.svm.set_account(f.tape, original).unwrap();
        set_clock_timestamp(&mut f.svm, i64::from(u32::MAX) + 1);
        assert_failure(&mut f, valid, InstructionError::InvalidInstructionData);
    }
}

#[test]
fn pause_allows_demo_price_updates_and_wick_simulation() {
    let mut f = demo_fixture(0);
    let pause = Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new_readonly(f.admin.pubkey(), true),
            AccountMeta::new(f.config, false),
        ],
        data: vec![3],
    };
    let result = send_transaction(&mut f.svm, &f.payer, &[pause], &[&f.admin]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    set_clock_timestamp(&mut f.svm, TEST_TS + 140);
    let price = set_price_instruction(&f, 15_100_000_000);
    let result = send_transaction(&mut f.svm, &f.payer, &[price], &[&f.keeper]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    let wick = wick_instruction(&f);
    let result = send_transaction(&mut f.svm, &f.payer, &[wick], &[]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
}
