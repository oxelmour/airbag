use base64::{engine::general_purpose::STANDARD, Engine};
use litesvm::LiteSVM;
use solana_sdk::{
    account::Account,
    clock::Clock,
    instruction::{AccountMeta, Instruction, InstructionError},
    pubkey::Pubkey,
    signature::{Keypair, Signer},
    transaction::{Transaction, TransactionError},
};
use solana_system_interface::instruction::create_account;
use std::{path::Path, str::FromStr};

const TOKEN_PROGRAM_ID: &str = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const MINT_DATA_LEN: usize = 82;
const TOKEN_ACCOUNT_DATA_LEN: usize = 165;

/// Captures the observable result of sending one LiteSVM transaction.
#[allow(dead_code)]
pub struct TransactionOutcome {
    pub logs: Vec<String>,
    pub inner_instruction_data: Vec<Vec<u8>>,
    pub return_data: Vec<u8>,
    pub error_code: Option<u32>,
    pub transaction_error: Option<TransactionError>,
    pub compute_units_consumed: u64,
}

/// Creates a LiteSVM instance with the built Airbag program loaded.
pub fn create_test_svm() -> LiteSVM {
    let mut svm = LiteSVM::new().with_sysvars().with_default_programs();
    svm.add_program_from_file(
        airbag::ID,
        concat!(env!("CARGO_MANIFEST_DIR"), "/target/deploy/airbag.so"),
    )
    .expect("build the SBF artifact with cargo build-sbf before running tests");
    set_upgrade_authority(&mut svm, Pubkey::default());
    svm
}

/// Creates and funds a test payer with 0.5 SOL.
pub fn create_funded_payer(svm: &mut LiteSVM) -> Keypair {
    let payer = Keypair::new();
    svm.airdrop(&payer.pubkey(), 500_000_000)
        .expect("fund test payer");
    // The first funded payer represents the program deployer's upgrade authority.
    if svm.get_account(&program_data_address()).unwrap().data[13..45] == [0; 32] {
        set_upgrade_authority(svm, payer.pubkey());
    }
    payer
}

pub fn loader_id() -> Pubkey {
    Pubkey::from_str("BPFLoaderUpgradeab1e11111111111111111111111").unwrap()
}

pub fn program_data_address() -> Pubkey {
    Pubkey::find_program_address(&[airbag::ID.as_ref()], &loader_id()).0
}

pub fn set_upgrade_authority(svm: &mut LiteSVM, authority: Pubkey) {
    let mut data = vec![0; 45];
    data[..4].copy_from_slice(&3u32.to_le_bytes());
    data[12] = 1;
    data[13..45].copy_from_slice(authority.as_ref());
    svm.set_account(
        program_data_address(),
        Account {
            lamports: svm.minimum_balance_for_rent_exemption(data.len()),
            data,
            owner: loader_id(),
            executable: false,
            rent_epoch: 0,
        },
    )
    .unwrap();
}

/// Creates a six-decimal aUSDC test mint controlled by the payer.
pub fn create_ausdc_mint(svm: &mut LiteSVM, payer: &Keypair) -> Keypair {
    let mint = Keypair::new();
    let create = create_account(
        &payer.pubkey(),
        &mint.pubkey(),
        svm.minimum_balance_for_rent_exemption(MINT_DATA_LEN),
        MINT_DATA_LEN as u64,
        &token_program_id(),
    );
    let mut initialize_data = vec![20, 6];
    initialize_data.extend_from_slice(payer.pubkey().as_ref());
    initialize_data.push(0);
    initialize_data.extend_from_slice(&[0; 32]);
    let initialize = Instruction {
        program_id: token_program_id(),
        accounts: vec![AccountMeta::new(mint.pubkey(), false)],
        data: initialize_data,
    };
    send_and_assert_success(svm, payer, &[create, initialize], &[&mint]);
    mint
}

/// Creates a standard SPL token account for the specified mint and owner.
pub fn create_token_account(
    svm: &mut LiteSVM,
    payer: &Keypair,
    mint: &Keypair,
    owner: Pubkey,
) -> Keypair {
    let token_account = Keypair::new();
    let create = create_account(
        &payer.pubkey(),
        &token_account.pubkey(),
        svm.minimum_balance_for_rent_exemption(TOKEN_ACCOUNT_DATA_LEN),
        TOKEN_ACCOUNT_DATA_LEN as u64,
        &token_program_id(),
    );
    let mut initialize_data = vec![18];
    initialize_data.extend_from_slice(owner.as_ref());
    let initialize = Instruction {
        program_id: token_program_id(),
        accounts: vec![
            AccountMeta::new(token_account.pubkey(), false),
            AccountMeta::new_readonly(mint.pubkey(), false),
        ],
        data: initialize_data,
    };
    send_and_assert_success(svm, payer, &[create, initialize], &[&token_account]);
    token_account
}

/// Mints aUSDC units into a token account using the payer as mint authority.
pub fn mint_to(
    svm: &mut LiteSVM,
    payer: &Keypair,
    mint: &Keypair,
    token_account: &Keypair,
    amount: u64,
) {
    let mut data = vec![7];
    data.extend_from_slice(&amount.to_le_bytes());
    let instruction = Instruction {
        program_id: token_program_id(),
        accounts: vec![
            AccountMeta::new(mint.pubkey(), false),
            AccountMeta::new(token_account.pubkey(), false),
            AccountMeta::new_readonly(payer.pubkey(), true),
        ],
        data,
    };
    send_and_assert_success(svm, payer, &[instruction], &[]);
}

/// Returns the raw SPL token balance held by a standard token account.
pub fn read_token_balance(svm: &LiteSVM, token_account: &Keypair) -> u64 {
    let account = svm
        .get_account(&token_account.pubkey())
        .expect("token account must exist");
    assert_eq!(account.owner, token_program_id());
    assert!(account.data.len() >= TOKEN_ACCOUNT_DATA_LEN);
    u64::from_le_bytes(
        account.data[64..72]
            .try_into()
            .expect("SPL token amount must be eight bytes"),
    )
}

/// Advances the test clock to the provided Unix timestamp.
pub fn set_clock_timestamp(svm: &mut LiteSVM, unix_timestamp: i64) {
    let mut clock: Clock = svm.get_sysvar();
    assert!(
        unix_timestamp > clock.unix_timestamp,
        "test clock timestamp must move forward"
    );
    clock.unix_timestamp = unix_timestamp;
    svm.set_sysvar(&clock);
    assert_eq!(svm.get_sysvar::<Clock>().unix_timestamp, unix_timestamp);
}

/// Loads a base64-encoded account fixture with its owner and lamports into LiteSVM.
pub fn load_fixture_account(svm: &mut LiteSVM, fixture_path: impl AsRef<Path>) -> Pubkey {
    let fixture_path = fixture_path.as_ref();
    let fixture_path = if fixture_path.is_absolute() {
        fixture_path.to_path_buf()
    } else {
        Path::new(env!("CARGO_MANIFEST_DIR")).join(fixture_path)
    };
    let fixture: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&fixture_path).expect("read account fixture"))
            .expect("parse account fixture JSON");
    let field = |name: &str| {
        fixture
            .get(name)
            .unwrap_or_else(|| panic!("fixture is missing {name}"))
    };
    let address = Pubkey::from_str(
        field("address")
            .as_str()
            .expect("fixture address must be a string"),
    )
    .expect("fixture address must be a public key");
    let owner = Pubkey::from_str(
        field("owner")
            .as_str()
            .expect("fixture owner must be a string"),
    )
    .expect("fixture owner must be a public key");
    let lamports = field("lamports")
        .as_u64()
        .expect("fixture lamports must be an unsigned integer");
    let data = STANDARD
        .decode(
            field("data_base64")
                .as_str()
                .expect("fixture data_base64 must be a string"),
        )
        .expect("fixture data_base64 must be valid base64");
    svm.set_account(
        address,
        Account {
            lamports,
            data,
            owner,
            executable: false,
            rent_epoch: 0,
        },
    )
    .expect("load fixture account into LiteSVM");
    address
}

/// Sends a transaction and returns its logs, inner instruction data, and errors.
pub fn send_transaction(
    svm: &mut LiteSVM,
    payer: &Keypair,
    instructions: &[Instruction],
    additional_signers: &[&Keypair],
) -> TransactionOutcome {
    let signers = std::iter::once(payer)
        .chain(additional_signers.iter().copied())
        .collect::<Vec<_>>();
    // A fresh blockhash per transaction, so sending the same instruction
    // twice in a row (a second observe, repeated grow_tape calls) is not
    // rejected as a duplicate transaction.
    svm.expire_blockhash();
    let transaction = Transaction::new_signed_with_payer(
        instructions,
        Some(&payer.pubkey()),
        &signers,
        svm.latest_blockhash(),
    );
    let (metadata, transaction_error) = match svm.send_transaction(transaction) {
        Ok(metadata) => (metadata, None),
        Err(failure) => (failure.meta, Some(failure.err)),
    };
    let error_code = transaction_error.as_ref().and_then(|error| match error {
        TransactionError::InstructionError(_, InstructionError::Custom(code)) => Some(*code),
        _ => None,
    });
    TransactionOutcome {
        logs: metadata.logs,
        inner_instruction_data: metadata
            .inner_instructions
            .into_iter()
            .flatten()
            .map(|inner| inner.instruction.data)
            .collect(),
        return_data: metadata.return_data.data,
        error_code,
        transaction_error,
        compute_units_consumed: metadata.compute_units_consumed,
    }
}

/// Asserts that a transaction failed with the expected Airbag custom error.
pub fn assert_transaction_failed_with_airbag_error(
    result: &TransactionOutcome,
    expected: airbag::errors::AirbagError,
) {
    assert_eq!(result.error_code, Some(expected as u32));
    assert!(result.transaction_error.is_some());
}

/// Derives the program's event-authority PDA for instruction construction.
pub fn event_authority() -> Pubkey {
    Pubkey::find_program_address(&[b"event_authority"], &airbag::ID).0
}

/// Sends a transaction and fails the test with its logs unless it succeeds.
fn send_and_assert_success(
    svm: &mut LiteSVM,
    payer: &Keypair,
    instructions: &[Instruction],
    additional_signers: &[&Keypair],
) {
    let result = send_transaction(svm, payer, instructions, additional_signers);
    assert_eq!(
        result.transaction_error, None,
        "setup transaction failed: {:?}",
        result.logs
    );
}

/// Returns the public key of the standard SPL Token program.
fn token_program_id() -> Pubkey {
    Pubkey::from_str(TOKEN_PROGRAM_ID).expect("standard SPL Token program ID is valid")
}
