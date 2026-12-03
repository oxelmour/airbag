mod common;

use common::{
    assert_transaction_failed_with_airbag_error, create_ausdc_mint, create_funded_payer,
    create_test_svm, create_token_account, event_authority, load_fixture_account, mint_to,
    read_token_balance, send_transaction, set_clock_timestamp,
};
use solana_sdk::{
    clock::Clock,
    instruction::{AccountMeta, Instruction, InstructionError},
    signature::Signer,
    transaction::TransactionError,
};

#[test]
fn placeholder_succeeds_and_emits_via_self_cpi() {
    let mut svm = create_test_svm();
    let payer = create_funded_payer(&mut svm);
    let mint = create_ausdc_mint(&mut svm, &payer);
    let token_account = create_token_account(&mut svm, &payer, &mint, payer.pubkey());
    mint_to(&mut svm, &payer, &mint, &token_account, 42_000_000);
    assert_eq!(read_token_balance(&svm, &token_account), 42_000_000);

    let timestamp = svm.get_sysvar::<Clock>().unix_timestamp + 60;
    set_clock_timestamp(&mut svm, timestamp);
    let fixture_address = load_fixture_account(&mut svm, "tests/fixtures/chainlink-sol.json");
    assert!(svm.get_account(&fixture_address).is_some());

    let program_id = airbag::ID;
    let instruction = Instruction {
        program_id,
        accounts: vec![
            AccountMeta::new_readonly(event_authority(), false),
            AccountMeta::new_readonly(program_id, false),
        ],
        data: vec![0],
    };
    let result = send_transaction(&mut svm, &payer, &[instruction], &[]);
    assert_eq!(result.error_code, None);
    assert!(result
        .inner_instruction_data
        .contains(&vec![228, 69, 165, 46, 81, 203, 154, 29, 0]));
    assert!(
        result
            .logs
            .iter()
            .any(|line| line == &format!("Program {program_id} invoke [2]")),
        "the placeholder must emit its event through CPI: {:?}",
        result.logs
    );
}

#[test]
fn dispatcher_and_event_authentication_reject_invalid_transactions() {
    let mut svm = create_test_svm();
    let payer = create_funded_payer(&mut svm);
    let valid_accounts = vec![
        AccountMeta::new_readonly(event_authority(), false),
        AccountMeta::new_readonly(airbag::ID, false),
    ];
    let mut wrong_authority = valid_accounts.clone();
    wrong_authority[0] = AccountMeta::new_readonly(payer.pubkey(), false);
    let mut wrong_program = valid_accounts.clone();
    wrong_program[1] = AccountMeta::new_readonly(payer.pubkey(), false);
    let cases = [
        (
            vec![],
            valid_accounts.clone(),
            InstructionError::InvalidInstructionData,
        ),
        (
            vec![255],
            valid_accounts.clone(),
            InstructionError::InvalidInstructionData,
        ),
        (
            vec![0, 1],
            valid_accounts,
            InstructionError::InvalidInstructionData,
        ),
        (vec![0], vec![], not_enough_account_keys_error()),
        (vec![0], wrong_authority, InstructionError::Custom(0)),
        (vec![0], wrong_program, InstructionError::IncorrectProgramId),
    ];
    for (data, accounts, expected) in cases {
        let instruction = Instruction {
            program_id: airbag::ID,
            accounts,
            data,
        };
        let result = send_transaction(&mut svm, &payer, &[instruction], &[]);
        if expected == InstructionError::Custom(0) {
            assert_transaction_failed_with_airbag_error(
                &result,
                airbag::errors::AirbagError::InvalidEventAuthority,
            );
        } else {
            assert_eq!(
                result.transaction_error,
                Some(TransactionError::InstructionError(0, expected))
            );
        }
    }

    // An external caller cannot forge the PDA signature needed by event self-CPI.
    let instruction = Instruction {
        program_id: airbag::ID,
        accounts: vec![AccountMeta::new_readonly(event_authority(), false)],
        data: vec![228, 69, 165, 46, 81, 203, 154, 29, 0],
    };
    let result = send_transaction(&mut svm, &payer, &[instruction], &[]);
    assert_eq!(
        result.transaction_error,
        Some(TransactionError::InstructionError(
            0,
            InstructionError::MissingRequiredSignature
        ))
    );
}

/// Returns the legacy error variant emitted for missing program accounts.
#[allow(deprecated)]
fn not_enough_account_keys_error() -> InstructionError {
    InstructionError::NotEnoughAccountKeys
}
