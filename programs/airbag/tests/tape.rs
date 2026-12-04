#[allow(dead_code)]
mod common;

use common::{
    assert_transaction_failed_with_airbag_error, create_funded_payer, create_test_svm,
    load_fixture_account, send_transaction,
};
use solana_sdk::{
    account::Account,
    instruction::{AccountMeta, Instruction},
    pubkey::Pubkey,
    signature::{Keypair, Signer},
};
const INIT_TAPE_DISCRIMINATOR: u8 = 11;
const OBSERVE_DISCRIMINATOR: u8 = 12;
const GROW_TAPE_DISCRIMINATOR: u8 = 13;
const TAPE_DISCRIMINATOR: u8 = 5;
const TAPE_LEN: usize = 32_786;
const SYSTEM_PROGRAM: Pubkey = Pubkey::new_from_array([0; 32]);

const SOL_PYTH_PRICE: u64 = 7_081_895_053;
const SOL_PYTH_TS: u32 = 1_796_259_362;
const SOL_CHAINLINK_PRICE: u64 = 7_082_000_000;
const SOL_CHAINLINK_TS: u32 = 1_796_259_366;
const PYTH_PUBLISH_TIME_OFFSET: usize = 93;
const CHAINLINK_TIMESTAMP_OFFSET: usize = 208;

struct AssetSetup {
    asset: Pubkey,
    tape: Pubkey,
    pyth: Pubkey,
    chainlink: Pubkey,
}

#[test]
fn observe_appends_pyth_and_chainlink_and_second_observe_fails_nothing_new() {
    let (mut svm, payer, admin, keeper, config) = setup();
    let asset = add_sol_asset(&mut svm, &payer, &admin, config);
    init_tape(&mut svm, &payer, &admin, config, asset.asset, asset.tape);

    let result = send_transaction(
        &mut svm,
        &payer,
        &[observe_instruction(
            keeper.pubkey(),
            config,
            &[(asset.asset, asset.tape, asset.pyth, asset.chainlink)],
        )],
        &[&keeper],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);

    let (header, entries) = read_tape(&svm, asset.tape);
    assert_eq!(header.head, 2);
    assert_eq!(header.count, 2);
    assert_eq!(header.last_pyth, SOL_PYTH_TS);
    assert_eq!(header.last_chainlink, SOL_CHAINLINK_TS);
    assert_eq!(header.last_demo, 0);
    assert_eq!(entries[0], (SOL_PYTH_PRICE, SOL_PYTH_TS, 0));
    assert_eq!(entries[1], (SOL_CHAINLINK_PRICE, SOL_CHAINLINK_TS, 1));

    let again = send_transaction(
        &mut svm,
        &payer,
        &[observe_instruction(
            keeper.pubkey(),
            config,
            &[(asset.asset, asset.tape, asset.pyth, asset.chainlink)],
        )],
        &[&keeper],
    );
    assert_transaction_failed_with_airbag_error(&again, airbag::errors::AirbagError::NothingNew);
}

#[test]
fn observe_skips_an_older_pyth_price_but_appends_a_newer_chainlink_price() {
    let (mut svm, payer, admin, keeper, config) = setup();
    let asset = add_sol_asset(&mut svm, &payer, &admin, config);
    init_tape(&mut svm, &payer, &admin, config, asset.asset, asset.tape);
    let first = send_transaction(
        &mut svm,
        &payer,
        &[observe_instruction(
            keeper.pubkey(),
            config,
            &[(asset.asset, asset.tape, asset.pyth, asset.chainlink)],
        )],
        &[&keeper],
    );
    assert_eq!(first.transaction_error, None, "{:?}", first.logs);

    // Rewind the Pyth fixture below the recorded timestamp and push the
    // Chainlink fixture past it, then observe again.
    set_fixture_i64(
        &mut svm,
        asset.pyth,
        PYTH_PUBLISH_TIME_OFFSET,
        i64::from(SOL_PYTH_TS - 1_000),
    );
    set_fixture_i64(
        &mut svm,
        asset.chainlink,
        CHAINLINK_TIMESTAMP_OFFSET,
        i64::from(SOL_CHAINLINK_TS + 100),
    );
    let second = send_transaction(
        &mut svm,
        &payer,
        &[observe_instruction(
            keeper.pubkey(),
            config,
            &[(asset.asset, asset.tape, asset.pyth, asset.chainlink)],
        )],
        &[&keeper],
    );
    assert_eq!(second.transaction_error, None, "{:?}", second.logs);

    let (header, entries) = read_tape(&svm, asset.tape);
    assert_eq!(header.head, 3);
    assert_eq!(header.count, 3);
    assert_eq!(header.last_pyth, SOL_PYTH_TS);
    assert_eq!(header.last_chainlink, SOL_CHAINLINK_TS + 100);
    assert_eq!(entries[2], (SOL_CHAINLINK_PRICE, SOL_CHAINLINK_TS + 100, 1));
}

#[test]
fn ring_buffer_wraps_after_2048_entries() {
    let (mut svm, payer, admin, keeper, config) = setup();
    let asset = add_sol_asset(&mut svm, &payer, &admin, config);
    // Seed a full tape with the write head on the last slot; the Chainlink
    // timestamp is already recorded so only the Pyth price appends.
    seed_tape(
        &mut svm,
        asset.tape,
        0,
        2_047,
        2_048,
        SOL_PYTH_TS - 1,
        SOL_CHAINLINK_TS,
    );
    let result = send_transaction(
        &mut svm,
        &payer,
        &[observe_instruction(
            keeper.pubkey(),
            config,
            &[(asset.asset, asset.tape, asset.pyth, asset.chainlink)],
        )],
        &[&keeper],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);

    let account = svm.get_account(&asset.tape).expect("tape exists");
    assert_eq!(read_u16(&account.data, 2), 0, "head wrapped to slot 0");
    assert_eq!(read_u16(&account.data, 4), 2_048, "count stays capped");
    assert_eq!(read_u32(&account.data, 6), SOL_PYTH_TS);
    let slot = 18 + 2_047 * 16;
    assert_eq!(
        u64::from_le_bytes(account.data[slot..slot + 8].try_into().unwrap()),
        SOL_PYTH_PRICE
    );
    assert_eq!(read_u32(&account.data, slot + 8), SOL_PYTH_TS);
    assert_eq!(account.data[slot + 12], 0);
}

#[test]
fn observe_rejects_non_keeper_wrong_oracle_and_wrong_tape() {
    let (mut svm, payer, admin, keeper, config) = setup();
    let asset = add_sol_asset(&mut svm, &payer, &admin, config);
    init_tape(&mut svm, &payer, &admin, config, asset.asset, asset.tape);

    let attacker = create_funded_payer(&mut svm);
    let non_keeper = send_transaction(
        &mut svm,
        &payer,
        &[observe_instruction(
            attacker.pubkey(),
            config,
            &[(asset.asset, asset.tape, asset.pyth, asset.chainlink)],
        )],
        &[&attacker],
    );
    assert_transaction_failed_with_airbag_error(
        &non_keeper,
        airbag::errors::AirbagError::UnauthorizedKeeper,
    );

    // BTC Pyth account where the SOL Pyth account belongs.
    let btc_pyth = load_fixture_account(&mut svm, "tests/fixtures/pyth-btc.json");
    let wrong_oracle = send_transaction(
        &mut svm,
        &payer,
        &[observe_instruction(
            keeper.pubkey(),
            config,
            &[(asset.asset, asset.tape, btc_pyth, asset.chainlink)],
        )],
        &[&keeper],
    );
    assert_transaction_failed_with_airbag_error(
        &wrong_oracle,
        airbag::errors::AirbagError::InvalidOracleAccount,
    );

    // Tape PDA of another asset where this asset's tape belongs.
    let wrong_tape = send_transaction(
        &mut svm,
        &payer,
        &[observe_instruction(
            keeper.pubkey(),
            config,
            &[(asset.asset, tape_pda(1), asset.pyth, asset.chainlink)],
        )],
        &[&keeper],
    );
    assert_transaction_failed_with_airbag_error(
        &wrong_tape,
        airbag::errors::AirbagError::InvalidOracleAccount,
    );
}

#[test]
fn init_tape_rejects_non_admin_and_double_initialization() {
    let (mut svm, payer, admin, _keeper, config) = setup();
    let asset = add_sol_asset(&mut svm, &payer, &admin, config);

    let attacker = create_funded_payer(&mut svm);
    let non_admin = send_transaction(
        &mut svm,
        &payer,
        &[init_tape_instruction(
            attacker.pubkey(),
            config,
            asset.asset,
            asset.tape,
        )],
        &[&attacker],
    );
    assert_transaction_failed_with_airbag_error(
        &non_admin,
        airbag::errors::AirbagError::UnauthorizedAdmin,
    );

    init_tape(&mut svm, &payer, &admin, config, asset.asset, asset.tape);
    let again = send_transaction(
        &mut svm,
        &payer,
        &[init_tape_instruction(
            admin.pubkey(),
            config,
            asset.asset,
            asset.tape,
        )],
        &[&admin],
    );
    assert_transaction_failed_with_airbag_error(
        &again,
        airbag::errors::AirbagError::TapeAlreadyInitialized,
    );
}

#[test]
fn grow_tape_completes_a_partial_tape_and_observe_rejects_partial_tapes() {
    let (mut svm, payer, admin, keeper, config) = setup();
    let asset = add_sol_asset(&mut svm, &payer, &admin, config);
    // init_tape alone leaves a 10,240-byte tape; observe must refuse it.
    let init = send_transaction(
        &mut svm,
        &payer,
        &[init_tape_instruction(
            admin.pubkey(),
            config,
            asset.asset,
            asset.tape,
        )],
        &[&admin],
    );
    assert_eq!(init.transaction_error, None, "{:?}", init.logs);
    assert_eq!(
        svm.get_account(&asset.tape)
            .expect("tape exists")
            .data
            .len(),
        10_240
    );
    let too_early = send_transaction(
        &mut svm,
        &payer,
        &[observe_instruction(
            keeper.pubkey(),
            config,
            &[(asset.asset, asset.tape, asset.pyth, asset.chainlink)],
        )],
        &[&keeper],
    );
    assert_eq!(
        too_early.transaction_error,
        Some(solana_sdk::transaction::TransactionError::InstructionError(
            0,
            solana_sdk::instruction::InstructionError::InvalidAccountData,
        )),
        "{:?}",
        too_early.logs
    );

    let attacker = create_funded_payer(&mut svm);
    let non_admin = send_transaction(
        &mut svm,
        &payer,
        &[grow_tape_instruction(
            attacker.pubkey(),
            config,
            asset.asset,
            asset.tape,
        )],
        &[&attacker],
    );
    assert_transaction_failed_with_airbag_error(
        &non_admin,
        airbag::errors::AirbagError::UnauthorizedAdmin,
    );

    for expected_len in [20_480, 30_720, TAPE_LEN] {
        let grown = send_transaction(
            &mut svm,
            &payer,
            &[grow_tape_instruction(
                admin.pubkey(),
                config,
                asset.asset,
                asset.tape,
            )],
            &[&admin],
        );
        assert_eq!(grown.transaction_error, None, "{:?}", grown.logs);
        assert_eq!(
            svm.get_account(&asset.tape)
                .expect("tape exists")
                .data
                .len(),
            expected_len
        );
    }
    let full = send_transaction(
        &mut svm,
        &payer,
        &[grow_tape_instruction(
            admin.pubkey(),
            config,
            asset.asset,
            asset.tape,
        )],
        &[&admin],
    );
    assert_transaction_failed_with_airbag_error(
        &full,
        airbag::errors::AirbagError::TapeAlreadyInitialized,
    );

    // The fully grown tape records prices normally.
    let observed = send_transaction(
        &mut svm,
        &payer,
        &[observe_instruction(
            keeper.pubkey(),
            config,
            &[(asset.asset, asset.tape, asset.pyth, asset.chainlink)],
        )],
        &[&keeper],
    );
    assert_eq!(observed.transaction_error, None, "{:?}", observed.logs);
    let (header, _) = read_tape(&svm, asset.tape);
    assert_eq!(header.count, 2);
}

#[test]
fn observe_for_three_assets_stays_under_200k_compute_units() {
    let (mut svm, payer, admin, keeper, config) = setup();
    let sol = add_sol_asset(&mut svm, &payer, &admin, config);
    let btc = add_asset(
        &mut svm,
        &payer,
        &admin,
        config,
        1,
        "tests/fixtures/pyth-btc.json",
        "tests/fixtures/chainlink-btc.json",
        feed_id("e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43"),
    );
    let eth = add_asset(
        &mut svm,
        &payer,
        &admin,
        config,
        2,
        "tests/fixtures/pyth-eth.json",
        "tests/fixtures/chainlink-eth.json",
        feed_id("ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace"),
    );
    for asset in [&sol, &btc, &eth] {
        init_tape(&mut svm, &payer, &admin, config, asset.asset, asset.tape);
    }
    let result = send_transaction(
        &mut svm,
        &payer,
        &[observe_instruction(
            keeper.pubkey(),
            config,
            &[
                (sol.asset, sol.tape, sol.pyth, sol.chainlink),
                (btc.asset, btc.tape, btc.pyth, btc.chainlink),
                (eth.asset, eth.tape, eth.pyth, eth.chainlink),
            ],
        )],
        &[&keeper],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    println!(
        "observe 3 assets compute units: {}",
        result.compute_units_consumed
    );
    assert!(
        result.compute_units_consumed < 200_000,
        "observe used {} CU for 3 assets",
        result.compute_units_consumed
    );
    for asset in [&sol, &btc, &eth] {
        let (header, _) = read_tape(&svm, asset.tape);
        assert_eq!(header.count, 2);
    }
}

fn setup() -> (litesvm::LiteSVM, Keypair, Keypair, Keypair, Pubkey) {
    let mut svm = create_test_svm();
    let payer = create_funded_payer(&mut svm);
    let admin = Keypair::new();
    let keeper = Keypair::new();
    svm.airdrop(&admin.pubkey(), 2_000_000_000)
        .expect("fund admin for tape rent");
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
    (svm, payer, admin, keeper, config)
}

fn add_sol_asset(
    svm: &mut litesvm::LiteSVM,
    payer: &Keypair,
    admin: &Keypair,
    config: Pubkey,
) -> AssetSetup {
    add_asset(
        svm,
        payer,
        admin,
        config,
        0,
        "tests/fixtures/pyth-sol.json",
        "tests/fixtures/chainlink-sol.json",
        feed_id("ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d"),
    )
}

#[allow(clippy::too_many_arguments)]
fn add_asset(
    svm: &mut litesvm::LiteSVM,
    payer: &Keypair,
    admin: &Keypair,
    config: Pubkey,
    asset_id: u8,
    pyth_fixture: &str,
    chainlink_fixture: &str,
    pyth_feed_id: [u8; 32],
) -> AssetSetup {
    let pyth = load_fixture_account(svm, pyth_fixture);
    let chainlink = load_fixture_account(svm, chainlink_fixture);
    let pyth_owner = svm.get_account(&pyth).expect("pyth fixture loaded").owner;
    let chainlink_owner = svm
        .get_account(&chainlink)
        .expect("chainlink fixture loaded")
        .owner;
    let asset = asset_pda(asset_id);
    let tape = tape_pda(asset_id);
    let mut data = vec![6, asset_id, 0];
    data.extend_from_slice(Pubkey::new_unique().as_ref());
    data.extend_from_slice(pyth.as_ref());
    data.extend_from_slice(pyth_owner.as_ref());
    data.extend_from_slice(&pyth_feed_id);
    data.extend_from_slice(chainlink.as_ref());
    data.extend_from_slice(chainlink_owner.as_ref());
    data.extend_from_slice(tape.as_ref());
    let instruction = Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new(admin.pubkey(), true),
            AccountMeta::new_readonly(config, false),
            AccountMeta::new(asset, false),
            AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
        ],
        data,
    };
    let result = send_transaction(svm, payer, &[instruction], &[admin]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    AssetSetup {
        asset,
        tape,
        pyth,
        chainlink,
    }
}

fn init_tape(
    svm: &mut litesvm::LiteSVM,
    payer: &Keypair,
    admin: &Keypair,
    config: Pubkey,
    asset: Pubkey,
    tape: Pubkey,
) {
    // init_tape leaves a 10,240-byte tape; three grow_tape instructions in
    // the same transaction complete it (each instruction may grow it by
    // 10,240 bytes: 10,240 -> 20,480 -> 30,720 -> 32,786).
    let result = send_transaction(
        svm,
        payer,
        &[
            init_tape_instruction(admin.pubkey(), config, asset, tape),
            grow_tape_instruction(admin.pubkey(), config, asset, tape),
            grow_tape_instruction(admin.pubkey(), config, asset, tape),
            grow_tape_instruction(admin.pubkey(), config, asset, tape),
        ],
        &[admin],
    );
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
    let account = svm.get_account(&tape).expect("tape exists");
    assert_eq!(account.owner, airbag::ID);
    assert_eq!(account.data.len(), TAPE_LEN);
    assert_eq!(account.data[0], TAPE_DISCRIMINATOR);
}

fn init_tape_instruction(
    admin: Pubkey,
    config: Pubkey,
    asset: Pubkey,
    tape: Pubkey,
) -> Instruction {
    Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new(admin, true),
            AccountMeta::new_readonly(config, false),
            AccountMeta::new_readonly(asset, false),
            AccountMeta::new(tape, false),
            AccountMeta::new_readonly(SYSTEM_PROGRAM, false),
        ],
        data: vec![INIT_TAPE_DISCRIMINATOR],
    }
}

fn grow_tape_instruction(
    admin: Pubkey,
    config: Pubkey,
    asset: Pubkey,
    tape: Pubkey,
) -> Instruction {
    Instruction {
        program_id: airbag::ID,
        accounts: vec![
            AccountMeta::new_readonly(admin, true),
            AccountMeta::new_readonly(config, false),
            AccountMeta::new_readonly(asset, false),
            AccountMeta::new(tape, false),
        ],
        data: vec![GROW_TAPE_DISCRIMINATOR],
    }
}

fn observe_instruction(
    keeper: Pubkey,
    config: Pubkey,
    groups: &[(Pubkey, Pubkey, Pubkey, Pubkey)],
) -> Instruction {
    let mut accounts = vec![
        AccountMeta::new_readonly(keeper, true),
        AccountMeta::new_readonly(config, false),
    ];
    for (asset, tape, pyth, chainlink) in groups {
        accounts.push(AccountMeta::new_readonly(*asset, false));
        accounts.push(AccountMeta::new(*tape, false));
        accounts.push(AccountMeta::new_readonly(*pyth, false));
        accounts.push(AccountMeta::new_readonly(*chainlink, false));
    }
    Instruction {
        program_id: airbag::ID,
        accounts,
        data: vec![OBSERVE_DISCRIMINATOR],
    }
}

struct TapeHeader {
    head: u16,
    count: u16,
    last_pyth: u32,
    last_chainlink: u32,
    last_demo: u32,
}

fn read_tape(svm: &litesvm::LiteSVM, tape: Pubkey) -> (TapeHeader, Vec<(u64, u32, u8)>) {
    let account = svm.get_account(&tape).expect("tape exists");
    assert_eq!(account.owner, airbag::ID);
    assert_eq!(account.data.len(), TAPE_LEN);
    assert_eq!(account.data[0], TAPE_DISCRIMINATOR);
    let header = TapeHeader {
        head: read_u16(&account.data, 2),
        count: read_u16(&account.data, 4),
        last_pyth: read_u32(&account.data, 6),
        last_chainlink: read_u32(&account.data, 10),
        last_demo: read_u32(&account.data, 14),
    };
    let mut entries = Vec::new();
    for i in 0..header.count as usize {
        let offset = 18 + i * 16;
        entries.push((
            u64::from_le_bytes(
                account.data[offset..offset + 8]
                    .try_into()
                    .expect("price is eight bytes"),
            ),
            read_u32(&account.data, offset + 8),
            account.data[offset + 12],
        ));
    }
    (header, entries)
}

fn seed_tape(
    svm: &mut litesvm::LiteSVM,
    tape: Pubkey,
    asset_id: u8,
    head: u16,
    count: u16,
    last_pyth: u32,
    last_chainlink: u32,
) {
    let mut data = vec![0u8; TAPE_LEN];
    data[0] = TAPE_DISCRIMINATOR;
    data[1] = asset_id;
    data[2..4].copy_from_slice(&head.to_le_bytes());
    data[4..6].copy_from_slice(&count.to_le_bytes());
    data[6..10].copy_from_slice(&last_pyth.to_le_bytes());
    data[10..14].copy_from_slice(&last_chainlink.to_le_bytes());
    svm.set_account(
        tape,
        Account {
            lamports: 1_000_000_000,
            data,
            owner: airbag::ID,
            executable: false,
            rent_epoch: 0,
        },
    )
    .expect("seed tape account");
}

fn set_fixture_i64(svm: &mut litesvm::LiteSVM, address: Pubkey, offset: usize, value: i64) {
    let mut account = svm.get_account(&address).expect("fixture account exists");
    account.data[offset..offset + 8].copy_from_slice(&value.to_le_bytes());
    svm.set_account(address, account)
        .expect("rewrite fixture account");
}

fn asset_pda(asset_id: u8) -> Pubkey {
    Pubkey::find_program_address(&[b"asset", &[asset_id]], &airbag::ID).0
}

fn tape_pda(asset_id: u8) -> Pubkey {
    Pubkey::find_program_address(&[b"tape", &[asset_id]], &airbag::ID).0
}

fn feed_id(hex: &str) -> [u8; 32] {
    let bytes: Vec<u8> = (0..hex.len())
        .step_by(2)
        .map(|offset| u8::from_str_radix(&hex[offset..offset + 2], 16).unwrap())
        .collect();
    bytes.try_into().unwrap()
}

fn read_u16(data: &[u8], offset: usize) -> u16 {
    u16::from_le_bytes(
        data[offset..offset + 2]
            .try_into()
            .expect("u16 is two bytes"),
    )
}

fn read_u32(data: &[u8], offset: usize) -> u32 {
    u32::from_le_bytes(
        data[offset..offset + 4]
            .try_into()
            .expect("u32 is four bytes"),
    )
}
