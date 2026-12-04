#[allow(dead_code)]
mod common;

use common::{create_ausdc_mint, create_funded_payer, create_test_svm, send_transaction};
use litesvm::LiteSVM;
use solana_sdk::{
    instruction::{AccountMeta, Instruction, InstructionError},
    pubkey::Pubkey,
    signature::{Keypair, Signer},
    transaction::TransactionError,
};
use std::str::FromStr;

const SYSTEM_PROGRAM: Pubkey = Pubkey::new_from_array([0; 32]);

#[test]
fn initializes_separate_main_and_demo_vaults_with_pda_owned_ausdc_accounts() {
    let (mut svm, payer, admin, config, mint) = setup();
    for vault_id in [0, 1] {
        let (vault, bump) = vault_pda(vault_id);
        let token = vault_token_pda(vault_id);
        let result = send_transaction(
            &mut svm,
            &payer,
            &[initialize_vault_instruction(
                admin.pubkey(),
                config,
                mint.pubkey(),
                vault_id,
            )],
            &[&admin],
        );
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);

        let account = svm.get_account(&vault).expect("Vault PDA exists");
        assert_eq!(account.owner, airbag::ID);
        assert_eq!(account.data.len(), 155);
        assert_eq!(&account.data[..2], &[3, vault_id]);
        assert_eq!(&account.data[2..34], mint.pubkey().as_ref());
        assert_eq!(&account.data[34..66], token.as_ref());
        assert_eq!(
            &account.data[66..154],
            &[0; 88],
            "shares and locks start at zero"
        );
        assert_eq!(account.data[154], bump);
        assert!(account.lamports >= svm.minimum_balance_for_rent_exemption(155));

        let custody = svm
            .get_account(&token)
            .expect("custody token account exists");
        assert_eq!(custody.owner, token_program());
        assert_eq!(custody.data.len(), 165);
        assert_eq!(&custody.data[..32], mint.pubkey().as_ref());
        assert_eq!(&custody.data[32..64], vault.as_ref());
        assert_eq!(&custody.data[64..72], &0u64.to_le_bytes());
        assert_eq!(custody.data[108], 1, "SPL account is initialized");
        assert_eq!(&custody.data[72..76], &[0; 4], "no delegate");
        assert_eq!(&custody.data[129..133], &[0; 4], "no close authority");
        assert!(custody.lamports >= svm.minimum_balance_for_rent_exemption(165));
    }
    assert_ne!(vault_pda(0).0, vault_pda(1).0);
    assert_ne!(vault_token_pda(0), vault_token_pda(1));
}

#[test]
fn rejects_non_admin_and_duplicate_initialization_without_changing_the_vault() {
    let (mut svm, payer, admin, config, mint) = setup();
    let attacker = create_funded_payer(&mut svm);
    let bad = initialize_vault_instruction(attacker.pubkey(), config, mint.pubkey(), 0);
    let result = send_transaction(&mut svm, &payer, &[bad], &[&attacker]);
    assert_error(&result, InstructionError::Custom(2));
    assert!(svm.get_account(&vault_pda(0).0).is_none());
    assert!(svm.get_account(&vault_token_pda(0)).is_none());

    let instruction = initialize_vault_instruction(admin.pubkey(), config, mint.pubkey(), 0);
    let first = send_transaction(&mut svm, &payer, &[instruction.clone()], &[&admin]);
    assert_eq!(first.transaction_error, None, "{:?}", first.logs);
    let vault_before = svm.get_account(&vault_pda(0).0).unwrap();
    let token_before = svm.get_account(&vault_token_pda(0)).unwrap();
    let admin_before = svm.get_account(&admin.pubkey()).unwrap();
    svm.expire_blockhash();
    let second = send_transaction(&mut svm, &payer, &[instruction], &[&admin]);
    assert_error(&second, InstructionError::Custom(5));
    assert_eq!(svm.get_account(&vault_pda(0).0).unwrap(), vault_before);
    assert_eq!(svm.get_account(&vault_token_pda(0)).unwrap(), token_before);
    assert_eq!(svm.get_account(&admin.pubkey()).unwrap(), admin_before);
}

#[test]
fn requires_admin_signature_and_writable_accounts() {
    assert_invalid(
        |_, ix| ix.accounts[0].is_signer = false,
        InstructionError::MissingRequiredSignature,
    );
    for index in [0, 2, 4] {
        assert_invalid(
            |_, ix| ix.accounts[index].is_writable = false,
            InstructionError::InvalidAccountData,
        );
    }
}

#[test]
fn rejects_nine_decimal_mints() {
    assert_invalid(
        |svm, ix| {
            let key = ix.accounts[3].pubkey;
            let mut account = svm.get_account(&key).unwrap();
            account.data[44] = 9;
            svm.set_account(key, account).unwrap();
        },
        InstructionError::InvalidAccountData,
    );
}

#[test]
fn rejects_writable_config_and_mint() {
    for index in [1, 3] {
        assert_invalid(
            |_, ix| ix.accounts[index].is_writable = true,
            InstructionError::InvalidAccountData,
        );
    }
}

#[test]
fn validates_config_owner_discriminator_length_and_pda() {
    assert_invalid(
        |svm, ix| {
            let mut account = svm.get_account(&ix.accounts[1].pubkey).unwrap();
            account.owner = SYSTEM_PROGRAM;
            svm.set_account(ix.accounts[1].pubkey, account).unwrap();
        },
        InstructionError::InvalidAccountOwner,
    );
    for malformed_length in [false, true] {
        assert_invalid(
            |svm, ix| {
                let address = ix.accounts[1].pubkey;
                let mut account = svm.get_account(&address).unwrap();
                if malformed_length {
                    account.data.pop();
                } else {
                    account.data[0] = 2;
                }
                svm.set_account(address, account).unwrap();
            },
            InstructionError::InvalidAccountData,
        );
    }
    assert_invalid(
        |svm, ix| {
            let account = svm.get_account(&ix.accounts[1].pubkey).unwrap();
            ix.accounts[1].pubkey = Pubkey::new_unique();
            svm.set_account(ix.accounts[1].pubkey, account).unwrap();
        },
        InstructionError::InvalidSeeds,
    );
}

#[test]
fn validates_vault_and_custody_pdas_owners_and_empty_data() {
    for index in [2, 4] {
        assert_invalid(
            |_, ix| ix.accounts[index].pubkey = Pubkey::new_unique(),
            InstructionError::InvalidSeeds,
        );
        assert_invalid(
            |svm, ix| {
                let account = solana_sdk::account::Account {
                    lamports: 10_000_000,
                    data: vec![],
                    owner: token_program(),
                    executable: false,
                    rent_epoch: 0,
                };
                svm.set_account(ix.accounts[index].pubkey, account).unwrap();
            },
            if index == 2 {
                InstructionError::Custom(5)
            } else {
                InstructionError::InvalidAccountOwner
            },
        );
        assert_invalid(
            |svm, ix| {
                let account = solana_sdk::account::Account {
                    lamports: 10_000_000,
                    data: vec![0],
                    owner: SYSTEM_PROGRAM,
                    executable: false,
                    rent_epoch: 0,
                };
                svm.set_account(ix.accounts[index].pubkey, account).unwrap();
            },
            InstructionError::InvalidAccountData,
        );
    }
    // Using the main vault's custody address for demo must not cross their balances.
    assert_invalid(
        |_, ix| ix.accounts[4].pubkey = vault_token_pda(1),
        InstructionError::InvalidSeeds,
    );
}

#[test]
fn validates_cpi_programs_and_mint_relationship_owner_and_initialization() {
    for index in [5, 6] {
        assert_invalid(
            |_, ix| ix.accounts[index].pubkey = airbag::ID,
            InstructionError::IncorrectProgramId,
        );
    }
    assert_invalid(
        |_, ix| ix.data[2..34].copy_from_slice(Pubkey::new_unique().as_ref()),
        InstructionError::InvalidInstructionData,
    );
    assert_invalid(
        |svm, ix| {
            let mut account = svm.get_account(&ix.accounts[3].pubkey).unwrap();
            account.owner = SYSTEM_PROGRAM;
            svm.set_account(ix.accounts[3].pubkey, account).unwrap();
        },
        InstructionError::InvalidAccountOwner,
    );
    for malformed_length in [false, true] {
        assert_invalid(
            |svm, ix| {
                let address = ix.accounts[3].pubkey;
                let mut account = svm.get_account(&address).unwrap();
                if malformed_length {
                    account.data.pop();
                } else {
                    account.data[45] = 0;
                }
                svm.set_account(address, account).unwrap();
            },
            InstructionError::InvalidAccountData,
        );
    }
}

#[test]
#[allow(deprecated)] // Pinocchio 0.10 returns the legacy NotEnoughAccountKeys error.
fn rejects_malformed_instruction_data_accounts_and_unsupported_vault_ids() {
    for length in [1, 33, 35] {
        assert_invalid(
            |_, ix| ix.data.resize(length, 0),
            InstructionError::InvalidInstructionData,
        );
    }
    for vault_id in [2, 255] {
        assert_invalid(
            |_, ix| ix.data[1] = vault_id,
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
fn initializes_vault_and_custody_even_when_their_pdas_are_prefunded() {
    let (mut svm, payer, admin, config, mint) = setup();
    let system_rent = svm.minimum_balance_for_rent_exemption(0);
    for (vault_id, vault_lamports, token_lamports) in
        [(0, system_rent, 10_000_000), (1, 10_000_000, system_rent)]
    {
        let vault = vault_pda(vault_id).0;
        let token = vault_token_pda(vault_id);
        svm.airdrop(&vault, vault_lamports).unwrap();
        svm.airdrop(&token, token_lamports).unwrap();
        let admin_before = svm.get_account(&admin.pubkey()).unwrap().lamports;
        let instruction =
            initialize_vault_instruction(admin.pubkey(), config, mint.pubkey(), vault_id);
        let result = send_transaction(&mut svm, &payer, &[instruction], &[&admin]);
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);
        let expected_vault_lamports =
            vault_lamports.max(svm.minimum_balance_for_rent_exemption(155));
        let expected_token_lamports =
            token_lamports.max(svm.minimum_balance_for_rent_exemption(165));
        let state = svm.get_account(&vault).unwrap();
        let custody = svm.get_account(&token).unwrap();
        assert_eq!(state.owner, airbag::ID);
        assert_eq!(state.lamports, expected_vault_lamports);
        assert_eq!(custody.owner, token_program());
        assert_eq!(custody.lamports, expected_token_lamports);
        assert_eq!(&custody.data[32..64], vault.as_ref());
        assert_eq!(
            svm.get_account(&admin.pubkey()).unwrap().lamports,
            admin_before
                - (expected_vault_lamports - vault_lamports)
                - (expected_token_lamports - token_lamports)
        );
    }
}

#[test]
fn accepts_any_six_decimal_standard_spl_mint_and_tracks_custody_value() {
    let (mut svm, payer, admin, config, mint) = setup();
    let instruction = initialize_vault_instruction(admin.pubkey(), config, mint.pubkey(), 0);
    let result = send_transaction(&mut svm, &payer, &[instruction], &[&admin]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    let state_before = svm.get_account(&vault_pda(0).0).unwrap();
    let mut data = vec![7]; // SPL MintTo, with the T03 harness mint authority.
    data.extend_from_slice(&123_000_000u64.to_le_bytes());
    let mint_to = Instruction {
        program_id: token_program(),
        accounts: vec![
            AccountMeta::new(mint.pubkey(), false),
            AccountMeta::new(vault_token_pda(0), false),
            AccountMeta::new_readonly(payer.pubkey(), true),
        ],
        data,
    };
    let result = send_transaction(&mut svm, &payer, &[mint_to], &[]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    let custody = svm.get_account(&vault_token_pda(0)).unwrap();
    assert_eq!(&custody.data[64..72], &123_000_000u64.to_le_bytes());
    assert_eq!(svm.get_account(&vault_pda(0).0).unwrap(), state_before);
}

#[test]
fn rolls_back_vault_creation_if_custody_creation_fails() {
    assert_invalid(
        |svm, ix| {
            let address = ix.accounts[0].pubkey;
            let mut admin = svm.get_account(&address).unwrap();
            // Enough for the state account, but not for custody's second CreateAccount CPI.
            admin.lamports = svm.minimum_balance_for_rent_exemption(155)
                + svm.minimum_balance_for_rent_exemption(0);
            svm.set_account(address, admin).unwrap();
        },
        InstructionError::Custom(1), // System program InsufficientFunds.
    );
}

#[test]
fn vault_codec_preserves_u128_shares_and_every_asset_side_lock() {
    use airbag::state::vault::Vault;
    let mut bytes = vec![0; 155];
    bytes[..2].copy_from_slice(&[3, 1]);
    bytes[2..34].fill(7);
    bytes[34..66].fill(9);
    bytes[66..82].copy_from_slice(&0x0102_0304_0506_0708_090a_0b0c_0d0e_0f10u128.to_le_bytes());
    bytes[82..90].copy_from_slice(&36u64.to_le_bytes());
    for (slot, value) in bytes[90..154].chunks_exact_mut(8).zip(1u64..=8) {
        slot.copy_from_slice(&value.to_le_bytes());
    }
    bytes[154] = 254;
    let vault = Vault::read_from(&bytes).unwrap();
    assert_eq!(Vault::LEN, 155);
    assert_eq!(vault.discriminator, 3);
    assert_eq!(vault.vault_id, 1);
    assert_eq!(vault.mint.as_array(), &[7; 32]);
    assert_eq!(vault.token_account.as_array(), &[9; 32]);
    assert_eq!(
        vault.total_shares,
        0x0102_0304_0506_0708_090a_0b0c_0d0e_0f10u128
    );
    assert_eq!(vault.locked, 36);
    assert_eq!(vault.locked_by_asset_side, [[1, 2], [3, 4], [5, 6], [7, 8]]);
    assert_eq!(vault.bump, 254);
    let mut encoded = vec![0; 155];
    vault.write_to(&mut encoded).unwrap();
    assert_eq!(encoded, bytes);
    for length in [0, 154, 156] {
        assert!(Vault::read_from(&vec![0; length]).is_err());
        assert!(vault.write_to(&mut vec![0; length]).is_err());
    }
    bytes[0] = 2;
    assert!(Vault::read_from(&bytes).is_err());
    bytes[0] = 3;
    bytes[1] = 2;
    assert!(Vault::read_from(&bytes).is_err());
}

fn assert_invalid(mutate: impl FnOnce(&mut LiteSVM, &mut Instruction), expected: InstructionError) {
    let (mut svm, payer, admin, config, mint) = setup();
    let mut instruction = initialize_vault_instruction(admin.pubkey(), config, mint.pubkey(), 0);
    mutate(&mut svm, &mut instruction);
    let vault_before = svm.get_account(&vault_pda(0).0);
    let token_before = svm.get_account(&vault_token_pda(0));
    let admin_before = svm.get_account(&admin.pubkey());
    let signers = if instruction.accounts[0].is_signer {
        vec![&admin]
    } else {
        vec![]
    };
    let result = send_transaction(&mut svm, &payer, &[instruction], &signers);
    assert_error(&result, expected);
    assert_eq!(svm.get_account(&vault_pda(0).0), vault_before);
    assert_eq!(svm.get_account(&vault_token_pda(0)), token_before);
    assert_eq!(svm.get_account(&admin.pubkey()), admin_before);
}

fn assert_error(result: &common::TransactionOutcome, expected: InstructionError) {
    assert_eq!(
        result.transaction_error,
        Some(TransactionError::InstructionError(0, expected)),
        "{:?}",
        result.logs
    );
}

fn setup() -> (LiteSVM, Keypair, Keypair, Pubkey, Keypair) {
    let mut svm = create_test_svm();
    let payer = create_funded_payer(&mut svm);
    let admin = create_funded_payer(&mut svm);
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
            AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
            AccountMeta::new_readonly(common::program_data_address(), false),
        ],
        data,
    };
    let result = send_transaction(&mut svm, &payer, &[instruction], &[]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    let mint = create_ausdc_mint(&mut svm, &payer);
    (svm, payer, admin, config, mint)
}

fn initialize_vault_instruction(
    admin: Pubkey,
    config: Pubkey,
    mint: Pubkey,
    vault_id: u8,
) -> Instruction {
    let mut data = vec![8, vault_id];
    data.extend_from_slice(mint.as_ref());
    Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new(admin, true),
            AccountMeta::new_readonly(config, false),
            AccountMeta::new(vault_pda(vault_id).0, false),
            AccountMeta::new_readonly(mint, false),
            AccountMeta::new(vault_token_pda(vault_id), false),
            AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
            AccountMeta::new_readonly(token_program(), false),
        ],
        data,
    }
}

fn vault_pda(vault_id: u8) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"vault", &[vault_id]], &airbag::ID)
}

fn vault_token_pda(vault_id: u8) -> Pubkey {
    Pubkey::find_program_address(&[b"vault_token", &[vault_id]], &airbag::ID).0
}

fn token_program() -> Pubkey {
    Pubkey::from_str("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA").unwrap()
}
