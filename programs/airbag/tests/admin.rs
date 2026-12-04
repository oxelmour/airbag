#[allow(dead_code)]
mod common;

use common::{create_funded_payer, create_test_svm, send_transaction};
use solana_sdk::{
    instruction::{AccountMeta, Instruction},
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};

#[test]
fn admin_can_set_bounded_parameters_pause_and_rotate_keeper() {
    let (mut svm, payer, admin, config) = setup_config();

    let result = send_transaction(
        &mut svm,
        &payer,
        &[set_params_instruction(admin.pubkey(), config, 3_000, 2_000)],
        &[&admin],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    let account = svm.get_account(&config).expect("Config exists");
    assert_eq!(read_u16(&account.data, 98), 3_000);
    assert_eq!(read_u16(&account.data, 100), 2_000);

    let result = send_transaction(
        &mut svm,
        &payer,
        &[empty_admin_instruction(3, admin.pubkey(), config)],
        &[&admin],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert_eq!(svm.get_account(&config).unwrap().data[97], 1);

    let result = send_transaction(
        &mut svm,
        &payer,
        &[empty_admin_instruction(4, admin.pubkey(), config)],
        &[&admin],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert_eq!(svm.get_account(&config).unwrap().data[97], 0);

    let keeper = Pubkey::new_unique();
    let result = send_transaction(
        &mut svm,
        &payer,
        &[set_keeper_instruction(admin.pubkey(), config, keeper)],
        &[&admin],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert_eq!(
        &svm.get_account(&config).unwrap().data[33..65],
        keeper.as_ref()
    );
}

#[test]
fn set_params_rejects_each_value_outside_its_bounds() {
    let (mut svm, payer, admin, config) = setup_config();
    for (margin, cap) in [(999, 2_500), (5_001, 2_500), (2_500, 999), (2_500, 5_001)] {
        let result = send_transaction(
            &mut svm,
            &payer,
            &[set_params_instruction(admin.pubkey(), config, margin, cap)],
            &[&admin],
        );
        assert_eq!(
            result.error_code,
            Some(airbag::errors::AirbagError::ParamOutOfBounds as u32),
            "margin={margin}, cap={cap}; error={:?}; logs={:?}",
            result.transaction_error,
            result.logs
        );
    }
}

#[test]
fn every_admin_instruction_rejects_a_non_admin_signer() {
    let (mut svm, payer, _admin, config) = setup_config();
    let attacker = create_funded_payer(&mut svm);
    let instructions = [
        set_params_instruction(attacker.pubkey(), config, 3_000, 2_000),
        empty_admin_instruction(3, attacker.pubkey(), config),
        empty_admin_instruction(4, attacker.pubkey(), config),
        set_keeper_instruction(attacker.pubkey(), config, Pubkey::new_unique()),
    ];

    for instruction in instructions {
        let result = send_transaction(&mut svm, &payer, &[instruction], &[&attacker]);
        assert_eq!(
            result.error_code,
            Some(airbag::errors::AirbagError::UnauthorizedAdmin as u32),
            "error={:?}; logs={:?}",
            result.transaction_error,
            result.logs
        );
    }
}

fn setup_config() -> (litesvm::LiteSVM, Keypair, Keypair, Pubkey) {
    let mut svm = create_test_svm();
    let payer = create_funded_payer(&mut svm);
    let admin = Keypair::new();
    let config = Pubkey::find_program_address(&[b"config"], &airbag::ID).0;
    let mut data = vec![1];
    data.extend_from_slice(admin.pubkey().as_ref());
    data.extend_from_slice(Pubkey::new_unique().as_ref());
    data.extend_from_slice(Pubkey::new_unique().as_ref());
    let instruction = Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new(payer.pubkey(), true),
            AccountMeta::new(config, false),
            AccountMeta::new_readonly(Pubkey::default(), false),
            AccountMeta::new_readonly(common::program_data_address(), false),
        ],
        data,
    };
    let result = send_transaction(&mut svm, &payer, &[instruction], &[]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    (svm, payer, admin, config)
}

fn set_params_instruction(
    admin: Pubkey,
    config: Pubkey,
    premium_margin_bps: u16,
    exposure_cap_bps: u16,
) -> Instruction {
    let mut data = vec![2];
    data.extend_from_slice(&premium_margin_bps.to_le_bytes());
    data.extend_from_slice(&exposure_cap_bps.to_le_bytes());
    admin_instruction(admin, config, data)
}

fn empty_admin_instruction(discriminator: u8, admin: Pubkey, config: Pubkey) -> Instruction {
    admin_instruction(admin, config, vec![discriminator])
}

fn set_keeper_instruction(admin: Pubkey, config: Pubkey, keeper: Pubkey) -> Instruction {
    let mut data = vec![5];
    data.extend_from_slice(keeper.as_ref());
    admin_instruction(admin, config, data)
}

fn admin_instruction(admin: Pubkey, config: Pubkey, data: Vec<u8>) -> Instruction {
    Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new_readonly(admin, true),
            AccountMeta::new(config, false),
        ],
        data,
    }
}

fn read_u16(data: &[u8], offset: usize) -> u16 {
    u16::from_le_bytes(data[offset..offset + 2].try_into().unwrap())
}
