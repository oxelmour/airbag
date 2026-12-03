#[allow(dead_code)]
mod common;

use common::{create_funded_payer, create_test_svm, send_transaction};
use solana_sdk::instruction::Instruction;

const QUOTE_PREMIUM_DISCRIMINATOR: u8 = 14;
const PREMIUM_TOLERANCE: u64 = 10_000;

#[test]
fn premium_matches_shared_golden_vectors_on_sbf_and_stays_under_budget() {
    let vectors: serde_json::Value = serde_json::from_str(include_str!(
        "../../../packages/sdk/src/golden-vectors.json"
    ))
    .expect("golden vectors are valid JSON");
    let vectors = vectors["vectors"].as_array().expect("vectors is an array");

    let mut svm = create_test_svm();
    let payer = create_funded_payer(&mut svm);
    let mut max_compute_units = 0;
    let mut max_premium_error = 0;

    for vector in vectors {
        let spot = vector["spot"].as_u64().expect("spot is an integer");
        let limit = vector["limit"].as_u64().expect("limit is an integer");
        let window_secs = vector["window_secs"]
            .as_u64()
            .expect("window_secs is an integer");
        let payout = vector["payout"].as_u64().expect("payout is an integer");
        let vol_bps = u16::try_from(vector["vol_bps"].as_u64().expect("vol_bps is an integer"))
            .expect("vol_bps fits u16");
        let margin_bps = u16::try_from(
            vector["margin_bps"]
                .as_u64()
                .expect("margin_bps is an integer"),
        )
        .expect("margin_bps fits u16");
        let expected = vector["premium"].as_u64().expect("premium is an integer");

        let mut data = vec![QUOTE_PREMIUM_DISCRIMINATOR];
        data.extend_from_slice(&spot.to_le_bytes());
        data.extend_from_slice(&limit.to_le_bytes());
        data.extend_from_slice(&window_secs.to_le_bytes());
        data.extend_from_slice(&payout.to_le_bytes());
        data.extend_from_slice(&vol_bps.to_le_bytes());
        data.extend_from_slice(&margin_bps.to_le_bytes());
        let instruction = Instruction {
            program_id: airbag::ID,
            accounts: vec![],
            data,
        };

        let result = send_transaction(&mut svm, &payer, &[instruction], &[]);
        assert_eq!(
            result.transaction_error,
            None,
            "{} failed: {:?}",
            vector["id"].as_str().unwrap_or("unnamed"),
            result.logs
        );
        assert_eq!(result.return_data.len(), 8, "premium is returned as u64");
        let actual = u64::from_le_bytes(
            result
                .return_data
                .as_slice()
                .try_into()
                .expect("return data is eight bytes"),
        );
        let error = actual.abs_diff(expected);
        max_premium_error = max_premium_error.max(error);
        assert!(
            error <= PREMIUM_TOLERANCE,
            "{}: expected {expected}, got {actual} (difference {error})",
            vector["id"].as_str().unwrap_or("unnamed")
        );
        max_compute_units = max_compute_units.max(result.compute_units_consumed);
    }

    assert!(
        max_compute_units < 30_000,
        "premium quote used {max_compute_units} compute units"
    );
    eprintln!(
        "premium SBF measurement: max_compute_units={max_compute_units}, vectors={}, max_error={max_premium_error} base units",
        vectors.len()
    );
}

#[test]
fn quote_rejects_invalid_parameters_lengths_and_unexpected_accounts() {
    use solana_sdk::{
        instruction::{AccountMeta, InstructionError},
        signature::Signer,
        transaction::TransactionError,
    };
    let mut svm = create_test_svm();
    let payer = create_funded_payer(&mut svm);
    let mut data = vec![14];
    for value in [15_000_000_000_u64, 14_250_000_000, 900, 100_000_000] {
        data.extend_from_slice(&value.to_le_bytes());
    }
    data.extend_from_slice(&10_000_u16.to_le_bytes());
    data.extend_from_slice(&2_500_u16.to_le_bytes());
    let valid = Instruction {
        program_id: airbag::ID,
        accounts: vec![],
        data,
    };
    let mut invalid = Vec::new();
    for (offset, value) in [
        (1, 0),
        (9, 0),
        (17, 899),
        (17, 604_801),
        (17, u64::MAX),
        (25, 1_000_000_001),
        (25, u64::MAX),
    ] {
        let mut ix = valid.clone();
        ix.data[offset..offset + 8].copy_from_slice(&value.to_le_bytes());
        invalid.push(ix);
    }
    for (offset, value) in [(33, 3_999_u16), (33, 20_001), (35, 999), (35, 5_001)] {
        let mut ix = valid.clone();
        ix.data[offset..offset + 2].copy_from_slice(&value.to_le_bytes());
        invalid.push(ix);
    }
    for length in [1, 36, 38] {
        let mut ix = valid.clone();
        ix.data.resize(length, 0);
        invalid.push(ix);
    }
    let mut ix = valid.clone();
    ix.accounts
        .push(AccountMeta::new_readonly(payer.pubkey(), false));
    invalid.push(ix);
    for ix in invalid {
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
    }
    let result = send_transaction(&mut svm, &payer, &[valid], &[]);
    assert_eq!(result.transaction_error, None, "{:?}", result.logs);
}
