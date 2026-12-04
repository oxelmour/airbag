#[allow(dead_code)]
mod common;

use common::{create_funded_payer, create_test_svm, send_transaction};
use solana_sdk::{
    instruction::{AccountMeta, Instruction},
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};
use std::str::FromStr;

const CONFIG_DISCRIMINATOR: u8 = 1;
const ASSET_DISCRIMINATOR: u8 = 2;
const CONFIG_LEN: usize = 165;
const ASSET_LEN: usize = 230;
const SYSTEM_PROGRAM: Pubkey = Pubkey::new_from_array([0; 32]);

struct AssetArgs {
    asset_id: u8,
    kind: u8,
    vault: Pubkey,
    pyth_account: Pubkey,
    pyth_owner: Pubkey,
    pyth_feed_id: [u8; 32],
    chainlink_account: Pubkey,
    chainlink_owner: Pubkey,
    tape: Pubkey,
}

#[test]
fn adds_oracle_and_demo_assets_and_reads_back_their_fields() {
    let (mut svm, payer, admin, _keeper, config) = setup_config();
    let pyth_legacy = pubkey("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
    let pyth_core = pubkey("rec2HHDDnjLfj4kE7VyEtFA1HPGQLK33259532cRyHp");
    let chainlink_owner = pubkey("HEvSKofvBgfaexv23kMabbYqxasxU3mQ4ibBMEmJWHny");
    let assets = [
        AssetArgs {
            asset_id: 0,
            kind: 0,
            vault: Pubkey::new_unique(),
            pyth_account: pubkey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE"),
            pyth_owner: pyth_legacy,
            pyth_feed_id: [
                0xef, 0x0d, 0x8b, 0x6f, 0xda, 0x2c, 0xeb, 0xa4, 0x1d, 0xa1, 0x5d, 0x40, 0x95, 0xd1,
                0xda, 0x39, 0x2a, 0x0d, 0x2f, 0x8e, 0xd0, 0xc6, 0xc7, 0xbc, 0x0f, 0x4c, 0xfa, 0xc8,
                0xc2, 0x80, 0xb5, 0x6d,
            ],
            chainlink_account: pubkey("99B2bTijsU6f1GCT73HmdR7HCFFjGMBcPZY6jZ96ynrR"),
            chainlink_owner,
            tape: Pubkey::new_unique(),
        },
        AssetArgs {
            asset_id: 1,
            kind: 0,
            vault: Pubkey::new_unique(),
            pyth_account: pubkey("APgzQGGdv2qCgBkX6aHVkrGePtBVDDg68GiqaM7rmtf5"),
            pyth_owner: pyth_core,
            pyth_feed_id: [2; 32],
            chainlink_account: pubkey("6PxBx93S8x3tno1TsFZwT5VqP8drrRCbCXygEXYNkFJe"),
            chainlink_owner,
            tape: Pubkey::new_unique(),
        },
        AssetArgs {
            asset_id: 2,
            kind: 0,
            vault: Pubkey::new_unique(),
            pyth_account: pubkey("7odryi4WfoMFHtv2eubdMgP1pqQMmdiXSK1N2tqZ2nRH"),
            pyth_owner: pyth_core,
            pyth_feed_id: [3; 32],
            chainlink_account: pubkey("669U43LNHx7LsVj95uYksnhXUfWKDsdzVqev3V4Jpw3P"),
            chainlink_owner,
            tape: Pubkey::new_unique(),
        },
        AssetArgs {
            asset_id: 3,
            kind: 1,
            vault: Pubkey::new_unique(),
            pyth_account: Pubkey::default(),
            pyth_owner: Pubkey::default(),
            pyth_feed_id: [0; 32],
            chainlink_account: Pubkey::default(),
            chainlink_owner: Pubkey::default(),
            tape: Pubkey::new_unique(),
        },
    ];

    for args in &assets {
        let asset = asset_pda(args.asset_id);
        let result = send_transaction(
            &mut svm,
            &payer,
            &[add_asset_instruction(admin.pubkey(), config, asset, args)],
            &[&admin],
        );
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);

        let account = svm.get_account(&asset).expect("Asset PDA exists");
        assert_eq!(account.owner, airbag::ID);
        assert_eq!(account.data.len(), ASSET_LEN);
        assert_eq!(account.data[0], ASSET_DISCRIMINATOR);
        assert_eq!(account.data[1], args.asset_id);
        assert_eq!(account.data[2], args.kind);
        assert_eq!(&account.data[3..35], args.vault.as_ref());
        assert_eq!(&account.data[35..67], args.pyth_account.as_ref());
        assert_eq!(&account.data[67..99], args.pyth_owner.as_ref());
        assert_eq!(&account.data[99..131], &args.pyth_feed_id);
        assert_eq!(&account.data[131..163], args.chainlink_account.as_ref());
        assert_eq!(&account.data[163..195], args.chainlink_owner.as_ref());
        assert_eq!(&account.data[195..227], args.tape.as_ref());
        assert_eq!(read_u16(&account.data, 227), 4_000);
        let (_, expected_bump) =
            Pubkey::find_program_address(&[b"asset", &[args.asset_id]], &airbag::ID);
        assert_eq!(account.data[229], expected_bump);
    }
}

#[test]
fn keeper_volatility_is_clamped_and_non_keepers_are_rejected() {
    let (mut svm, payer, admin, keeper, config) = setup_config();
    let args = demo_asset(3);
    let asset = asset_pda(args.asset_id);
    let add = send_transaction(
        &mut svm,
        &payer,
        &[add_asset_instruction(admin.pubkey(), config, asset, &args)],
        &[&admin],
    );
    assert_eq!(add.transaction_error, None, "{:?}", add.logs);

    for (requested, expected) in [(1_000, 4_000), (50_000, 20_000)] {
        let result = send_transaction(
            &mut svm,
            &payer,
            &[set_volatility_instruction(
                keeper.pubkey(),
                config,
                asset,
                requested,
            )],
            &[&keeper],
        );
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);
        let account = svm.get_account(&asset).expect("Asset PDA exists");
        assert_eq!(read_u16(&account.data, 227), expected);
    }

    let attacker = create_funded_payer(&mut svm);
    let result = send_transaction(
        &mut svm,
        &payer,
        &[set_volatility_instruction(
            attacker.pubkey(),
            config,
            asset,
            10_000,
        )],
        &[&attacker],
    );
    assert_eq!(
        result.error_code,
        Some(4),
        "error={:?}; logs={:?}",
        result.transaction_error,
        result.logs
    );
}

#[test]
fn add_asset_rejects_a_non_admin_signer() {
    let (mut svm, payer, _admin, _keeper, config) = setup_config();
    let attacker = create_funded_payer(&mut svm);
    let args = demo_asset(3);
    let result = send_transaction(
        &mut svm,
        &payer,
        &[add_asset_instruction(
            attacker.pubkey(),
            config,
            asset_pda(args.asset_id),
            &args,
        )],
        &[&attacker],
    );
    assert_eq!(
        result.error_code,
        Some(airbag::errors::AirbagError::UnauthorizedAdmin as u32),
        "error={:?}; logs={:?}",
        result.transaction_error,
        result.logs
    );
}

fn setup_config() -> (litesvm::LiteSVM, Keypair, Keypair, Keypair, Pubkey) {
    let mut svm = create_test_svm();
    let payer = create_funded_payer(&mut svm);
    let admin = Keypair::new();
    let keeper = Keypair::new();
    svm.airdrop(&admin.pubkey(), 500_000_000)
        .expect("fund admin");
    let config = Pubkey::find_program_address(&[b"config"], &airbag::ID).0;
    let mut data = vec![1];
    data.extend_from_slice(admin.pubkey().as_ref());
    data.extend_from_slice(keeper.pubkey().as_ref());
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
    let account = svm.get_account(&config).expect("Config exists");
    assert_eq!(account.data.len(), CONFIG_LEN);
    assert_eq!(account.data[0], CONFIG_DISCRIMINATOR);
    (svm, payer, admin, keeper, config)
}

fn add_asset_instruction(
    admin: Pubkey,
    config: Pubkey,
    asset: Pubkey,
    args: &AssetArgs,
) -> Instruction {
    let mut data = vec![6, args.asset_id, args.kind];
    data.extend_from_slice(args.vault.as_ref());
    data.extend_from_slice(args.pyth_account.as_ref());
    data.extend_from_slice(args.pyth_owner.as_ref());
    data.extend_from_slice(&args.pyth_feed_id);
    data.extend_from_slice(args.chainlink_account.as_ref());
    data.extend_from_slice(args.chainlink_owner.as_ref());
    data.extend_from_slice(args.tape.as_ref());
    Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new(admin, true),
            AccountMeta::new_readonly(config, false),
            AccountMeta::new(asset, false),
            AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
        ],
        data,
    }
}

fn set_volatility_instruction(
    keeper: Pubkey,
    config: Pubkey,
    asset: Pubkey,
    vol_bps: u16,
) -> Instruction {
    let mut data = vec![7];
    data.extend_from_slice(&vol_bps.to_le_bytes());
    Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new_readonly(keeper, true),
            AccountMeta::new_readonly(config, false),
            AccountMeta::new(asset, false),
        ],
        data,
    }
}

fn demo_asset(asset_id: u8) -> AssetArgs {
    AssetArgs {
        asset_id,
        kind: 1,
        vault: Pubkey::new_unique(),
        pyth_account: Pubkey::default(),
        pyth_owner: Pubkey::default(),
        pyth_feed_id: [0; 32],
        chainlink_account: Pubkey::default(),
        chainlink_owner: Pubkey::default(),
        tape: Pubkey::new_unique(),
    }
}

fn asset_pda(asset_id: u8) -> Pubkey {
    Pubkey::find_program_address(&[b"asset", &[asset_id]], &airbag::ID).0
}

#[test]
fn asset_creation_survives_prefunding() {
    for lamports in [1, 10_000_000] {
        let (mut svm, payer, admin, _, config) = setup_config();
        let args = demo_asset(3);
        let asset = asset_pda(3);
        svm.set_account(
            asset,
            solana_sdk::account::Account {
                lamports,
                data: vec![],
                owner: SYSTEM_PROGRAM,
                executable: false,
                rent_epoch: 0,
            },
        )
        .unwrap();
        let result = send_transaction(
            &mut svm,
            &payer,
            &[add_asset_instruction(admin.pubkey(), config, asset, &args)],
            &[&admin],
        );
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);
        let account = svm.get_account(&asset).unwrap();
        assert_eq!(account.owner, airbag::ID);
        assert_eq!(account.data.len(), ASSET_LEN);
        assert!(
            account.lamports >= lamports.max(svm.minimum_balance_for_rent_exemption(ASSET_LEN))
        );
    }
}

#[test]
fn asset_ids_have_fixed_oracle_and_demo_kinds() {
    for (id, kind) in [
        (0, 1),
        (1, 1),
        (2, 1),
        (3, 0),
        (4, 0),
        (4, 1),
        (255, 0),
        (255, 1),
    ] {
        let (mut svm, payer, admin, _, config) = setup_config();
        let mut args = demo_asset(id);
        args.kind = kind;
        if kind == 0 {
            args.pyth_account = Pubkey::new_unique();
            args.pyth_owner = Pubkey::new_unique();
            args.pyth_feed_id = [1; 32];
            args.chainlink_account = Pubkey::new_unique();
            args.chainlink_owner = Pubkey::new_unique();
        }
        let result = send_transaction(
            &mut svm,
            &payer,
            &[add_asset_instruction(
                admin.pubkey(),
                config,
                asset_pda(id),
                &args,
            )],
            &[&admin],
        );
        assert_eq!(
            result.transaction_error,
            Some(solana_sdk::transaction::TransactionError::InstructionError(
                0,
                solana_sdk::instruction::InstructionError::InvalidInstructionData
            )),
            "id={id} kind={kind}: {:?}",
            result.logs
        );
        assert!(svm.get_account(&asset_pda(id)).is_none());
    }
}

fn read_u16(data: &[u8], offset: usize) -> u16 {
    u16::from_le_bytes(
        data[offset..offset + 2]
            .try_into()
            .expect("u16 is two bytes"),
    )
}

fn pubkey(address: &str) -> Pubkey {
    Pubkey::from_str(address).expect("documented devnet address is valid")
}
