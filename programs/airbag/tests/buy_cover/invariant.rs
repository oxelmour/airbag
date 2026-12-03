use super::{sweep::*, *};
use airbag::state::{cover::Cover, lp_position::LpPosition, vault::Vault};

struct OpenCover {
    nonce: u64,
    side: u8,
    limit: u64,
    payout: u64,
    start: i64,
    expiry: i64,
    touched: bool,
}

fn sample(state: &mut u64) -> u64 {
    *state ^= *state << 13;
    *state ^= *state >> 7;
    *state ^= *state << 17;
    *state
}

fn check_locks(f: &Fixture, open: &[OpenCover], seed: u64, step: usize) {
    let account = f.svm.get_account(&f.vault).unwrap();
    let vault = Vault::read_from(&account.data).unwrap();
    let mut expected = [[0_u64; 2]; 4];
    for cover in open {
        expected[0][usize::from(cover.side)] += cover.payout;
        let account = f.svm.get_account(&f.cover_address(cover.nonce)).unwrap();
        let stored = Cover::read_from(&account.data).unwrap();
        assert_eq!(stored.payout, cover.payout);
        assert_eq!(stored.state, 0);
    }
    assert_eq!(
        vault.locked,
        open.iter().map(|c| c.payout).sum::<u64>(),
        "seed {seed}, step {step}: unexpected total lock"
    );
    assert_eq!(
        vault.locked_by_asset_side, expected,
        "seed {seed}, step {step}: unexpected exposure"
    );
    assert!(
        vault.locked <= token_amount(&f.svm, f.custody),
        "seed {seed}, step {step}: unexpected locked value"
    );
}

fn publish(f: &mut Fixture, open: &mut [OpenCover], now: i64, prices: [u64; 2]) {
    // Only oracle fixture inputs change outside transactions; vaults and covers
    // are created and settled through the public instruction interface.
    for (address, price) in [(f.pyth, prices[0]), (f.chainlink, prices[1])] {
        let mut account = f.svm.get_account(&address).unwrap();
        if address == f.pyth {
            account.data[73..81].copy_from_slice(&i64::try_from(price / 10).unwrap().to_le_bytes());
            account.data[93..101].copy_from_slice(&now.to_le_bytes());
        } else {
            account.data[208..216].copy_from_slice(&now.to_le_bytes());
            account.data[216..232].copy_from_slice(&i128::from(price).to_le_bytes());
        }
        f.svm.set_account(address, account).unwrap();
    }
    let observe = observe_instruction(f);
    succeeds(f, observe);
    for cover in open {
        if (cover.start..=cover.expiry).contains(&now)
            && prices.iter().any(|price| {
                if cover.side == 0 {
                    *price <= cover.limit
                } else {
                    *price >= cover.limit
                }
            })
        {
            cover.touched = true;
        }
    }
}

#[test]
fn randomized_transactions_preserve_open_payout_locks_for_240_steps_per_seed() {
    for seed in [24, 2_026, 0x9e37_79b9] {
        let mut random = seed;
        let mut f = Fixture::new();
        initialize_full_tape(&mut f);
        let mut open = Vec::<OpenCover>::new();
        let mut nonce = 1;
        let mut now = TEST_TS + 20;
        let mut counts = [0; 5];
        let deposit = lp_instruction(
            9,
            f.buyer.pubkey(),
            f.buyer_token.pubkey(),
            f.vault,
            f.custody,
            500_000_000,
        );
        succeeds(&mut f, deposit);
        for step in 0..240 {
            now += 1 + i64::try_from(sample(&mut random) % 60).unwrap();
            set_clock_timestamp(&mut f.svm, now);
            publish(&mut f, &mut open, now, [15_000_000_000; 2]);
            check_locks(&f, &open, seed, step);
            let mut action = usize::try_from(sample(&mut random) % 5).unwrap();
            if open.is_empty() && [2, 3].contains(&action) {
                action = 1;
            }
            match action {
                0 => {
                    let amount = 1_000_000 + sample(&mut random) % 9_000_000;
                    let deposit = lp_instruction(
                        9,
                        f.buyer.pubkey(),
                        f.buyer_token.pubkey(),
                        f.vault,
                        f.custody,
                        u128::from(amount),
                    );
                    succeeds(&mut f, deposit);
                }
                1 => {
                    let side = u8::try_from(sample(&mut random) % 2).unwrap();
                    let payout = 1_000_000 + sample(&mut random) % 4_000_000;
                    let limit = if side == 0 {
                        14_250_000_000
                    } else {
                        15_750_000_000
                    };
                    let before = token_amount(&f.svm, f.custody);
                    let buy = f.buy_instruction(nonce, side, limit, 900, payout, u64::MAX);
                    succeeds(&mut f, buy);
                    let account = f.svm.get_account(&f.cover_address(nonce)).unwrap();
                    let cover = Cover::read_from(&account.data).unwrap();
                    assert_eq!(token_amount(&f.svm, f.custody), before + cover.premium);
                    assert_eq!((cover.start_ts, cover.expiry_ts), (now + 120, now + 1_020));
                    open.push(OpenCover {
                        nonce,
                        side,
                        limit,
                        payout,
                        start: now + 120,
                        expiry: now + 1_020,
                        touched: false,
                    });
                    nonce += 1;
                }
                2 | 3 => {
                    let index =
                        usize::try_from(sample(&mut random) % u64::try_from(open.len()).unwrap())
                            .unwrap();
                    let target = &open[index];
                    if action == 2 && now > target.expiry && !target.touched {
                        action = 3;
                    }
                    if action == 2 && !target.touched {
                        now = (now + 1).max(target.start);
                        set_clock_timestamp(&mut f.svm, now);
                        let mut prices = [15_000_000_000; 2];
                        prices[usize::try_from(sample(&mut random) % 2).unwrap()] = target.limit;
                        publish(&mut f, &mut open, now, prices);
                        check_locks(&f, &open, seed, step);
                    }
                    if action == 3 {
                        now = (now + 1).max(open[index].expiry + 1);
                        set_clock_timestamp(&mut f.svm, now);
                        publish(&mut f, &mut open, now, [15_000_000_000; 2]);
                        check_locks(&f, &open, seed, step);
                        if open[index].touched {
                            action = 2;
                        }
                    }
                    let target = open.remove(index);
                    let before = token_amount(&f.svm, f.custody);
                    let settle = if action == 2 {
                        trigger_instruction(&f, target.nonce)
                    } else {
                        expire_instruction(&f, target.nonce)
                    };
                    succeeds(&mut f, settle);
                    assert_eq!(
                        token_amount(&f.svm, f.custody),
                        before - if action == 2 { target.payout } else { 0 }
                    );
                    assert!(f.svm.get_account(&f.cover_address(target.nonce)).is_none());
                }
                4 => {
                    let position = Pubkey::find_program_address(
                        &[b"lp", f.vault.as_ref(), f.buyer.pubkey().as_ref()],
                        &airbag::ID,
                    )
                    .0;
                    let account = f.svm.get_account(&position).unwrap();
                    let shares = LpPosition::read_from(&account.data).unwrap().shares;
                    let shares = (shares / 100).max(1);
                    let before = token_amount(&f.svm, f.custody);
                    let account = f.svm.get_account(&f.vault).unwrap();
                    let supply = Vault::read_from(&account.data).unwrap().total_shares;
                    let expected = u64::try_from(shares * u128::from(before) / supply).unwrap();
                    let withdraw = lp_instruction(
                        10,
                        f.buyer.pubkey(),
                        f.buyer_token.pubkey(),
                        f.vault,
                        f.custody,
                        shares,
                    );
                    succeeds(&mut f, withdraw);
                    assert_eq!(token_amount(&f.svm, f.custody), before - expected);
                }
                _ => unreachable!(),
            }
            counts[action] += 1;
            check_locks(&f, &open, seed, step);
        }
        assert!(
            counts.iter().all(|count| *count > 0),
            "seed {seed}: unexpected action counts {counts:?}"
        );
        eprintln!("seed {seed}: 240 steps, deposit/buy/trigger/expire/withdraw={counts:?}");
    }
}
