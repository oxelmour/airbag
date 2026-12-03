#[allow(dead_code)]
mod common;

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
        config_data.extend_from_slice(Pubkey::new_unique().as_ref());
        let init_config = Instruction {
            program_id: airbag::ID,
            accounts: vec![
                AccountMeta::new(payer.pubkey(), true),
                AccountMeta::new(config, false),
                AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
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
    assert_eq!(cover.data.len(), 109);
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
        Some(airbag::errors::AirbagError::WindowOutOfBounds as u32),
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
fn demo_cover_accepts_five_minute_window_and_reads_latest_tape_entry() {
    let mut fixture = Fixture::new();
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
    tape_data[2..4].copy_from_slice(&1_u16.to_le_bytes());
    tape_data[4..6].copy_from_slice(&1_u16.to_le_bytes());
    tape_data[14..18].copy_from_slice(&(TEST_TS as u32).to_le_bytes());
    tape_data[18..26].copy_from_slice(&15_000_000_000_u64.to_le_bytes());
    tape_data[26..30].copy_from_slice(&(TEST_TS as u32).to_le_bytes());
    tape_data[30] = 2;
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
