#[allow(dead_code)]
mod common;

use common::{create_funded_payer, create_test_svm, send_transaction};
use solana_sdk::{
    instruction::{AccountMeta, Instruction, InstructionError},
    pubkey::Pubkey,
    signature::Signer,
    transaction::TransactionError,
};

const CONFIG_DISCRIMINATOR: u8 = 1;
const CONFIG_LEN: usize = 165;

#[test]
fn initialize_config_creates_the_default_config_account() {
    let mut svm = create_test_svm();
    let payer = create_funded_payer(&mut svm);
    let admin = Pubkey::new_unique();
    let keeper = Pubkey::new_unique();
    let demo_authority = Pubkey::new_unique();
    let (config_address, bump) = config_pda();

    let result = send_transaction(
        &mut svm,
        &payer,
        &[initialize_config_instruction(
            payer.pubkey(),
            config_address,
            admin,
            keeper,
            demo_authority,
            true,
        )],
        &[],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);

    let account = svm
        .get_account(&config_address)
        .expect("Config PDA is created");
    assert_eq!(account.owner, airbag::ID);
    assert_eq!(account.data.len(), CONFIG_LEN);
    assert_eq!(account.data[0], CONFIG_DISCRIMINATOR);

    let mut offset = 1;
    assert_eq!(read_pubkey(&account.data, &mut offset), admin);
    assert_eq!(read_pubkey(&account.data, &mut offset), keeper);
    assert_eq!(read_pubkey(&account.data, &mut offset), demo_authority);
    assert_eq!(account.data[offset], 0, "Config starts unpaused");
    offset += 1;
    assert_eq!(read_u16(&account.data, &mut offset), 2_500);
    assert_eq!(read_u16(&account.data, &mut offset), 2_500);
    assert_eq!(read_u16(&account.data, &mut offset), 4_000);
    assert_eq!(read_u16(&account.data, &mut offset), 20_000);
    assert_eq!(read_u64(&account.data, &mut offset), 120);
    assert_eq!(read_u64(&account.data, &mut offset), 120);
    assert_eq!(read_u16(&account.data, &mut offset), 100);
    assert_eq!(read_u64(&account.data, &mut offset), 100_000);
    assert_eq!(read_u64(&account.data, &mut offset), 1_000_000_000);
    assert_eq!(read_u64(&account.data, &mut offset), 900);
    assert_eq!(read_u64(&account.data, &mut offset), 604_800);
    assert_eq!(read_u64(&account.data, &mut offset), 300);
    assert_eq!(account.data[offset], bump);
    offset += 1;
    assert_eq!(offset, CONFIG_LEN);
}

#[test]
fn initialize_config_rejects_a_second_initialization() {
    let mut svm = create_test_svm();
    let payer = create_funded_payer(&mut svm);
    let (config_address, _) = config_pda();
    let admin = Pubkey::new_unique();
    let keeper = Pubkey::new_unique();
    let demo_authority = Pubkey::new_unique();
    let first_instruction = initialize_config_instruction(
        payer.pubkey(),
        config_address,
        admin,
        keeper,
        demo_authority,
        true,
    );

    let first = send_transaction(&mut svm, &payer, &[first_instruction], &[]);
    assert_eq!(first.transaction_error, None, "{:?}", first.logs);
    let second_instruction = initialize_config_instruction(
        payer.pubkey(),
        config_address,
        Pubkey::new_unique(),
        Pubkey::new_unique(),
        Pubkey::new_unique(),
        true,
    );
    let second = send_transaction(&mut svm, &payer, &[second_instruction], &[]);
    assert_eq!(
        second.error_code,
        Some(airbag::errors::AirbagError::ConfigAlreadyInitialized as u32),
        "transaction error: {:?}; logs: {:?}",
        second.transaction_error,
        second.logs
    );
    assert!(second.transaction_error.is_some());
}

#[test]
fn initialize_config_rejects_a_wrong_pda() {
    let mut svm = create_test_svm();
    let payer = create_funded_payer(&mut svm);
    let result = send_transaction(
        &mut svm,
        &payer,
        &[initialize_config_instruction(
            payer.pubkey(),
            Pubkey::new_unique(),
            Pubkey::new_unique(),
            Pubkey::new_unique(),
            Pubkey::new_unique(),
            true,
        )],
        &[],
    );

    assert_eq!(
        result.transaction_error,
        Some(TransactionError::InstructionError(
            0,
            InstructionError::InvalidSeeds
        ))
    );
}

#[test]
fn initialize_config_requires_the_payer_signature() {
    let mut svm = create_test_svm();
    let fee_payer = create_funded_payer(&mut svm);
    let missing_payer = create_funded_payer(&mut svm);
    let (config_address, _) = config_pda();
    let result = send_transaction(
        &mut svm,
        &fee_payer,
        &[initialize_config_instruction(
            missing_payer.pubkey(),
            config_address,
            Pubkey::new_unique(),
            Pubkey::new_unique(),
            Pubkey::new_unique(),
            false,
        )],
        &[],
    );

    assert_eq!(
        result.transaction_error,
        Some(TransactionError::InstructionError(
            0,
            InstructionError::MissingRequiredSignature
        ))
    );
}

fn config_pda() -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"config"], &airbag::ID)
}

#[test]
fn bootstrap_requires_upgrade_authority() {
    let mut svm = create_test_svm();
    let payer = create_funded_payer(&mut svm);
    common::set_upgrade_authority(&mut svm, Pubkey::new_unique());
    let ix = initialize_config_instruction(
        payer.pubkey(),
        config_pda().0,
        Pubkey::new_unique(),
        Pubkey::new_unique(),
        Pubkey::new_unique(),
        true,
    );
    let result = send_transaction(&mut svm, &payer, &[ix], &[]);
    assert_eq!(
        result.transaction_error,
        Some(TransactionError::InstructionError(
            0,
            InstructionError::Custom(2)
        )),
        "{:?}",
        result.logs
    );
    assert!(svm.get_account(&config_pda().0).is_none());
}

#[test]
fn bootstrap_rejects_zero_authority_keys() {
    for index in 0..3 {
        let mut svm = create_test_svm();
        let payer = create_funded_payer(&mut svm);
        let mut keys = [Pubkey::new_unique(); 3];
        keys[index] = Pubkey::default();
        let ix = initialize_config_instruction(
            payer.pubkey(),
            config_pda().0,
            keys[0],
            keys[1],
            keys[2],
            true,
        );
        let result = send_transaction(&mut svm, &payer, &[ix], &[]);
        assert_eq!(
            result.transaction_error,
            Some(TransactionError::InstructionError(
                0,
                InstructionError::InvalidInstructionData
            )),
            "{:?}",
            result.logs
        );
        assert!(svm.get_account(&config_pda().0).is_none());
    }
}

#[test]
fn bootstrap_accepts_prefunded_config() {
    for lamports in [1, 10_000_000] {
        let mut svm = create_test_svm();
        let payer = create_funded_payer(&mut svm);
        svm.set_account(
            config_pda().0,
            solana_sdk::account::Account {
                lamports,
                data: vec![],
                owner: Pubkey::default(),
                executable: false,
                rent_epoch: 0,
            },
        )
        .unwrap();
        let ix = initialize_config_instruction(
            payer.pubkey(),
            config_pda().0,
            Pubkey::new_unique(),
            Pubkey::new_unique(),
            Pubkey::new_unique(),
            true,
        );
        let result = send_transaction(&mut svm, &payer, &[ix], &[]);
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);
        let config = svm.get_account(&config_pda().0).unwrap();
        assert_eq!(config.owner, airbag::ID);
        assert_eq!(config.data.len(), CONFIG_LEN);
        assert!(
            config.lamports >= lamports.max(svm.minimum_balance_for_rent_exemption(CONFIG_LEN))
        );
    }
}

#[test]
fn bootstrap_validates_program_data_identity_metadata_and_readonly_privilege() {
    for case in 0..7 {
        let mut svm = create_test_svm();
        let payer = create_funded_payer(&mut svm);
        let mut ix = initialize_config_instruction(
            payer.pubkey(),
            config_pda().0,
            Pubkey::new_unique(),
            Pubkey::new_unique(),
            Pubkey::new_unique(),
            true,
        );
        let key = common::program_data_address();
        let mut account = svm.get_account(&key).unwrap();
        let expected = match case {
            0 => {
                ix.accounts[3].pubkey = Pubkey::new_unique();
                InstructionError::InvalidSeeds
            }
            1 => {
                account.owner = Pubkey::default();
                InstructionError::InvalidAccountOwner
            }
            2 => {
                account.data.truncate(44);
                InstructionError::InvalidAccountData
            }
            3 => {
                account.data[..4].copy_from_slice(&2u32.to_le_bytes());
                InstructionError::InvalidAccountData
            }
            4 => {
                account.data[12] = 0;
                InstructionError::Custom(2)
            }
            5 => {
                account.data[12] = 2;
                InstructionError::Custom(2)
            }
            _ => {
                ix.accounts[3].is_writable = true;
                InstructionError::InvalidAccountData
            }
        };
        svm.set_account(key, account).unwrap();
        let result = send_transaction(&mut svm, &payer, &[ix], &[]);
        assert_eq!(
            result.transaction_error,
            Some(TransactionError::InstructionError(0, expected)),
            "case {case}: {:?}",
            result.logs
        );
        assert!(svm.get_account(&config_pda().0).is_none());
    }
}

fn initialize_config_instruction(
    payer: Pubkey,
    config: Pubkey,
    admin: Pubkey,
    keeper: Pubkey,
    demo_authority: Pubkey,
    payer_is_signer: bool,
) -> Instruction {
    let mut data = vec![1];
    data.extend_from_slice(admin.as_ref());
    data.extend_from_slice(keeper.as_ref());
    data.extend_from_slice(demo_authority.as_ref());
    Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new(payer, payer_is_signer),
            AccountMeta::new(config, false),
            AccountMeta::new_readonly(Pubkey::default(), false),
            AccountMeta::new_readonly(common::program_data_address(), false),
        ],
        data,
    }
}

fn read_pubkey(data: &[u8], offset: &mut usize) -> Pubkey {
    let bytes = data[*offset..*offset + 32]
        .try_into()
        .expect("public key is 32 bytes");
    *offset += 32;
    Pubkey::new_from_array(bytes)
}

fn read_u16(data: &[u8], offset: &mut usize) -> u16 {
    let value = u16::from_le_bytes(
        data[*offset..*offset + 2]
            .try_into()
            .expect("u16 is two bytes"),
    );
    *offset += 2;
    value
}

fn read_u64(data: &[u8], offset: &mut usize) -> u64 {
    let value = u64::from_le_bytes(
        data[*offset..*offset + 8]
            .try_into()
            .expect("u64 is eight bytes"),
    );
    *offset += 8;
    value
}

#[test]
fn initialize_config_checks_writable_targets_owner_empty_data_and_system_program() {
    let mut svm = create_test_svm();
    let payer = create_funded_payer(&mut svm);
    let authority = create_funded_payer(&mut svm);
    common::set_upgrade_authority(&mut svm, authority.pubkey());
    let config = config_pda().0;
    let valid = initialize_config_instruction(
        authority.pubkey(),
        config,
        Pubkey::new_unique(),
        Pubkey::new_unique(),
        Pubkey::new_unique(),
        true,
    );
    for index in [0, 1] {
        let mut ix = valid.clone();
        ix.accounts[index].is_writable = false;
        let result = send_transaction(&mut svm, &payer, &[ix], &[&authority]);
        assert_eq!(
            result.transaction_error,
            Some(TransactionError::InstructionError(
                0,
                InstructionError::InvalidAccountData
            )),
            "{:?}",
            result.logs
        );
    }
    for (owner, data, error) in [
        (airbag::ID, vec![3; 165], InstructionError::Custom(1)),
        (
            Pubkey::default(),
            vec![0; 165],
            InstructionError::InvalidAccountData,
        ),
    ] {
        let account = solana_sdk::account::Account {
            lamports: 10_000_000,
            owner,
            data,
            executable: false,
            rent_epoch: 0,
        };
        svm.set_account(config, account.clone()).unwrap();
        let result = send_transaction(&mut svm, &payer, &[valid.clone()], &[&authority]);
        assert_eq!(
            result.transaction_error,
            Some(TransactionError::InstructionError(0, error)),
            "{:?}",
            result.logs
        );
        assert_eq!(svm.get_account(&config), Some(account));
    }
    let mut ix = valid;
    ix.accounts[2].pubkey = airbag::ID;
    let result = send_transaction(&mut svm, &payer, &[ix], &[&authority]);
    assert_eq!(
        result.transaction_error,
        Some(TransactionError::InstructionError(
            0,
            InstructionError::IncorrectProgramId
        )),
        "{:?}",
        result.logs
    );
}
