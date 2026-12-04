//! Oracle prices in the program's USD x 1e8 unit.

use pinocchio::{error::ProgramError, Address};

use crate::{errors::AirbagError, state::asset::Asset};

// sha256("account:PriceUpdateV2")[..8], also present in every T12 fixture.
const PRICE_UPDATE_V2_DISCRIMINATOR: [u8; 8] = [34, 241, 35, 99, 157, 126, 244, 205];
const FULL_PRICE_UPDATE_LEN: usize = 133;
const CHAINLINK_TRANSMISSIONS_DISCRIMINATOR: [u8; 8] =
    [0x60, 0xb3, 0x45, 0x42, 0x80, 0x81, 0x49, 0x75];
const CHAINLINK_TRANSMISSIONS_LEN: usize = 248;
// Owner-approved confidence ceiling: raw confidence and price share an exponent.
const MAX_PYTH_CONFIDENCE_BPS: u128 = 200;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PriceSource {
    Pyth,
    Chainlink,
    Demo,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Price {
    /// Positive USD price, scaled by 1e8.
    pub value: u64,
    /// Oracle publication time in Unix seconds (not the posted slot).
    pub publish_ts: i64,
    pub source: PriceSource,
}

/// Parses PriceUpdateV2 bytes. `owner` must be the runtime account owner,
/// and `asset` must come from the validated Airbag Asset account.
/// Fractions below USD x 1e8 are truncated; a result of zero is rejected.
/// Freshness and publication ordering are enforced by the calling instruction.
pub fn parse_pyth_price(
    owner: &Address,
    data: &[u8],
    asset: &Asset,
) -> Result<Price, ProgramError> {
    if owner != &asset.pyth_owner {
        return Err(AirbagError::InvalidOracleOwner.into());
    }
    if read_array::<8>(data, 0)? != PRICE_UPDATE_V2_DISCRIMINATOR {
        return Err(AirbagError::InvalidOracleDiscriminator.into());
    }

    // Borsh: discriminator(8), write_authority(32), verification enum at 40.
    // Partial { num_signatures: u8 } is two bytes; Full is one byte.
    let verification = *data.get(40).ok_or(AirbagError::TruncatedOracleData)?;
    let required_len = match verification {
        0 => FULL_PRICE_UPDATE_LEN + 1,
        1 => FULL_PRICE_UPDATE_LEN,
        _ => return Err(AirbagError::OracleNotFullyVerified.into()),
    };
    if data.len() < required_len {
        return Err(AirbagError::TruncatedOracleData.into());
    }
    if verification != 1 {
        return Err(AirbagError::OracleNotFullyVerified.into());
    }

    // Full: feed_id@41, price@73, conf@81, exponent@89, publish_time@93,
    // prev_publish_time@101, ema_price@109, ema_conf@117, posted_slot@125.
    // Validate the whole serialized value, including fields we do not return.
    // Accept trailing allocation padding (the real Full fixtures have one byte).
    if read_array::<32>(data, 41)? != asset.pyth_feed_id {
        return Err(AirbagError::InvalidOracleFeedId.into());
    }
    let price = i64::from_le_bytes(read_array(data, 73)?);
    let exponent = i32::from_le_bytes(read_array(data, 89)?);
    let publish_ts = i64::from_le_bytes(read_array(data, 93)?);
    let value = normalize_pyth_price(price, exponent)?;
    let confidence = u64::from_le_bytes(read_array(data, 81)?);
    let confidence_bps = u128::from(confidence)
        .checked_mul(10_000)
        .ok_or(AirbagError::OraclePriceOverflow)?;
    let ceiling = u128::from(price.unsigned_abs())
        .checked_mul(MAX_PYTH_CONFIDENCE_BPS)
        .ok_or(AirbagError::OraclePriceOverflow)?;
    if confidence_bps > ceiling {
        return Err(AirbagError::OracleConfidenceTooWide.into());
    }
    Ok(Price {
        value,
        publish_ts,
        source: PriceSource::Pyth,
    })
}

/// Parses the latest Chainlink transmission. `owner` must be the runtime
/// account owner, and `asset` must come from the validated Airbag Asset account.
/// Answers are normalized to USD x 1e8 with checked integer arithmetic.
pub fn parse_chainlink_price(
    owner: &Address,
    data: &[u8],
    asset: &Asset,
) -> Result<Price, ProgramError> {
    if owner != &asset.chainlink_owner {
        return Err(AirbagError::InvalidOracleOwner.into());
    }
    if read_array::<8>(data, 0)? != CHAINLINK_TRANSMISSIONS_DISCRIMINATOR {
        return Err(AirbagError::InvalidOracleDiscriminator.into());
    }
    if data.len() < CHAINLINK_TRANSMISSIONS_LEN {
        return Err(AirbagError::TruncatedOracleData.into());
    }

    // Transmissions layout: decimals@138, timestamp u32@208, padding@212, answer i128@216.
    let decimals = *data.get(138).ok_or(AirbagError::TruncatedOracleData)?;
    let publish_ts = i64::from(u32::from_le_bytes(read_array(data, 208)?));
    let answer = i128::from_le_bytes(read_array(data, 216)?);

    Ok(Price {
        value: normalize_chainlink_price(answer, decimals)?,
        publish_ts,
        source: PriceSource::Chainlink,
    })
}

fn normalize_chainlink_price(answer: i128, decimals: u8) -> Result<u64, ProgramError> {
    if answer <= 0 {
        return Err(AirbagError::InvalidOraclePrice.into());
    }
    let answer = u128::try_from(answer).map_err(|_| AirbagError::InvalidOraclePrice)?;
    let value = if decimals <= 8 {
        let scale = 10_u128
            .checked_pow(u32::from(8 - decimals))
            .ok_or(AirbagError::OraclePriceOverflow)?;
        answer
            .checked_mul(scale)
            .ok_or(AirbagError::OraclePriceOverflow)?
    } else {
        let scale = 10_u128
            .checked_pow(u32::from(decimals - 8))
            .ok_or(AirbagError::InvalidOraclePrice)?;
        answer / scale
    };
    let value = u64::try_from(value).map_err(|_| AirbagError::OraclePriceOverflow)?;
    if value == 0 {
        return Err(AirbagError::InvalidOraclePrice.into());
    }
    Ok(value)
}

fn normalize_pyth_price(price: i64, exponent: i32) -> Result<u64, ProgramError> {
    if price <= 0 {
        return Err(AirbagError::InvalidOraclePrice.into());
    }
    let price = u64::try_from(price).map_err(|_| AirbagError::InvalidOraclePrice)?;
    let shift = exponent
        .checked_add(8)
        .ok_or(AirbagError::OraclePriceOverflow)?;
    let value = if shift >= 0 {
        let scale = 10_u64
            .checked_pow(shift.unsigned_abs())
            .ok_or(AirbagError::OraclePriceOverflow)?;
        price
            .checked_mul(scale)
            .ok_or(AirbagError::OraclePriceOverflow)?
    } else {
        // A divisor larger than u64::MAX necessarily rounds an i64 price to zero.
        let scale = 10_u64
            .checked_pow(shift.unsigned_abs())
            .ok_or(AirbagError::InvalidOraclePrice)?;
        price
            .checked_div(scale)
            .ok_or(AirbagError::InvalidOraclePrice)?
    };
    if value == 0 {
        return Err(AirbagError::InvalidOraclePrice.into());
    }
    Ok(value)
}

fn read_array<const N: usize>(data: &[u8], offset: usize) -> Result<[u8; N], ProgramError> {
    let end = offset
        .checked_add(N)
        .ok_or(AirbagError::TruncatedOracleData)?;
    data.get(offset..end)
        .ok_or(AirbagError::TruncatedOracleData)?
        .try_into()
        .map_err(|_| AirbagError::TruncatedOracleData.into())
}
