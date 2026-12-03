use airbag::{
    errors::AirbagError,
    oracle::{parse_chainlink_price, Price, PriceSource},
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
fn chainlink_fixtures_parse_to_their_reference_prices_and_timestamps() {
    for json in [
        include_str!("fixtures/chainlink-sol.json"),
        include_str!("fixtures/chainlink-btc.json"),
        include_str!("fixtures/chainlink-eth.json"),
    ] {
        let fixture = fixture(json);
        assert_eq!(
            parse_chainlink_price(
                &fixture.asset.chainlink_owner,
                &fixture.data,
                &fixture.asset
            ),
            Ok(fixture.expected)
        );
    }
}

#[test]
fn rejects_wrong_owner_before_reading_account_data() {
    let fixture = fixture(include_str!("fixtures/chainlink-sol.json"));
    assert_eq!(
        parse_chainlink_price(&Address::default(), &[], &fixture.asset),
        Err(AirbagError::InvalidOracleOwner.into())
    );
}

#[test]
fn rejects_every_wrong_discriminator_byte() {
    let fixture = fixture(include_str!("fixtures/chainlink-sol.json"));
    for offset in 0..8 {
        let mut data = fixture.data.clone();
        data[offset] ^= 1;
        assert_eq!(
            parse_chainlink_price(&fixture.asset.chainlink_owner, &data, &fixture.asset),
            Err(AirbagError::InvalidOracleDiscriminator.into())
        );
    }
}

#[test]
fn rejects_short_accounts() {
    let fixture = fixture(include_str!("fixtures/chainlink-sol.json"));
    assert_eq!(
        parse_chainlink_price(
            &fixture.asset.chainlink_owner,
            &fixture.data[..247],
            &fixture.asset
        ),
        Err(AirbagError::TruncatedOracleData.into())
    );
}

#[test]
fn rejects_nonpositive_answers() {
    let fixture = fixture(include_str!("fixtures/chainlink-sol.json"));
    for answer in [0_i128, -1] {
        let mut data = fixture.data.clone();
        data[216..232].copy_from_slice(&answer.to_le_bytes());
        assert_eq!(
            parse_chainlink_price(&fixture.asset.chainlink_owner, &data, &fixture.asset),
            Err(AirbagError::InvalidOraclePrice.into()),
            "answer {answer}"
        );
    }
}

#[test]
fn normalizes_prices_by_decimals_and_checks_overflow() {
    let fixture = fixture(include_str!("fixtures/chainlink-sol.json"));
    for (answer, decimals, expected) in [
        (123_456_i128, 6_u8, Ok(12_345_600_u64)),
        (123_456_789, 10, Ok(1_234_567)),
        (i128::MAX, 8, Err(AirbagError::OraclePriceOverflow.into())),
    ] {
        let mut data = fixture.data.clone();
        data[138] = decimals;
        data[216..232].copy_from_slice(&answer.to_le_bytes());
        let result = parse_chainlink_price(&fixture.asset.chainlink_owner, &data, &fixture.asset)
            .map(|price| price.value);
        assert_eq!(result, expected, "answer {answer}, decimals {decimals}");
    }
}

fn fixture(json: &str) -> Fixture {
    let json: Value = serde_json::from_str(json).unwrap();
    let reference = &json["reference"];
    let address = Address::from_str(json["address"].as_str().unwrap()).unwrap();
    let chainlink_owner = Address::from_str(json["owner"].as_str().unwrap()).unwrap();
    let price_decimal = reference["price_decimal"].as_str().unwrap();
    let (whole, fraction) = price_decimal.split_once('.').unwrap();
    assert_eq!(fraction.len(), 8);

    Fixture {
        asset: Asset {
            discriminator: ASSET_DISCRIMINATOR,
            asset_id: 0,
            kind: ORACLE_KIND,
            vault: Address::default(),
            pyth_account: Address::default(),
            pyth_owner: Address::default(),
            pyth_feed_id: [0; 32],
            chainlink_account: address,
            chainlink_owner,
            tape: Address::default(),
            volatility_bps: 4_000,
            bump: 0,
        },
        data: STANDARD
            .decode(json["data_base64"].as_str().unwrap())
            .unwrap(),
        expected: Price {
            value: whole.parse::<u64>().unwrap() * 100_000_000 + fraction.parse::<u64>().unwrap(),
            publish_ts: reference["timestamp"].as_i64().unwrap(),
            source: PriceSource::Chainlink,
        },
    }
}
