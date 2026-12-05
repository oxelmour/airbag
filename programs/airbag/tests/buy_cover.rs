#[allow(dead_code)]
mod common;

#[path = "buy_cover/expire.rs"]
mod expiry;

#[path = "buy_cover/demo.rs"]
mod demo;

#[path = "buy_cover/sweep.rs"]
mod sweep;

#[path = "buy_cover/invariant.rs"]
mod invariant;

use common::{
    create_ausdc_mint, create_funded_payer, create_test_svm, create_token_account, event_authority,
    load_fixture_account, mint_to, read_token_balance, send_transaction, set_clock_timestamp,
};
use litesvm::LiteSVM;
use solana_sdk::{
    instruction::{AccountMeta, Instruction},
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};
use std::str::FromStr;

const SYSTEM_PROGRAM: Pubkey = Pubkey::new_from_array([0; 32]);
const TOKEN_PROGRAM: &str = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const SOL_CHAINLINK_TS: i64 = 1_796_259_366;
const TEST_TS: i64 = SOL_CHAINLINK_TS + 100;
const VAULT_SEED: &[u8] = b"vault";

struct Fixture {
    svm: LiteSVM,
    payer: Keypair,
    admin: Keypair,
    buyer: Keypair,
    keeper: Keypair,
    config: Pubkey,
    asset: Pubkey,
    vault: Pubkey,
    custody: Pubkey,
    mint: Keypair,
    buyer_token: Keypair,
    pyth: Pubkey,
    chainlink: Pubkey,
    tape: Pubkey,
}

impl Fixture {
    fn new() -> Self {
        let mut svm = create_test_svm();
        let payer = create_funded_payer(&mut svm);
        let admin = create_funded_payer(&mut svm);
        let buyer = create_funded_payer(&mut svm);
        let keeper = create_funded_payer(&mut svm);
        let config = Pubkey::find_program_address(&[b"config"], &airbag::ID).0;
        let mut config_data = vec![1];
        config_data.extend_from_slice(admin.pubkey().as_ref());
        config_data.extend_from_slice(keeper.pubkey().as_ref());
        config_data.extend_from_slice(keeper.pubkey().as_ref());
        let init_config = Instruction {
            program_id: airbag::ID,
            accounts: vec![
                AccountMeta::new(payer.pubkey(), true),
                AccountMeta::new(config, false),
                AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
                AccountMeta::new_readonly(common::program_data_address(), false),
            ],
            data: config_data,
        };
        let result = send_transaction(&mut svm, &payer, &[init_config], &[]);
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);

        let mint = create_ausdc_mint(&mut svm, &payer);
        let (vault, _) = Pubkey::find_program_address(&[VAULT_SEED, &[0]], &airbag::ID);
        let custody = Pubkey::find_program_address(&[b"vault_token", &[0]], &airbag::ID).0;
        let token_program = token_program();
        let mut init_vault_data = vec![8, 0];
        init_vault_data.extend_from_slice(mint.pubkey().as_ref());
        let init_vault = Instruction {
            program_id: airbag::ID,
            accounts: vec![
                AccountMeta::new(admin.pubkey(), true),
                AccountMeta::new_readonly(config, false),
                AccountMeta::new(vault, false),
                AccountMeta::new_readonly(mint.pubkey(), false),
                AccountMeta::new(custody, false),
                AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
                AccountMeta::new_readonly(token_program, false),
            ],
            data: init_vault_data,
        };
        let result = send_transaction(&mut svm, &payer, &[init_vault], &[&admin]);
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);

        let buyer_token = create_token_account(&mut svm, &payer, &mint, buyer.pubkey());
        mint_to(&mut svm, &payer, &mint, &buyer_token, 2_000_000_000);
        mint_tokens(&mut svm, &payer, &mint, custody, 1_000_000_000);

        let pyth = load_fixture_account(&mut svm, "tests/fixtures/pyth-sol.json");
        let chainlink = load_fixture_account(&mut svm, "tests/fixtures/chainlink-sol.json");
        let mut pyth_account = svm.get_account(&pyth).unwrap();
        pyth_account.data[73..81].copy_from_slice(&1_500_000_000_i64.to_le_bytes());
        pyth_account.data[89..93].copy_from_slice(&(-7_i32).to_le_bytes());
        pyth_account.data[93..101].copy_from_slice(&TEST_TS.to_le_bytes());
        svm.set_account(pyth, pyth_account).unwrap();
        let mut chainlink_account = svm.get_account(&chainlink).unwrap();
        chainlink_account.data[208..216].copy_from_slice(&TEST_TS.to_le_bytes());
        chainlink_account.data[216..232].copy_from_slice(&15_000_000_000_i128.to_le_bytes());
        svm.set_account(chainlink, chainlink_account).unwrap();
        set_clock_timestamp(&mut svm, TEST_TS + 20);

        let pyth_owner = svm.get_account(&pyth).unwrap().owner;
        let chainlink_owner = svm.get_account(&chainlink).unwrap().owner;
        let asset = Pubkey::find_program_address(&[b"asset", &[0]], &airbag::ID).0;
        let tape = Pubkey::find_program_address(&[b"tape", &[0]], &airbag::ID).0;
        let mut add_asset_data = vec![6, 0, 0];
        add_asset_data.extend_from_slice(vault.as_ref());
        add_asset_data.extend_from_slice(pyth.as_ref());
        add_asset_data.extend_from_slice(pyth_owner.as_ref());
        add_asset_data.extend_from_slice(&feed_id(
            "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
        ));
        add_asset_data.extend_from_slice(chainlink.as_ref());
        add_asset_data.extend_from_slice(chainlink_owner.as_ref());
        add_asset_data.extend_from_slice(tape.as_ref());
        let add_asset = Instruction {
            program_id: airbag::ID,
            accounts: vec![
                AccountMeta::new(admin.pubkey(), true),
                AccountMeta::new_readonly(config, false),
                AccountMeta::new(asset, false),
                AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
            ],
            data: add_asset_data,
        };
        let result = send_transaction(&mut svm, &payer, &[add_asset], &[&admin]);
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);
        let mut set_volatility_data = vec![7];
        set_volatility_data.extend_from_slice(&10_000_u16.to_le_bytes());
        let set_volatility = Instruction {
            program_id: airbag::ID,
            accounts: vec![
                AccountMeta::new_readonly(keeper.pubkey(), true),
                AccountMeta::new_readonly(config, false),
                AccountMeta::new(asset, false),
            ],
            data: set_volatility_data,
        };
        let result = send_transaction(&mut svm, &payer, &[set_volatility], &[&keeper]);
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);

        Self {
            svm,
            payer,
            admin,
            buyer,
            keeper,
            config,
            asset,
            vault,
            custody,
            mint,
            buyer_token,
            pyth,
            chainlink,
            tape,
        }
    }

    fn buy_instruction(
        &self,
        nonce: u64,
        side: u8,
        limit: u64,
        window_secs: u64,
        payout: u64,
        max_premium: u64,
    ) -> Instruction {
        let nonce_bytes = nonce.to_le_bytes();
        let cover = Pubkey::find_program_address(
            &[b"cover", self.buyer.pubkey().as_ref(), &nonce_bytes],
            &airbag::ID,
        )
        .0;
        let mut data = vec![15];
        data.extend_from_slice(&nonce.to_le_bytes());
        data.push(side);
        data.extend_from_slice(&limit.to_le_bytes());
        data.extend_from_slice(&window_secs.to_le_bytes());
        data.extend_from_slice(&payout.to_le_bytes());
        data.extend_from_slice(&max_premium.to_le_bytes());
        Instruction {
            program_id: airbag::ID,
            accounts: vec![
                AccountMeta::new(self.buyer.pubkey(), true),
                AccountMeta::new_readonly(self.config, false),
                AccountMeta::new_readonly(self.asset, false),
                AccountMeta::new(self.vault, false),
                AccountMeta::new(cover, false),
                AccountMeta::new(self.buyer_token.pubkey(), false),
                AccountMeta::new(self.custody, false),
                AccountMeta::new_readonly(self.pyth, false),
                AccountMeta::new_readonly(self.chainlink, false),
                AccountMeta::new_readonly(self.tape, false),
                AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
                AccountMeta::new_readonly(token_program(), false),
                AccountMeta::new_readonly(event_authority(), false),
                AccountMeta::new_readonly(airbag::ID, false),
            ],
            data,
        }
    }

    fn cover_address(&self, nonce: u64) -> Pubkey {
        Pubkey::find_program_address(
            &[b"cover", self.buyer.pubkey().as_ref(), &nonce.to_le_bytes()],
            &airbag::ID,
        )
        .0
    }
}

#[test]
fn sol_long_cover_charges_golden_premium_locks_payout_sets_times_and_emits_event() {
    let mut fixture = Fixture::new();
    let before_source = read_token_balance(&fixture.svm, &fixture.buyer_token);
    let before_custody = token_amount(&fixture.svm, fixture.custody);
    let nonce = 42;
    let payout = 100_000_000;
    // This matches the shared SOL long 4h, 5% vector: premium = 2,047,174.
    let premium = 2_047_174;
    let instruction = fixture.buy_instruction(nonce, 0, 14_250_000_000, 14_400, payout, premium);
    let result = send_transaction(
        &mut fixture.svm,
        &fixture.payer,
        &[instruction],
        &[&fixture.buyer],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert_eq!(
        read_token_balance(&fixture.svm, &fixture.buyer_token),
        before_source - premium
    );
    assert_eq!(
        token_amount(&fixture.svm, fixture.custody),
        before_custody + premium
    );

    let cover_address = fixture.cover_address(nonce);
    let cover = fixture
        .svm
        .get_account(&cover_address)
        .expect("Cover exists");
    assert_eq!(cover.owner, airbag::ID);
    assert_eq!(cover.data.len(), 110);
    assert_eq!(cover.data[0], 6);
    assert_eq!(&cover.data[1..33], fixture.buyer.pubkey().as_ref());
    assert_eq!(cover.data[33], 0);
    assert_eq!(&cover.data[34..66], fixture.vault.as_ref());
    assert_eq!(cover.data[66], 0);
    assert_eq!(read_u64(&cover.data, 67), 14_250_000_000);
    assert_eq!(read_u64(&cover.data, 75), payout);
    assert_eq!(read_u64(&cover.data, 83), premium);
    assert_eq!(
        i64::from_le_bytes(cover.data[91..99].try_into().unwrap()),
        TEST_TS + 140
    );
    assert_eq!(
        i64::from_le_bytes(cover.data[99..107].try_into().unwrap()),
        TEST_TS + 14_540
    );
    assert_eq!(cover.data[107], 0);
    let vault = fixture.svm.get_account(&fixture.vault).unwrap();
    assert_eq!(read_u64(&vault.data, 82), payout);
    assert_eq!(read_u64(&vault.data, 90), payout);
    assert_eq!(read_u64(&vault.data, 98), 0);
    assert!(result
        .inner_instruction_data
        .iter()
        .any(|data| data.get(8) == Some(&3)));
    assert!(result
        .logs
        .iter()
        .any(|log| log.starts_with("Program data: ")));
}

#[test]
fn real_asset_rejects_a_window_below_fifteen_minutes_at_buy_level() {
    let mut fixture = Fixture::new();
    let instruction = fixture.buy_instruction(43, 0, 14_250_000_000, 300, 100_000_000, u64::MAX);
    let result = send_transaction(
        &mut fixture.svm,
        &fixture.payer,
        &[instruction],
        &[&fixture.buyer],
    );
    assert_eq!(
        result.error_code,
        Some(airbag::errors::AirbagError::WindowOutOfRange as u32),
        "error={:?}; logs={:?}",
        result.transaction_error,
        result.logs
    );
    assert!(fixture
        .svm
        .get_account(&fixture.cover_address(43))
        .is_none());
}

#[test]
fn demo_cover_accepts_five_minute_window_and_triggers_only_demo_vault() {
    let mut fixture = Fixture::new();
    let (demo_asset, demo_vault, demo_custody, tape) = demo::initialize_demo(&mut fixture);

    let mut set_price_data = vec![18];
    set_price_data.extend_from_slice(&15_000_000_000_u64.to_le_bytes());
    let set_price = Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new_readonly(fixture.keeper.pubkey(), true),
            AccountMeta::new_readonly(fixture.config, false),
            AccountMeta::new_readonly(demo_asset, false),
            AccountMeta::new(tape, false),
            AccountMeta::new_readonly(event_authority(), false),
            AccountMeta::new_readonly(airbag::ID, false),
        ],
        data: set_price_data,
    };
    let result = send_transaction(
        &mut fixture.svm,
        &fixture.payer,
        &[set_price],
        &[&fixture.keeper],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);

    let nonce = 55_u64;
    let cover = Pubkey::find_program_address(
        &[
            b"cover",
            fixture.buyer.pubkey().as_ref(),
            &nonce.to_le_bytes(),
        ],
        &airbag::ID,
    )
    .0;
    let mut buy_data = vec![15];
    buy_data.extend_from_slice(&nonce.to_le_bytes());
    buy_data.push(0);
    buy_data.extend_from_slice(&14_250_000_000_u64.to_le_bytes());
    buy_data.extend_from_slice(&300_u64.to_le_bytes());
    buy_data.extend_from_slice(&100_000_000_u64.to_le_bytes());
    buy_data.extend_from_slice(&u64::MAX.to_le_bytes());
    let instruction = Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new(fixture.buyer.pubkey(), true),
            AccountMeta::new_readonly(fixture.config, false),
            AccountMeta::new_readonly(demo_asset, false),
            AccountMeta::new(demo_vault, false),
            AccountMeta::new(cover, false),
            AccountMeta::new(fixture.buyer_token.pubkey(), false),
            AccountMeta::new(demo_custody, false),
            AccountMeta::new_readonly(Pubkey::default(), false),
            AccountMeta::new_readonly(Pubkey::default(), false),
            AccountMeta::new_readonly(tape, false),
            AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
            AccountMeta::new_readonly(token_program(), false),
            AccountMeta::new_readonly(event_authority(), false),
            AccountMeta::new_readonly(airbag::ID, false),
        ],
        data: buy_data,
    };
    let result = send_transaction(
        &mut fixture.svm,
        &fixture.payer,
        &[instruction],
        &[&fixture.buyer],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    let cover_account = fixture.svm.get_account(&cover).unwrap();
    assert_eq!(read_u64(&cover_account.data, 75), 100_000_000);
    assert_eq!(
        i64::from_le_bytes(cover_account.data[99..107].try_into().unwrap())
            - i64::from_le_bytes(cover_account.data[91..99].try_into().unwrap()),
        300
    );
    let main_vault_before = fixture.svm.get_account(&fixture.vault).unwrap();
    let main_custody_before = fixture.svm.get_account(&fixture.custody).unwrap();
    let before_tokens = read_token_balance(&fixture.svm, &fixture.buyer_token);
    set_clock_timestamp(&mut fixture.svm, TEST_TS + 142);
    let mut wick_data = vec![19];
    wick_data.extend_from_slice(&nonce.to_le_bytes());
    let wick = Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new_readonly(fixture.payer.pubkey(), true),
            AccountMeta::new(cover, false),
            AccountMeta::new_readonly(demo_asset, false),
            AccountMeta::new(tape, false),
            AccountMeta::new_readonly(event_authority(), false),
            AccountMeta::new_readonly(airbag::ID, false),
        ],
        data: wick_data,
    };
    let demo_before = fixture.svm.get_account(&demo_custody).unwrap();
    let result = send_transaction(&mut fixture.svm, &fixture.payer, &[wick], &[]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert_eq!(fixture.svm.get_account(&demo_custody).unwrap(), demo_before);
    assert_eq!(
        read_token_balance(&fixture.svm, &fixture.buyer_token),
        before_tokens
    );
    let tape_account = fixture.svm.get_account(&tape).unwrap();
    assert_eq!(read_u64(&tape_account.data, 34), 14_221_500_000);
    assert_eq!(
        &tape_account.data[42..46],
        &u32::try_from(TEST_TS + 142).unwrap().to_le_bytes()
    );
    assert_eq!(tape_account.data[46], 2);
    let mut instruction = trigger_instruction(&fixture, nonce);
    instruction.accounts[2].pubkey = demo_vault;
    instruction.accounts[5].pubkey = demo_custody;
    instruction.accounts[6].pubkey = tape;
    let result = send_transaction(&mut fixture.svm, &fixture.payer, &[instruction], &[]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert_eq!(
        read_token_balance(&fixture.svm, &fixture.buyer_token),
        before_tokens + 100_000_000
    );
    assert!(fixture.svm.get_account(&cover).is_none());
    assert_eq!(
        fixture.svm.get_account(&fixture.vault).unwrap(),
        main_vault_before
    );
    assert_eq!(
        fixture.svm.get_account(&fixture.custody).unwrap(),
        main_custody_before
    );
    assert!(result
        .inner_instruction_data
        .iter()
        .any(|data| data.len() == 98 && data[8] == 4 && data[97] == 2));
}

#[test]
fn paused_config_rejects_cover_purchase_with_paused_error() {
    let mut fixture = Fixture::new();
    let mut config = fixture.svm.get_account(&fixture.config).unwrap();
    config.data[97] = 1;
    fixture.svm.set_account(fixture.config, config).unwrap();

    assert_buy_error(
        &mut fixture,
        60,
        0,
        14_250_000_000,
        14_400,
        100_000_000,
        airbag::errors::AirbagError::Paused,
    );
}

#[test]
fn chainlink_purchase_accepts_bounded_future_skew_and_preserves_staleness_limit() {
    for (offset, accepted) in [
        (20_i64, true),
        (30, true),
        (31, false),
        (-120, true),
        (-121, false),
    ] {
        let mut fixture = Fixture::new();
        let now = TEST_TS + 20;
        let mut pyth = fixture.svm.get_account(&fixture.pyth).unwrap();
        pyth.data[93..101].copy_from_slice(&(now - 121).to_le_bytes());
        fixture.svm.set_account(fixture.pyth, pyth).unwrap();
        let mut chainlink = fixture.svm.get_account(&fixture.chainlink).unwrap();
        chainlink.data[208..212]
            .copy_from_slice(&u32::try_from(now + offset).unwrap().to_le_bytes());
        fixture
            .svm
            .set_account(fixture.chainlink, chainlink)
            .unwrap();
        let instruction =
            fixture.buy_instruction(61, 0, 14_250_000_000, 14_400, 100_000_000, u64::MAX);
        let vault_before = fixture.svm.get_account(&fixture.vault);
        let tokens_before = fixture.svm.get_account(&fixture.buyer_token.pubkey());
        let result = send_transaction(
            &mut fixture.svm,
            &fixture.payer,
            &[instruction],
            &[&fixture.buyer],
        );
        if accepted {
            assert!(
                result.transaction_error.is_none(),
                "offset={offset}; logs={:?}",
                result.logs
            );
            assert!(fixture
                .svm
                .get_account(&fixture.cover_address(61))
                .is_some());
        } else {
            assert_eq!(
                result.error_code,
                Some(airbag::errors::AirbagError::StalePrice as u32)
            );
            assert_eq!(fixture.svm.get_account(&fixture.vault), vault_before);
            assert_eq!(
                fixture.svm.get_account(&fixture.buyer_token.pubkey()),
                tokens_before
            );
            assert!(fixture
                .svm
                .get_account(&fixture.cover_address(61))
                .is_none());
        }
    }
}

#[test]
fn stale_oracle_prices_reject_cover_purchase_with_stale_price_error() {
    let mut fixture = Fixture::new();
    let stale_ts = TEST_TS - 200;
    for address in [fixture.pyth, fixture.chainlink] {
        let mut oracle = fixture.svm.get_account(&address).unwrap();
        let timestamp_offset = if address == fixture.pyth { 93 } else { 208 };
        oracle.data[timestamp_offset..timestamp_offset + 8]
            .copy_from_slice(&stale_ts.to_le_bytes());
        fixture.svm.set_account(address, oracle).unwrap();
    }

    assert_buy_error(
        &mut fixture,
        61,
        0,
        14_250_000_000,
        14_400,
        100_000_000,
        airbag::errors::AirbagError::StalePrice,
    );
}

#[test]
fn limit_closer_than_configured_distance_is_rejected() {
    let mut fixture = Fixture::new();
    assert_buy_error(
        &mut fixture,
        62,
        0,
        14_900_000_000,
        14_400,
        100_000_000,
        airbag::errors::AirbagError::LimitTooClose,
    );
}

#[test]
fn limit_on_wrong_side_of_spot_is_rejected() {
    let mut fixture = Fixture::new();
    assert_buy_error(
        &mut fixture,
        63,
        0,
        15_100_000_000,
        14_400,
        100_000_000,
        airbag::errors::AirbagError::LimitWrongSide,
    );
}

#[test]
fn oracle_window_below_configured_range_is_rejected() {
    let mut fixture = Fixture::new();
    assert_buy_error(
        &mut fixture,
        64,
        0,
        14_250_000_000,
        899,
        100_000_000,
        airbag::errors::AirbagError::WindowOutOfRange,
    );
}

#[test]
fn payout_above_configured_maximum_is_rejected() {
    let mut fixture = Fixture::new();
    assert_buy_error(
        &mut fixture,
        65,
        0,
        14_250_000_000,
        14_400,
        1_000_000_001,
        airbag::errors::AirbagError::PayoutTooLarge,
    );
}

#[test]
fn zero_payout_is_rejected() {
    let mut fixture = Fixture::new();
    assert_buy_error(
        &mut fixture,
        66,
        0,
        14_250_000_000,
        14_400,
        0,
        airbag::errors::AirbagError::PayoutZero,
    );
}

#[test]
fn payout_over_per_asset_side_exposure_cap_is_rejected() {
    let mut fixture = Fixture::new();
    assert_buy_error(
        &mut fixture,
        67,
        0,
        14_250_000_000,
        14_400,
        250_000_001,
        airbag::errors::AirbagError::ExposureCapExceeded,
    );
}

#[test]
fn purchase_that_would_make_vault_insolvent_is_rejected() {
    let mut fixture = Fixture::new();
    let mut vault = fixture.svm.get_account(&fixture.vault).unwrap();
    vault.data[82..90].copy_from_slice(&950_000_001_u64.to_le_bytes());
    fixture.svm.set_account(fixture.vault, vault).unwrap();

    assert_buy_error(
        &mut fixture,
        68,
        0,
        14_250_000_000,
        14_400,
        100_000_000,
        airbag::errors::AirbagError::VaultInsolvent,
    );
}

#[test]
fn asset_configured_for_another_vault_is_rejected() {
    let mut fixture = Fixture::new();
    let mut asset = fixture.svm.get_account(&fixture.asset).unwrap();
    asset.data[3..35].copy_from_slice(Pubkey::new_unique().as_ref());
    fixture.svm.set_account(fixture.asset, asset).unwrap();

    assert_buy_error(
        &mut fixture,
        69,
        0,
        14_250_000_000,
        14_400,
        100_000_000,
        airbag::errors::AirbagError::AssetVaultMismatch,
    );
}

#[test]
fn purchase_at_exposure_cap_succeeds_and_one_base_unit_over_fails() {
    let mut at_cap = Fixture::new();
    let exact_cap = at_cap.buy_instruction(70, 0, 14_250_000_000, 14_400, 250_000_000, u64::MAX);
    let result = send_transaction(
        &mut at_cap.svm,
        &at_cap.payer,
        &[exact_cap],
        &[&at_cap.buyer],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);

    let mut over_cap = Fixture::new();
    assert_buy_error(
        &mut over_cap,
        71,
        0,
        14_250_000_000,
        14_400,
        250_000_001,
        airbag::errors::AirbagError::ExposureCapExceeded,
    );
}

fn assert_buy_error(
    fixture: &mut Fixture,
    nonce: u64,
    side: u8,
    limit: u64,
    window_secs: u64,
    payout: u64,
    expected: airbag::errors::AirbagError,
) {
    let instruction = fixture.buy_instruction(nonce, side, limit, window_secs, payout, u64::MAX);
    let result = send_transaction(
        &mut fixture.svm,
        &fixture.payer,
        &[instruction],
        &[&fixture.buyer],
    );
    let expected_code = expected.clone() as u32;
    assert_eq!(
        result.error_code,
        Some(expected_code),
        "expected {expected:?}; error={:?}; logs={:?}",
        result.transaction_error,
        result.logs
    );
}

fn token_program() -> Pubkey {
    Pubkey::from_str(TOKEN_PROGRAM).unwrap()
}

fn mint_tokens(
    svm: &mut LiteSVM,
    payer: &Keypair,
    mint: &Keypair,
    destination: Pubkey,
    amount: u64,
) {
    let mut data = vec![7];
    data.extend_from_slice(&amount.to_le_bytes());
    let instruction = Instruction {
        program_id: token_program(),
        accounts: vec![
            AccountMeta::new(mint.pubkey(), false),
            AccountMeta::new(destination, false),
            AccountMeta::new_readonly(payer.pubkey(), true),
        ],
        data,
    };
    let result = send_transaction(svm, payer, &[instruction], &[]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
}

fn token_amount(svm: &LiteSVM, address: Pubkey) -> u64 {
    let account = svm.get_account(&address).unwrap();
    u64::from_le_bytes(account.data[64..72].try_into().unwrap())
}

fn read_u64(data: &[u8], offset: usize) -> u64 {
    u64::from_le_bytes(data[offset..offset + 8].try_into().unwrap())
}

fn feed_id(hex: &str) -> [u8; 32] {
    let mut output = [0; 32];
    for (index, byte) in output.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&hex[index * 2..index * 2 + 2], 16).unwrap();
    }
    output
}

// Trigger exercises purchased covers through the same transaction seam.
fn trigger_instruction(fixture: &Fixture, nonce: u64) -> Instruction {
    let mut data = vec![16];
    data.extend_from_slice(&nonce.to_le_bytes());
    Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new_readonly(fixture.payer.pubkey(), true),
            AccountMeta::new(fixture.cover_address(nonce), false),
            AccountMeta::new(fixture.vault, false),
            AccountMeta::new(fixture.buyer.pubkey(), false),
            AccountMeta::new(fixture.buyer_token.pubkey(), false),
            AccountMeta::new(fixture.custody, false),
            AccountMeta::new_readonly(fixture.tape, false),
            AccountMeta::new_readonly(token_program(), false),
            AccountMeta::new_readonly(event_authority(), false),
            AccountMeta::new_readonly(airbag::ID, false),
        ],
        data,
    }
}

fn install_trigger_tape(fixture: &mut Fixture, entries: &[(u64, i64, u8)]) {
    use airbag::state::price_tape::{PriceTape, PriceTapeEntry, PRICE_TAPE_DISCRIMINATOR};
    let mut data = vec![0; PriceTape::LEN];
    let mut tape = PriceTape {
        discriminator: PRICE_TAPE_DISCRIMINATOR,
        asset_id: 0,
        head: 0,
        count: 0,
        last_ts_pyth: 0,
        last_ts_chainlink: 0,
        last_ts_demo: 0,
    };
    tape.write_header(&mut data).unwrap();
    for &(price, ts, source) in entries {
        tape.append(
            &mut data,
            PriceTapeEntry {
                price,
                ts: u32::try_from(ts).unwrap(),
                source,
            },
        )
        .unwrap();
    }
    fixture
        .svm
        .set_account(
            fixture.tape,
            solana_sdk::account::Account {
                lamports: fixture.svm.minimum_balance_for_rent_exemption(data.len()),
                data,
                owner: airbag::ID,
                executable: false,
                rent_epoch: 0,
            },
        )
        .unwrap();
}

fn buy_trigger_cover(fixture: &mut Fixture, side: u8) {
    let limit = if side == 0 {
        14_250_000_000
    } else {
        15_750_000_000
    };
    let buy = fixture.buy_instruction(42, side, limit, 14_400, 100_000_000, u64::MAX);
    let result = send_transaction(&mut fixture.svm, &fixture.payer, &[buy], &[&fixture.buyer]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
}

#[test]
fn future_observed_touch_waits_for_onchain_clock_before_paying() {
    use solana_sdk::instruction::InstructionError;
    for (side, source) in [(0, 0), (0, 1), (1, 0), (1, 1)] {
        let mut f = Fixture::new();
        buy_trigger_cover(&mut f, side);
        sweep::initialize_full_tape(&mut f);
        let touch_ts = TEST_TS + 150;
        let price = if side == 0 {
            14_000_000_000i64
        } else {
            16_000_000_000i64
        };
        if source == 0 {
            let mut account = f.svm.get_account(&f.pyth).unwrap();
            account.data[73..81].copy_from_slice(&price.to_le_bytes());
            account.data[81..89].copy_from_slice(&0u64.to_le_bytes());
            account.data[89..93].copy_from_slice(&(-8i32).to_le_bytes());
            account.data[93..101].copy_from_slice(&touch_ts.to_le_bytes());
            f.svm.set_account(f.pyth, account).unwrap();
        } else {
            let mut account = f.svm.get_account(&f.chainlink).unwrap();
            account.data[138] = 8;
            account.data[208..212].copy_from_slice(&u32::try_from(touch_ts).unwrap().to_le_bytes());
            account.data[216..232].copy_from_slice(&i128::from(price).to_le_bytes());
            f.svm.set_account(f.chainlink, account).unwrap();
        }
        set_clock_timestamp(&mut f.svm, touch_ts - 1);
        let observe = sweep::observe_instruction(&f);
        sweep::succeeds(&mut f, observe);
        let trigger = trigger_instruction(&f, 42);
        assert_trigger_failure(&mut f, trigger.clone(), InstructionError::Custom(32));
        set_clock_timestamp(&mut f.svm, touch_ts);
        let before = read_token_balance(&f.svm, &f.buyer_token);
        let result = send_transaction(&mut f.svm, &f.payer, &[trigger], &[]);
        assert_eq!(result.transaction_error, None, "{:?}", result.logs);
        assert_eq!(
            read_token_balance(&f.svm, &f.buyer_token),
            before + 100_000_000
        );
        assert!(f.svm.get_account(&f.cover_address(42)).is_none());
    }
}

#[test]
fn anyone_triggers_a_touch_pays_owner_closes_cover_and_returns_rent() {
    let mut fixture = Fixture::new();
    buy_trigger_cover(&mut fixture, 0);
    let cover = fixture.cover_address(42);
    let rent = fixture.svm.get_account(&cover).unwrap().lamports;
    let owner_lamports = fixture
        .svm
        .get_account(&fixture.buyer.pubkey())
        .unwrap()
        .lamports;
    let before_owner = read_token_balance(&fixture.svm, &fixture.buyer_token);
    let before_custody = token_amount(&fixture.svm, fixture.custody);
    install_trigger_tape(&mut fixture, &[(14_000_000_000, TEST_TS + 141, 0)]);
    set_clock_timestamp(&mut fixture.svm, TEST_TS + 142);
    let instruction = trigger_instruction(&fixture, 42);
    let result = send_transaction(&mut fixture.svm, &fixture.payer, &[instruction], &[]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert_eq!(
        read_token_balance(&fixture.svm, &fixture.buyer_token),
        before_owner + 100_000_000
    );
    assert_eq!(
        token_amount(&fixture.svm, fixture.custody),
        before_custody - 100_000_000
    );
    assert!(fixture.svm.get_account(&cover).is_none());
    assert_eq!(
        fixture
            .svm
            .get_account(&fixture.buyer.pubkey())
            .unwrap()
            .lamports,
        owner_lamports + rent
    );
    let vault_account = fixture.svm.get_account(&fixture.vault).unwrap();
    let vault = airbag::state::vault::Vault::read_from(&vault_account.data).unwrap();
    assert_eq!(vault.locked, 0);
    assert_eq!(vault.locked_by_asset_side, [[0; 2]; 4]);
    let mut expected = vec![228, 69, 165, 46, 81, 203, 154, 29, 4];
    expected.extend_from_slice(cover.as_ref());
    expected.extend_from_slice(fixture.buyer.pubkey().as_ref());
    expected.extend_from_slice(&100_000_000_u64.to_le_bytes());
    expected.extend_from_slice(&14_000_000_000_u64.to_le_bytes());
    expected.extend_from_slice(&(TEST_TS + 141).to_le_bytes());
    expected.push(0);
    assert!(result.inner_instruction_data.contains(&expected));
    use base64::{engine::general_purpose::STANDARD, Engine};
    assert!(result.logs.contains(&format!(
        "Program data: {}",
        STANDARD.encode(&expected[8..])
    )));
}

fn trigger_snapshot(fixture: &Fixture) -> Vec<Option<solana_sdk::account::Account>> {
    [
        fixture.cover_address(42),
        fixture.vault,
        fixture.buyer.pubkey(),
        fixture.buyer_token.pubkey(),
        fixture.custody,
        fixture.tape,
    ]
    .iter()
    .map(|address| fixture.svm.get_account(address))
    .collect()
}

fn assert_trigger_failure(
    fixture: &mut Fixture,
    instruction: Instruction,
    expected: solana_sdk::instruction::InstructionError,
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
        "failed trigger must leave cover, owner, vault and tape unchanged"
    );
}

#[test]
fn trigger_rejects_touches_outside_window_non_touching_prices_and_empty_tapes() {
    use solana_sdk::instruction::InstructionError;
    for side in [0, 1] {
        let limit = if side == 0 {
            14_250_000_000
        } else {
            15_750_000_000
        };
        for entries in [
            vec![],
            vec![(limit, TEST_TS + 139, 0)],
            vec![(limit, TEST_TS + 14_541, 1)],
            vec![(15_000_000_000, TEST_TS + 141, 0)],
            vec![
                (limit, TEST_TS + 139, 0),
                (limit, TEST_TS + 14_541, 1),
                (15_000_000_000, TEST_TS + 141, 0),
            ],
        ] {
            let mut fixture = Fixture::new();
            buy_trigger_cover(&mut fixture, side);
            install_trigger_tape(&mut fixture, &entries);
            set_clock_timestamp(&mut fixture.svm, TEST_TS + 14_542);
            let instruction = trigger_instruction(&fixture, 42);
            assert_trigger_failure(&mut fixture, instruction, InstructionError::Custom(32));
        }
    }
}

#[test]
fn chainlink_only_touch_triggers_even_when_pyth_never_touched() {
    let mut fixture = Fixture::new();
    buy_trigger_cover(&mut fixture, 0);
    install_trigger_tape(&mut fixture, &[]);
    // Record both real fixture-backed feeds through observe: Pyth stays above
    // the long limit while only Chainlink crosses it.
    for (address, offset) in [(fixture.pyth, 93), (fixture.chainlink, 208)] {
        let mut account = fixture.svm.get_account(&address).unwrap();
        account.data[offset..offset + 8].copy_from_slice(&(TEST_TS + 142).to_le_bytes());
        if address == fixture.chainlink {
            account.data[216..232].copy_from_slice(&14_000_000_000_i128.to_le_bytes());
        }
        fixture.svm.set_account(address, account).unwrap();
    }
    set_clock_timestamp(&mut fixture.svm, TEST_TS + 144);
    let observe = Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new_readonly(fixture.keeper.pubkey(), true),
            AccountMeta::new_readonly(fixture.config, false),
            AccountMeta::new_readonly(fixture.asset, false),
            AccountMeta::new(fixture.tape, false),
            AccountMeta::new_readonly(fixture.pyth, false),
            AccountMeta::new_readonly(fixture.chainlink, false),
        ],
        data: vec![12],
    };
    let result = send_transaction(
        &mut fixture.svm,
        &fixture.payer,
        &[observe],
        &[&fixture.keeper],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    let before = read_token_balance(&fixture.svm, &fixture.buyer_token);
    let instruction = trigger_instruction(&fixture, 42);
    let result = send_transaction(&mut fixture.svm, &fixture.payer, &[instruction], &[]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    assert_eq!(
        read_token_balance(&fixture.svm, &fixture.buyer_token),
        before + 100_000_000
    );
    let event = result
        .inner_instruction_data
        .iter()
        .find(|data| data.len() == 98 && data[8] == 4)
        .unwrap();
    assert_eq!(event[97], 1);
    assert_eq!(read_u64(event, 81), 14_000_000_000);
    assert_eq!(read_u64(event, 89), u64::try_from(TEST_TS + 142).unwrap());
}

#[test]
fn trigger_includes_both_time_boundaries_and_exact_limit_for_both_sides() {
    for side in [0, 1] {
        for ts in [TEST_TS + 140, TEST_TS + 14_540] {
            let mut fixture = Fixture::new();
            buy_trigger_cover(&mut fixture, side);
            let limit = if side == 0 {
                14_250_000_000
            } else {
                15_750_000_000
            };
            install_trigger_tape(&mut fixture, &[(limit, ts, 0)]);
            // Historical touches remain payable even after the cover window ended.
            set_clock_timestamp(&mut fixture.svm, TEST_TS + 14_541);
            let instruction = trigger_instruction(&fixture, 42);
            let result = send_transaction(&mut fixture.svm, &fixture.payer, &[instruction], &[]);
            assert_eq!(result.transaction_error, None, "{:?}", result.logs);
            assert!(fixture
                .svm
                .get_account(&fixture.cover_address(42))
                .is_none());
        }
    }
}

#[test]
fn trigger_before_start_is_not_active_even_with_a_recorded_touch() {
    let mut fixture = Fixture::new();
    buy_trigger_cover(&mut fixture, 0);
    install_trigger_tape(&mut fixture, &[(14_000_000_000, TEST_TS + 21, 0)]);
    let instruction = trigger_instruction(&fixture, 42);
    assert_trigger_failure(
        &mut fixture,
        instruction,
        solana_sdk::instruction::InstructionError::Custom(33),
    );
}

#[test]
fn trigger_rejects_a_payout_destination_not_owned_by_cover_owner() {
    let mut fixture = Fixture::new();
    buy_trigger_cover(&mut fixture, 0);
    install_trigger_tape(&mut fixture, &[(14_000_000_000, TEST_TS + 141, 0)]);
    set_clock_timestamp(&mut fixture.svm, TEST_TS + 142);
    let attacker_token = create_token_account(
        &mut fixture.svm,
        &fixture.payer,
        &fixture.mint,
        fixture.payer.pubkey(),
    );
    let mut instruction = trigger_instruction(&fixture, 42);
    instruction.accounts[4].pubkey = attacker_token.pubkey();
    assert_trigger_failure(
        &mut fixture,
        instruction,
        solana_sdk::instruction::InstructionError::InvalidAccountData,
    );
    assert_eq!(read_token_balance(&fixture.svm, &attacker_token), 0);
}

#[test]
fn trigger_works_while_purchases_are_paused_and_replay_cannot_pay_again() {
    let mut fixture = Fixture::new();
    buy_trigger_cover(&mut fixture, 0);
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
    install_trigger_tape(&mut fixture, &[(14_000_000_000, TEST_TS + 141, 0)]);
    set_clock_timestamp(&mut fixture.svm, TEST_TS + 142);
    let instruction = trigger_instruction(&fixture, 42);
    let result = send_transaction(
        &mut fixture.svm,
        &fixture.payer,
        &[instruction.clone()],
        &[],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    let before = trigger_snapshot(&fixture);
    let replay = send_transaction(&mut fixture.svm, &fixture.payer, &[instruction], &[]);
    assert!(replay.transaction_error.is_some());
    assert_eq!(trigger_snapshot(&fixture), before);
}

#[test]
fn trigger_scans_the_wrapped_tape_and_ignores_overwritten_touches() {
    for retained in [false, true] {
        let mut fixture = Fixture::new();
        buy_trigger_cover(&mut fixture, 0);
        let mut entries = vec![(14_000_000_000, TEST_TS + 140, 0)];
        entries.extend((1..=2048).map(|i| (15_000_000_000, TEST_TS + 140 + i, 0)));
        if retained {
            entries[2047].0 = 14_000_000_000;
        }
        install_trigger_tape(&mut fixture, &entries);
        set_clock_timestamp(&mut fixture.svm, TEST_TS + 3_000);
        let instruction = trigger_instruction(&fixture, 42);
        let before = trigger_snapshot(&fixture);
        let result = send_transaction(&mut fixture.svm, &fixture.payer, &[instruction], &[]);
        if retained {
            assert_eq!(result.transaction_error, None, "{:?}", result.logs);
        } else {
            assert_eq!(result.error_code, Some(32), "{:?}", result.logs);
            assert_eq!(trigger_snapshot(&fixture), before);
        }
        assert!(result.compute_units_consumed < 200_000);
    }
}

#[test]
fn trigger_preserves_other_covers_locks_exposure_and_lp_shares() {
    let mut fixture = Fixture::new();
    buy_trigger_cover(&mut fixture, 0);
    let second = fixture.buy_instruction(43, 1, 15_750_000_000, 14_400, 50_000_000, u64::MAX);
    let result = send_transaction(
        &mut fixture.svm,
        &fixture.payer,
        &[second],
        &[&fixture.buyer],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    let second_cover = fixture.svm.get_account(&fixture.cover_address(43)).unwrap();
    let mut vault = fixture.svm.get_account(&fixture.vault).unwrap();
    // Model existing LP shares independently of cover purchases.
    vault.data[66..82].copy_from_slice(&987_654_321_u128.to_le_bytes());
    fixture.svm.set_account(fixture.vault, vault).unwrap();
    install_trigger_tape(&mut fixture, &[(14_000_000_000, TEST_TS + 141, 0)]);
    set_clock_timestamp(&mut fixture.svm, TEST_TS + 142);
    let instruction = trigger_instruction(&fixture, 42);
    let result = send_transaction(&mut fixture.svm, &fixture.payer, &[instruction], &[]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    let account = fixture.svm.get_account(&fixture.vault).unwrap();
    let vault = airbag::state::vault::Vault::read_from(&account.data).unwrap();
    assert_eq!(vault.total_shares, 987_654_321);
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

#[test]
fn trigger_validates_signer_writable_accounts_programs_and_nonce() {
    use solana_sdk::instruction::InstructionError;
    let mut fixture = Fixture::new();
    buy_trigger_cover(&mut fixture, 0);
    install_trigger_tape(&mut fixture, &[(14_000_000_000, TEST_TS + 141, 0)]);
    set_clock_timestamp(&mut fixture.svm, TEST_TS + 142);
    let valid = trigger_instruction(&fixture, 42);
    let mut missing_signature = valid.clone();
    missing_signature.accounts[0] = AccountMeta::new_readonly(fixture.admin.pubkey(), false);
    assert_trigger_failure(
        &mut fixture,
        missing_signature,
        InstructionError::MissingRequiredSignature,
    );
    for index in 1..=5 {
        let mut instruction = valid.clone();
        instruction.accounts[index].is_writable = false;
        assert_trigger_failure(
            &mut fixture,
            instruction,
            InstructionError::InvalidAccountData,
        );
    }
    // Solana always demotes executable accounts to read-only.
    for index in [6, 8] {
        let mut instruction = valid.clone();
        instruction.accounts[index].is_writable = true;
        assert_trigger_failure(
            &mut fixture,
            instruction,
            InstructionError::InvalidAccountData,
        );
    }
    for (index, expected) in [
        (7, InstructionError::IncorrectProgramId),
        (8, InstructionError::Custom(0)),
        (9, InstructionError::IncorrectProgramId),
    ] {
        let mut instruction = valid.clone();
        instruction.accounts[index].pubkey = fixture.admin.pubkey();
        assert_trigger_failure(&mut fixture, instruction, expected);
    }
    let mut wrong_nonce = valid.clone();
    wrong_nonce.data[1..].copy_from_slice(&43_u64.to_le_bytes());
    assert_trigger_failure(&mut fixture, wrong_nonce, InstructionError::InvalidSeeds);
    for data in [vec![16], vec![16; 8], vec![16; 10]] {
        let mut instruction = valid.clone();
        instruction.data = data;
        assert_trigger_failure(
            &mut fixture,
            instruction,
            InstructionError::InvalidInstructionData,
        );
    }
    let mut missing_account = valid;
    missing_account.accounts.pop();
    // Pinocchio 0.10 returns this legacy runtime error for too few metas.
    #[allow(deprecated)]
    let not_enough_accounts = InstructionError::NotEnoughAccountKeys;
    assert_trigger_failure(&mut fixture, missing_account, not_enough_accounts);
}

#[test]
fn trigger_validates_program_owners_discriminators_lengths_and_pdas() {
    use solana_sdk::instruction::InstructionError;
    let mut fixture = Fixture::new();
    buy_trigger_cover(&mut fixture, 0);
    install_trigger_tape(&mut fixture, &[(14_000_000_000, TEST_TS + 141, 0)]);
    set_clock_timestamp(&mut fixture.svm, TEST_TS + 142);
    let valid = trigger_instruction(&fixture, 42);
    for index in [1, 2, 6] {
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
            assert_trigger_failure(&mut fixture, valid.clone(), expected);
        }
        fixture.svm.set_account(address, original.clone()).unwrap();
        let spoofed_address = Pubkey::new_unique();
        fixture.svm.set_account(spoofed_address, original).unwrap();
        let mut spoof = valid.clone();
        spoof.accounts[index].pubkey = spoofed_address;
        let expected = if index == 2 {
            InstructionError::InvalidAccountData
        } else {
            InstructionError::InvalidSeeds
        };
        assert_trigger_failure(&mut fixture, spoof, expected);
    }
    for index in [1, 2] {
        let address = valid.accounts[index].pubkey;
        let original = fixture.svm.get_account(&address).unwrap();
        let mut changed = original.clone();
        let last = changed.data.last_mut().unwrap();
        *last = last.wrapping_sub(1);
        fixture.svm.set_account(address, changed).unwrap();
        assert_trigger_failure(&mut fixture, valid.clone(), InstructionError::InvalidSeeds);
        fixture.svm.set_account(address, original).unwrap();
    }
}

#[test]
fn trigger_validates_cover_state_owner_asset_vault_and_token_relationships() {
    use solana_sdk::instruction::InstructionError;
    let mut fixture = Fixture::new();
    buy_trigger_cover(&mut fixture, 0);
    install_trigger_tape(&mut fixture, &[(14_000_000_000, TEST_TS + 141, 0)]);
    set_clock_timestamp(&mut fixture.svm, TEST_TS + 142);
    let valid = trigger_instruction(&fixture, 42);
    let mut wrong_owner = valid.clone();
    wrong_owner.accounts[3].pubkey = fixture.admin.pubkey();
    assert_trigger_failure(
        &mut fixture,
        wrong_owner,
        InstructionError::InvalidAccountData,
    );
    for (offset, value, expected) in [
        (107, 1, InstructionError::Custom(33)),
        (107, 2, InstructionError::Custom(33)),
        (33, 4, InstructionError::InvalidAccountData),
        (33, 3, InstructionError::InvalidAccountData),
    ] {
        let cover = fixture.cover_address(42);
        let original = fixture.svm.get_account(&cover).unwrap();
        let mut changed = original.clone();
        changed.data[offset] = value;
        fixture.svm.set_account(cover, changed).unwrap();
        assert_trigger_failure(&mut fixture, valid.clone(), expected);
        fixture.svm.set_account(cover, original).unwrap();
    }
    let cover_address = fixture.cover_address(42);
    let original_cover = fixture.svm.get_account(&cover_address).unwrap();
    let mut changed_cover = original_cover.clone();
    changed_cover.data[34..66].copy_from_slice(Pubkey::new_unique().as_ref());
    fixture
        .svm
        .set_account(cover_address, changed_cover)
        .unwrap();
    assert_trigger_failure(
        &mut fixture,
        valid.clone(),
        InstructionError::InvalidAccountData,
    );
    fixture
        .svm
        .set_account(cover_address, original_cover)
        .unwrap();
    let original_tape = fixture.svm.get_account(&fixture.tape).unwrap();
    let mut changed_tape = original_tape.clone();
    changed_tape.data[1] = 1;
    fixture.svm.set_account(fixture.tape, changed_tape).unwrap();
    assert_trigger_failure(
        &mut fixture,
        valid.clone(),
        InstructionError::InvalidAccountData,
    );
    fixture
        .svm
        .set_account(fixture.tape, original_tape)
        .unwrap();
    let mut wrong_custody = valid.clone();
    wrong_custody.accounts[5].pubkey = fixture.buyer_token.pubkey();
    assert_trigger_failure(
        &mut fixture,
        wrong_custody,
        InstructionError::InvalidAccountData,
    );
    let mut self_transfer = valid.clone();
    self_transfer.accounts[4].pubkey = fixture.custody;
    assert_trigger_failure(
        &mut fixture,
        self_transfer,
        InstructionError::InvalidArgument,
    );
    for index in [4, 5] {
        let address = valid.accounts[index].pubkey;
        let original = fixture.svm.get_account(&address).unwrap();
        for field in [0, 1, 2, 3] {
            let mut changed = original.clone();
            let expected = match field {
                0 => {
                    changed.owner = SYSTEM_PROGRAM;
                    InstructionError::InvalidAccountOwner
                }
                1 => {
                    changed.data[..32].copy_from_slice(Pubkey::new_unique().as_ref());
                    InstructionError::InvalidAccountData
                }
                2 => {
                    changed.data[32..64].copy_from_slice(fixture.admin.pubkey().as_ref());
                    InstructionError::InvalidAccountData
                }
                _ => {
                    changed.data[108] = 0;
                    InstructionError::InvalidAccountData
                }
            };
            fixture.svm.set_account(address, changed).unwrap();
            assert_trigger_failure(&mut fixture, valid.clone(), expected);
        }
        fixture.svm.set_account(address, original).unwrap();
    }
}

#[test]
fn trigger_fails_atomically_on_accounting_underflow_or_insolvency() {
    use solana_sdk::instruction::InstructionError;
    let mut fixture = Fixture::new();
    buy_trigger_cover(&mut fixture, 0);
    install_trigger_tape(&mut fixture, &[(14_000_000_000, TEST_TS + 141, 0)]);
    set_clock_timestamp(&mut fixture.svm, TEST_TS + 142);
    let valid = trigger_instruction(&fixture, 42);
    let original = fixture.svm.get_account(&fixture.vault).unwrap();
    for (offset, amount, expected) in [
        (82, 99_999_999_u64, InstructionError::ArithmeticOverflow),
        (90, 99_999_999, InstructionError::ArithmeticOverflow),
        (82, u64::MAX, InstructionError::Custom(30)),
    ] {
        let mut changed = original.clone();
        changed.data[offset..offset + 8].copy_from_slice(&amount.to_le_bytes());
        fixture.svm.set_account(fixture.vault, changed).unwrap();
        assert_trigger_failure(&mut fixture, valid.clone(), expected);
    }
}
