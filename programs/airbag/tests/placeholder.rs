//! Transaction seam adapted from the official template's LiteSVM TestContext.
use litesvm::LiteSVM;
use solana_sdk::{
    instruction::{AccountMeta, Instruction, InstructionError},
    signature::{Keypair, Signer},
    transaction::{Transaction, TransactionError},
};

fn setup() -> (LiteSVM, Keypair, solana_sdk::pubkey::Pubkey) {
    let program_id = airbag::ID;
    let mut svm = LiteSVM::new().with_sysvars().with_default_programs();
    let program = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/target/deploy/airbag.so"
    ))
    .expect("build the SBF artifact with cargo build-sbf before running tests");
    svm.add_program(program_id, &program).unwrap();
    let payer = Keypair::new();
    svm.airdrop(&payer.pubkey(), 500_000_000).unwrap();
    let (event_authority, _) = solana_sdk::pubkey::Pubkey::find_program_address(
        &[b"event_authority"],
        &program_id,
    );
    (svm, payer, event_authority)
}

#[test]
fn placeholder_succeeds_and_emits_via_self_cpi() {
    let (mut svm, payer, event_authority) = setup();
    let program_id = airbag::ID;
    let instruction = Instruction {
        program_id,
        accounts: vec![
            AccountMeta::new_readonly(event_authority, false),
            AccountMeta::new_readonly(program_id, false),
        ],
        data: vec![0],
    };
    let tx = Transaction::new_signed_with_payer(
        &[instruction],
        Some(&payer.pubkey()),
        &[&payer],
        svm.latest_blockhash(),
    );
    let result = svm.send_transaction(tx).expect("placeholder must succeed");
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
    let (mut svm, payer, event_authority) = setup();
    let valid_accounts = vec![
        AccountMeta::new_readonly(event_authority, false),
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
        (vec![0], vec![], InstructionError::NotEnoughAccountKeys),
        (vec![0], wrong_authority, InstructionError::Custom(0)),
        (vec![0], wrong_program, InstructionError::IncorrectProgramId),
        // An external caller cannot forge the PDA signature needed by event self-CPI.
        (
            vec![228, 69, 165, 46, 81, 203, 154, 29, 0],
            vec![AccountMeta::new_readonly(event_authority, false)],
            InstructionError::MissingRequiredSignature,
        ),
    ];
    for (data, accounts, expected) in cases {
        let instruction = Instruction {
            program_id: airbag::ID,
            accounts,
            data,
        };
        let tx = Transaction::new_signed_with_payer(
            &[instruction],
            Some(&payer.pubkey()),
            &[&payer],
            svm.latest_blockhash(),
        );
        let error = svm
            .send_transaction(tx)
            .expect_err("invalid transaction must fail");
        assert_eq!(error.err, TransactionError::InstructionError(0, expected));
    }
}
