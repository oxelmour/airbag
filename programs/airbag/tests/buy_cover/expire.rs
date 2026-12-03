use super::*;
use solana_sdk::instruction::InstructionError;

const EXPIRY: i64 = TEST_TS + 14_540;

fn expire_instruction(fixture: &Fixture, nonce: u64) -> Instruction {
    let mut data = vec![17];
    data.extend_from_slice(&nonce.to_le_bytes());
    Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new_readonly(fixture.payer.pubkey(), true),
            AccountMeta::new(fixture.cover_address(nonce), false),
            AccountMeta::new(fixture.vault, false),
            AccountMeta::new(fixture.buyer.pubkey(), false),
            AccountMeta::new_readonly(fixture.tape, false),
            AccountMeta::new_readonly(event_authority(), false),
            AccountMeta::new_readonly(airbag::ID, false),
        ],
        data,
    }
}

#[test]
fn anyone_expires_untouched_cover_unlocks_payout_keeps_premium_and_returns_rent() {
    let mut fixture = Fixture::new();
    buy_trigger_cover(&mut fixture, 0);
    install_trigger_tape(&mut fixture, &[]);
    let cover = fixture.cover_address(42);
    let rent = fixture.svm.get_account(&cover).unwrap().lamports;
    let owner_lamports = fixture
        .svm
        .get_account(&fixture.buyer.pubkey())
        .unwrap()
        .lamports;
    let owner_tokens = read_token_balance(&fixture.svm, &fixture.buyer_token);
    let custody = token_amount(&fixture.svm, fixture.custody);
    assert_eq!(custody, 1_002_047_174);
    set_clock_timestamp(&mut fixture.svm, TEST_TS + 14_541);
    let instruction = expire_instruction(&fixture, 42);
    let result = send_transaction(&mut fixture.svm, &fixture.payer, &[instruction], &[]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert!(fixture.svm.get_account(&cover).is_none());
    assert_eq!(
        fixture
            .svm
            .get_account(&fixture.buyer.pubkey())
            .unwrap()
            .lamports,
        owner_lamports + rent
    );
    assert_eq!(
        read_token_balance(&fixture.svm, &fixture.buyer_token),
        owner_tokens
    );
    assert_eq!(token_amount(&fixture.svm, fixture.custody), custody);
    let account = fixture.svm.get_account(&fixture.vault).unwrap();
    let vault = airbag::state::vault::Vault::read_from(&account.data).unwrap();
    assert_eq!(vault.locked, 0);
    assert_eq!(vault.locked_by_asset_side, [[0; 2]; 4]);
    let mut expected = vec![228, 69, 165, 46, 81, 203, 154, 29, 5];
    expected.extend_from_slice(cover.as_ref());
    expected.extend_from_slice(fixture.buyer.pubkey().as_ref());
    assert!(result.inner_instruction_data.contains(&expected));
    use base64::{engine::general_purpose::STANDARD, Engine};
    assert!(result.logs.contains(&format!(
        "Program data: {}",
        STANDARD.encode(&expected[8..])
    )));
}

fn ended_cover(side: u8) -> Fixture {
    let mut fixture = Fixture::new();
    buy_trigger_cover(&mut fixture, side);
    install_trigger_tape(&mut fixture, &[]);
    set_clock_timestamp(&mut fixture.svm, EXPIRY + 1);
    fixture
}

fn assert_expire_failure(
    fixture: &mut Fixture,
    instruction: Instruction,
    expected: InstructionError,
) {
    let before = trigger_snapshot(fixture);
    let result = send_transaction(&mut fixture.svm, &fixture.payer, &[instruction], &[]);
    assert_eq!(
        result.transaction_error,
        Some(solana_sdk::transaction::TransactionError::InstructionError(
            0, expected
        )),
        "{:?}",
        result.logs
    );
    assert_eq!(
        trigger_snapshot(fixture),
        before,
        "failed expiry must leave all cover, owner, token, vault and tape accounts unchanged"
    );
}

#[test]
fn expire_requires_strictly_after_expiry() {
    let mut fixture = Fixture::new();
    buy_trigger_cover(&mut fixture, 0);
    install_trigger_tape(&mut fixture, &[]);
    let instruction = expire_instruction(&fixture, 42);
    for now in [TEST_TS + 21, EXPIRY - 1, EXPIRY] {
        set_clock_timestamp(&mut fixture.svm, now);
        assert_expire_failure(
            &mut fixture,
            instruction.clone(),
            InstructionError::Custom(34),
        );
    }
}

#[test]
fn expire_refuses_either_oracle_touch_at_both_window_boundaries_for_both_sides() {
    for side in [0, 1] {
        for source in [0, 1] {
            for ts in [TEST_TS + 140, EXPIRY] {
                let mut fixture = ended_cover(side);
                let limit = if side == 0 {
                    14_250_000_000
                } else {
                    15_750_000_000
                };
                install_trigger_tape(&mut fixture, &[(limit, ts, source)]);
                let instruction = expire_instruction(&fixture, 42);
                assert_expire_failure(&mut fixture, instruction, InstructionError::Custom(35));
                // A refused expiry leaves the claim available to trigger, even after expiry.
                let trigger = trigger_instruction(&fixture, 42);
                let result = send_transaction(&mut fixture.svm, &fixture.payer, &[trigger], &[]);
                assert_eq!(result.transaction_error, None, "{:?}", result.logs);
            }
        }
    }
}

#[test]
fn expire_ignores_touches_outside_window_and_preserves_other_covers_and_shares() {
    for side in [0, 1] {
        let mut fixture = Fixture::new();
        buy_trigger_cover(&mut fixture, side);
        let second = fixture.buy_instruction(43, 1, 15_750_000_000, 14_400, 50_000_000, u64::MAX);
        let result = send_transaction(
            &mut fixture.svm,
            &fixture.payer,
            &[second],
            &[&fixture.buyer],
        );
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);
        let second_cover = fixture.svm.get_account(&fixture.cover_address(43)).unwrap();
        let before = fixture.svm.get_account(&fixture.vault).unwrap();
        let shares = airbag::state::vault::Vault::read_from(&before.data)
            .unwrap()
            .total_shares;
        let touch = if side == 0 {
            14_000_000_000
        } else {
            16_000_000_000
        };
        install_trigger_tape(
            &mut fixture,
            &[
                (touch, TEST_TS + 139, 0),
                (15_000_000_000, TEST_TS + 141, 1),
                (touch, EXPIRY + 1, 1),
            ],
        );
        set_clock_timestamp(&mut fixture.svm, EXPIRY + 1);
        let instruction = expire_instruction(&fixture, 42);
        let result = send_transaction(&mut fixture.svm, &fixture.payer, &[instruction], &[]);
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);
        let account = fixture.svm.get_account(&fixture.vault).unwrap();
        let vault = airbag::state::vault::Vault::read_from(&account.data).unwrap();
        assert_eq!(vault.total_shares, shares);
        assert_eq!(vault.locked, 50_000_000);
        assert_eq!(
            vault.locked_by_asset_side,
            [[0, 50_000_000], [0; 2], [0; 2], [0; 2]]
        );
        assert_eq!(
            fixture.svm.get_account(&fixture.cover_address(43)).unwrap(),
            second_cover
        );
    }
}

#[test]
fn expire_works_while_paused_and_replay_cannot_return_rent_twice() {
    let mut fixture = ended_cover(0);
    let pause = Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new_readonly(fixture.admin.pubkey(), true),
            AccountMeta::new(fixture.config, false),
        ],
        data: vec![3],
    };
    let result = send_transaction(
        &mut fixture.svm,
        &fixture.payer,
        &[pause],
        &[&fixture.admin],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    let instruction = expire_instruction(&fixture, 42);
    let result = send_transaction(
        &mut fixture.svm,
        &fixture.payer,
        &[instruction.clone()],
        &[],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert_expire_failure(
        &mut fixture,
        instruction,
        InstructionError::InvalidAccountOwner,
    );
}

#[test]
fn expire_checks_retained_slots_of_wrapped_tape() {
    for retained_touch in [false, true] {
        let mut fixture = ended_cover(0);
        let mut entries = vec![(15_000_000_000, TEST_TS + 141, 0); 2049];
        entries[0].0 = 14_000_000_000; // overwritten
        if retained_touch {
            entries[2047].0 = 14_000_000_000;
        }
        install_trigger_tape(&mut fixture, &entries);
        let instruction = expire_instruction(&fixture, 42);
        if retained_touch {
            assert_expire_failure(&mut fixture, instruction, InstructionError::Custom(35));
        } else {
            let result = send_transaction(&mut fixture.svm, &fixture.payer, &[instruction], &[]);
            assert_eq!(result.transaction_error, None, "{:?}", result.logs);
        }
    }
}

#[test]
fn expire_validates_signer_writability_event_accounts_nonce_and_payload() {
    let mut fixture = ended_cover(0);
    let valid = expire_instruction(&fixture, 42);
    let mut instruction = valid.clone();
    instruction.accounts[0] = AccountMeta::new_readonly(fixture.admin.pubkey(), false);
    assert_expire_failure(
        &mut fixture,
        instruction,
        InstructionError::MissingRequiredSignature,
    );
    for index in 1..=3 {
        let mut instruction = valid.clone();
        instruction.accounts[index].is_writable = false;
        assert_expire_failure(
            &mut fixture,
            instruction,
            InstructionError::InvalidAccountData,
        );
    }
    for index in [4, 5] {
        let mut instruction = valid.clone();
        instruction.accounts[index].is_writable = true;
        assert_expire_failure(
            &mut fixture,
            instruction,
            InstructionError::InvalidAccountData,
        );
    }
    for (index, expected) in [
        (5, InstructionError::Custom(0)),
        (6, InstructionError::IncorrectProgramId),
    ] {
        let mut instruction = valid.clone();
        instruction.accounts[index].pubkey = fixture.admin.pubkey();
        assert_expire_failure(&mut fixture, instruction, expected);
    }
    let mut instruction = valid.clone();
    instruction.data[1..].copy_from_slice(&43_u64.to_le_bytes());
    assert_expire_failure(&mut fixture, instruction, InstructionError::InvalidSeeds);
    for data in [vec![17], vec![17; 8], vec![17; 10]] {
        let mut instruction = valid.clone();
        instruction.data = data;
        assert_expire_failure(
            &mut fixture,
            instruction,
            InstructionError::InvalidInstructionData,
        );
    }
    let mut instruction = valid;
    instruction.accounts.pop();
    #[allow(deprecated)]
    let missing_accounts = InstructionError::NotEnoughAccountKeys;
    assert_expire_failure(&mut fixture, instruction, missing_accounts);
}

#[test]
fn expire_validates_owners_discriminators_lengths_and_pdas() {
    let mut fixture = ended_cover(0);
    let valid = expire_instruction(&fixture, 42);
    for index in [1, 2, 4] {
        let address = valid.accounts[index].pubkey;
        let original = fixture.svm.get_account(&address).unwrap();
        for bad_shape in [0, 1, 2] {
            let mut changed = original.clone();
            let expected = match bad_shape {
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
            fixture.svm.set_account(address, changed).unwrap();
            assert_expire_failure(&mut fixture, valid.clone(), expected);
        }
        fixture.svm.set_account(address, original.clone()).unwrap();
        let spoofed = Pubkey::new_unique();
        fixture.svm.set_account(spoofed, original.clone()).unwrap();
        let mut instruction = valid.clone();
        instruction.accounts[index].pubkey = spoofed;
        let expected = if index == 2 {
            InstructionError::InvalidAccountData
        } else {
            InstructionError::InvalidSeeds
        };
        assert_expire_failure(&mut fixture, instruction, expected);
        if index != 4 {
            let mut changed = original.clone();
            let bump = changed.data.last_mut().unwrap();
            *bump = bump.wrapping_sub(1);
            fixture.svm.set_account(address, changed).unwrap();
            assert_expire_failure(&mut fixture, valid.clone(), InstructionError::InvalidSeeds);
            fixture.svm.set_account(address, original).unwrap();
        }
    }
}

#[test]
fn expire_validates_active_state_owner_asset_vault_and_tape_relationships() {
    let mut fixture = ended_cover(0);
    let valid = expire_instruction(&fixture, 42);
    let mut wrong_owner = valid.clone();
    wrong_owner.accounts[3].pubkey = fixture.admin.pubkey();
    assert_expire_failure(
        &mut fixture,
        wrong_owner,
        InstructionError::InvalidAccountData,
    );
    let cover = fixture.cover_address(42);
    let original = fixture.svm.get_account(&cover).unwrap();
    for (offset, value, expected) in [
        (107, 1, InstructionError::Custom(33)),
        (107, 2, InstructionError::Custom(33)),
        (33, 4, InstructionError::InvalidAccountData),
        (33, 3, InstructionError::InvalidAccountData),
        (66, 2, InstructionError::InvalidAccountData),
    ] {
        let mut changed = original.clone();
        changed.data[offset] = value;
        fixture.svm.set_account(cover, changed).unwrap();
        assert_expire_failure(&mut fixture, valid.clone(), expected);
    }
    let mut changed = original.clone();
    changed.data[34..66].copy_from_slice(Pubkey::new_unique().as_ref());
    fixture.svm.set_account(cover, changed).unwrap();
    assert_expire_failure(
        &mut fixture,
        valid.clone(),
        InstructionError::InvalidAccountData,
    );
    fixture.svm.set_account(cover, original).unwrap();
    let original = fixture.svm.get_account(&fixture.tape).unwrap();
    let mut changed = original;
    changed.data[1] = 1;
    fixture.svm.set_account(fixture.tape, changed).unwrap();
    assert_expire_failure(&mut fixture, valid, InstructionError::InvalidAccountData);
}

#[test]
fn expire_propagates_invalid_tape_errors_instead_of_treating_them_as_no_touch() {
    let mut fixture = ended_cover(0);
    install_trigger_tape(&mut fixture, &[(15_000_000_000, TEST_TS + 141, 0)]);
    let instruction = expire_instruction(&fixture, 42);
    let original = fixture.svm.get_account(&fixture.tape).unwrap();
    for malformed_source in [false, true] {
        let mut changed = original.clone();
        if malformed_source {
            changed.data[30] = 3;
        } else {
            changed.data[18..26].fill(0);
        }
        fixture.svm.set_account(fixture.tape, changed).unwrap();
        assert_expire_failure(
            &mut fixture,
            instruction.clone(),
            InstructionError::InvalidAccountData,
        );
    }
}

#[test]
fn expire_fails_atomically_on_accounting_underflow() {
    let mut fixture = ended_cover(0);
    let instruction = expire_instruction(&fixture, 42);
    let original = fixture.svm.get_account(&fixture.vault).unwrap();
    for offset in [82, 90] {
        let mut changed = original.clone();
        changed.data[offset..offset + 8].copy_from_slice(&99_999_999_u64.to_le_bytes());
        fixture.svm.set_account(fixture.vault, changed).unwrap();
        assert_expire_failure(
            &mut fixture,
            instruction.clone(),
            InstructionError::ArithmeticOverflow,
        );
    }
}
