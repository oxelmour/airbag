use airbag::{
    errors::AirbagError,
    oracle::{parse_pyth_price, Price, PriceSource},
    state::asset::{Asset, ASSET_DISCRIMINATOR, ORACLE_KIND},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use pinocchio::Address;
use serde_json::Value;
use std::str::FromStr;

struct Fixture {
    asset: Asset,
    data: Vec<u8>,
    expected: Price,
}

#[test]
fn rejects_wrong_owner_before_reading_account_data() {
    let fixture = fixture(include_str!("fixtures/pyth-sol.json"));
    assert_eq!(
        parse_pyth_price(&Address::default(), &[], &fixture.asset),
        Err(AirbagError::InvalidOracleOwner.into())
    );
}

#[test]
fn rejects_every_wrong_discriminator_byte() {
    let fixture = fixture(include_str!("fixtures/pyth-sol.json"));
    for offset in 0..8 {
        let mut data = fixture.data.clone();
        data[offset] ^= 1;
        assert_eq!(
            parse_pyth_price(&fixture.asset.pyth_owner, &data, &fixture.asset),
            Err(AirbagError::InvalidOracleDiscriminator.into())
        );
    }
}

#[test]
fn rejects_wrong_feed_id() {
    let mut fixture = fixture(include_str!("fixtures/pyth-sol.json"));
    fixture.asset.pyth_feed_id[0] ^= 1;
    assert_eq!(
        parse_pyth_price(&fixture.asset.pyth_owner, &fixture.data, &fixture.asset),
        Err(AirbagError::InvalidOracleFeedId.into())
    );
}

#[test]
fn rejects_partial_verification_even_with_maximum_signatures() {
    let fixture = fixture(include_str!("fixtures/pyth-sol.json"));
    let mut data = fixture.data.clone();
    data[40] = 0;
    // Partial has an extra num_signatures byte; shift the entire message.
    data.insert(41, u8::MAX);
    assert_eq!(
        parse_pyth_price(&fixture.asset.pyth_owner, &data, &fixture.asset),
        Err(AirbagError::OracleNotFullyVerified.into())
    );
}

#[test]
fn rejects_every_truncated_full_account_including_unused_fields_and_posted_slot() {
    let fixture = fixture(include_str!("fixtures/pyth-sol.json"));
    // Full occupies 133 bytes; the real accounts have one allocation-padding byte.
    for len in 0..133 {
        assert_eq!(
            parse_pyth_price(
                &fixture.asset.pyth_owner,
                &fixture.data[..len],
                &fixture.asset
            ),
            Err(AirbagError::TruncatedOracleData.into()),
            "length {len}"
        );
    }
}

fn fixture(json: &str) -> Fixture {
    let json: Value = serde_json::from_str(json).unwrap();
    let reference = &json["reference"];
    let feed_id = reference["feed_id"]
        .as_str()
        .unwrap()
        .trim_start_matches("0x");
    let feed_id: Vec<u8> = (0..feed_id.len())
        .step_by(2)
        .map(|offset| u8::from_str_radix(&feed_id[offset..offset + 2], 16).unwrap())
        .collect();
    Fixture {
        asset: Asset {
            discriminator: ASSET_DISCRIMINATOR,
            asset_id: 0,
            kind: ORACLE_KIND,
            vault: Address::default(),
            pyth_account: Address::from_str(json["address"].as_str().unwrap()).unwrap(),
            pyth_owner: Address::from_str(json["owner"].as_str().unwrap()).unwrap(),
            pyth_feed_id: feed_id.try_into().unwrap(),
            chainlink_account: Address::default(),
            chainlink_owner: Address::default(),
            tape: Address::default(),
            volatility_bps: 4_000,
            bump: 0,
        },
        data: STANDARD
            .decode(json["data_base64"].as_str().unwrap())
            .unwrap(),
        expected: Price {
            // T12 references are already in USD x 1e8.
            value: reference["price"].as_str().unwrap().parse().unwrap(),
            publish_ts: reference["publish_time"].as_i64().unwrap(),
            source: PriceSource::Pyth,
        },
    }
}

#[test]
fn pyth_fixtures_parse_to_their_reference_prices_and_publish_times() {
    for json in [
        include_str!("fixtures/pyth-sol.json"),
        include_str!("fixtures/pyth-btc.json"),
        include_str!("fixtures/pyth-eth.json"),
    ] {
        let fixture = fixture(json);
        assert_eq!(
            parse_pyth_price(&fixture.asset.pyth_owner, &fixture.data, &fixture.asset),
            Ok(fixture.expected)
        );
    }
}

#[test]
fn confidence_rejects_only_values_above_two_percent_without_overflow() {
    for (price, confidence, accepted) in [
        (100i64, 2u64, true),
        (100, 3, false),
        (i64::MAX, 0, true),
        (i64::MAX, u64::MAX, false),
    ] {
        let mut fixture = fixture(include_str!("fixtures/pyth-sol.json"));
        fixture.data[73..81].copy_from_slice(&price.to_le_bytes());
        fixture.data[81..89].copy_from_slice(&confidence.to_le_bytes());
        fixture.data[89..93].copy_from_slice(&(-8i32).to_le_bytes());
        let result = parse_pyth_price(&fixture.asset.pyth_owner, &fixture.data, &fixture.asset);
        if accepted {
            assert_eq!(result.unwrap().value, u64::try_from(price).unwrap());
        } else {
            assert_eq!(result, Err(AirbagError::OracleConfidenceTooWide.into()));
        }
    }
}

#[test]
fn normalizes_prices_to_usd_times_1e8_with_checked_integer_math() {
    for (raw, exponent, expected) in [
        (123_456_789_i64, -6_i32, 12_345_678_900_u64),
        (123_456_789, -8, 123_456_789),
        (123_456_789, -10, 1_234_567), // Discard sub-unit fractions.
        (123, 0, 12_300_000_000),
        (1, 11, 10_000_000_000_000_000_000),
        (i64::MAX, -8, 9_223_372_036_854_775_807),
        (1_844_674_407_370_955_161, -7, 18_446_744_073_709_551_610),
        (10, -9, 1),
    ] {
        let mut fixture = fixture(include_str!("fixtures/pyth-sol.json"));
        fixture.data[73..81].copy_from_slice(&raw.to_le_bytes());
        fixture.data[81..89].copy_from_slice(&u64::try_from(raw / 100).unwrap().to_le_bytes());
        fixture.data[89..93].copy_from_slice(&exponent.to_le_bytes());
        fixture.expected.value = expected;
        assert_eq!(
            parse_pyth_price(&fixture.asset.pyth_owner, &fixture.data, &fixture.asset),
            Ok(fixture.expected),
            "price {raw}, exponent {exponent}"
        );
    }
}

#[test]
fn rejects_nonpositive_prices_and_normalization_underflow_or_overflow() {
    for (raw, exponent, expected) in [
        (0_i64, -8_i32, AirbagError::InvalidOraclePrice),
        (-1, -8, AirbagError::InvalidOraclePrice),
        (i64::MIN, -8, AirbagError::InvalidOraclePrice),
        (9, -9, AirbagError::InvalidOraclePrice),
        (i64::MAX, -27, AirbagError::InvalidOraclePrice),
        (1, -28, AirbagError::InvalidOraclePrice),
        (1, i32::MIN, AirbagError::InvalidOraclePrice),
        (
            1_844_674_407_370_955_162,
            -7,
            AirbagError::OraclePriceOverflow,
        ),
        (1, 12, AirbagError::OraclePriceOverflow),
        (i64::MAX, 30, AirbagError::OraclePriceOverflow),
        (1, i32::MAX, AirbagError::OraclePriceOverflow),
    ] {
        let mut fixture = fixture(include_str!("fixtures/pyth-sol.json"));
        fixture.data[73..81].copy_from_slice(&raw.to_le_bytes());
        fixture.data[89..93].copy_from_slice(&exponent.to_le_bytes());
        assert_eq!(
            parse_pyth_price(&fixture.asset.pyth_owner, &fixture.data, &fixture.asset),
            Err(expected.into()),
            "price {raw}, exponent {exponent}"
        );
    }
}

#[test]
fn accepts_full_accounts_with_or_without_trailing_allocation_padding() {
    let fixture = fixture(include_str!("fixtures/pyth-sol.json"));
    for data in [&fixture.data[..133], &fixture.data[..]] {
        assert_eq!(
            parse_pyth_price(&fixture.asset.pyth_owner, data, &fixture.asset),
            Ok(fixture.expected)
        );
    }
}

#[test]
fn rejects_every_truncated_partial_account_including_missing_signature_count() {
    let fixture = fixture(include_str!("fixtures/pyth-sol.json"));
    let mut data = fixture.data.clone();
    data[40] = 0;
    data.insert(41, 1);
    for len in 0..134 {
        assert_eq!(
            parse_pyth_price(&fixture.asset.pyth_owner, &data[..len], &fixture.asset),
            Err(AirbagError::TruncatedOracleData.into()),
            "length {len}"
        );
    }
}

#[test]
fn rejects_unknown_verification_variants() {
    let mut fixture = fixture(include_str!("fixtures/pyth-sol.json"));
    for verification in [2, u8::MAX] {
        fixture.data[40] = verification;
        assert_eq!(
            parse_pyth_price(&fixture.asset.pyth_owner, &fixture.data, &fixture.asset),
            Err(AirbagError::OracleNotFullyVerified.into())
        );
    }
}
