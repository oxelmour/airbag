//! Q64.64 premium math. This module intentionally uses integer arithmetic only.

const Q64: u128 = 1_u128 << 64;
const Q64_MASK: u128 = Q64 - 1;
const SECONDS_PER_YEAR: u128 = 31_536_000;
pub const MIN_WINDOW_SECS: u64 = 900;
pub const MAX_WINDOW_SECS: u64 = 604_800;
const MIN_VOL_BPS: u16 = 4_000;
const MAX_VOL_BPS: u16 = 20_000;
const MIN_MARGIN_BPS: u16 = 1_000;
const MAX_MARGIN_BPS: u16 = 5_000;
const MAX_PAYOUT: u64 = 1_000_000_000;
const MIN_PREMIUM: u64 = 100_000;

const LN_2_Q64: u128 = 0xB172_17F7_D1CF_79AB;
const INV_SQRT_2_Q64: u128 = 13_043_817_825_332_782_212;
const AS_P_Q64: i128 = (327_591_100_i128 * Q64 as i128) / 1_000_000_000;
const AS_A1_Q64: i128 = (254_829_592_i128 * Q64 as i128) / 1_000_000_000;
const AS_A2_Q64: i128 = (-284_496_736_i128 * Q64 as i128) / 1_000_000_000;
const AS_A3_Q64: i128 = (1_421_413_741_i128 * Q64 as i128) / 1_000_000_000;
const AS_A4_Q64: i128 = (-1_453_152_027_i128 * Q64 as i128) / 1_000_000_000;
const AS_A5_Q64: i128 = (1_061_405_429_i128 * Q64 as i128) / 1_000_000_000;

/// Inputs shared with the premium-vector schema and TypeScript formula.
pub struct PremiumInput {
    pub spot: u64,
    pub limit: u64,
    pub min_window_secs: u64,
    pub window_secs: u64,
    pub payout: u64,
    pub vol_bps: u16,
    pub margin_bps: u16,
}

/// Calculate a cover premium in aUSDC base units. Invalid protocol inputs return `None`.
pub fn calculate_premium(input: PremiumInput) -> Option<u64> {
    let PremiumInput {
        spot,
        limit,
        min_window_secs,
        window_secs,
        payout,
        vol_bps,
        margin_bps,
    } = input;
    if spot == 0
        || limit == 0
        || !(min_window_secs..=MAX_WINDOW_SECS).contains(&window_secs)
        || payout > MAX_PAYOUT
        || !(MIN_VOL_BPS..=MAX_VOL_BPS).contains(&vol_bps)
        || !(MIN_MARGIN_BPS..=MAX_MARGIN_BPS).contains(&margin_bps)
    {
        return None;
    }

    let log_distance = ln_ratio_q64(spot, limit)?;
    let year_fraction = (u128::from(window_secs) * Q64) / SECONDS_PER_YEAR;
    let sqrt_year_fraction = integer_sqrt(year_fraction.checked_mul(Q64)?);
    let volatility = (u128::from(vol_bps) * Q64) / 10_000;
    let denominator = mul_q64(volatility, sqrt_year_fraction)?;
    let d = div_q64(log_distance, denominator)?;
    let touch_probability = normal_tail_q64(d)?;

    let margin_factor = 10_000_u128.checked_add(u128::from(margin_bps))?;
    let numerator = touch_probability
        .checked_mul(u128::from(payout))?
        .checked_mul(margin_factor)?;
    let divisor = Q64.checked_mul(10_000)?;
    let raw_premium = numerator.checked_add(divisor - 1)? / divisor;
    let premium = u64::try_from(raw_premium).ok()?;

    Some(premium.max(MIN_PREMIUM))
}

fn ln_ratio_q64(numerator: u64, denominator: u64) -> Option<u128> {
    let (larger, smaller) = if numerator >= denominator {
        (numerator, denominator)
    } else {
        (denominator, numerator)
    };
    let mut ratio = (u128::from(larger) * Q64) / u128::from(smaller);
    let mut exponent = 0_u32;
    while ratio >= 2 * Q64 {
        ratio >>= 1;
        exponent += 1;
    }

    let z = div_q64(ratio - Q64, ratio + Q64)?;
    let z_squared = mul_q64(z, z)?;
    let mut term = z;
    let mut sum = 0_u128;
    for index in 0..24_u128 {
        let odd = 2 * index + 1;
        sum = sum.checked_add(term / odd)?;
        term = mul_q64(term, z_squared)?;
        if term == 0 {
            break;
        }
    }

    (2 * sum).checked_add(u128::from(exponent).checked_mul(LN_2_Q64)?)
}

fn normal_tail_q64(d: u128) -> Option<u128> {
    if d == 0 {
        return Some(Q64);
    }
    if d >= 8 * Q64 {
        return Some(0);
    }

    let x = mul_q64(d, INV_SQRT_2_Q64)?;
    let x_squared = mul_q64(x, x)?;
    let exponential = exp_negative_q64(x_squared)?;
    let p_times_x = mul_i128_q64(AS_P_Q64, x)?;
    let denominator = u128::try_from(i128::try_from(Q64).ok()?.checked_add(p_times_x)?).ok()?;
    let t = div_q64(Q64, denominator)?;

    let mut polynomial = mul_i128_q64(AS_A5_Q64, t)?.checked_add(AS_A4_Q64)?;
    polynomial = mul_i128_q64(polynomial, t)?.checked_add(AS_A3_Q64)?;
    polynomial = mul_i128_q64(polynomial, t)?.checked_add(AS_A2_Q64)?;
    polynomial = mul_i128_q64(polynomial, t)?.checked_add(AS_A1_Q64)?;

    let erf = mul_i128_q64(polynomial, t)?;
    let erf = u128::try_from(erf).ok()?;
    if erf >= Q64 {
        return Some(0);
    }
    let erf_exp = mul_q64(erf, exponential)?;
    Some(erf_exp.min(Q64))
}

fn exp_negative_q64(value: u128) -> Option<u128> {
    let reduced = value / 256;
    let mut term = Q64;
    let mut sum = i128::try_from(Q64).ok()?;
    for index in 1..=16_i128 {
        term = mul_q64(term, reduced)?;
        term /= u128::try_from(index).ok()?;
        let signed_term = i128::try_from(term).ok()?;
        if index % 2 == 0 {
            sum = sum.checked_add(signed_term)?;
        } else {
            sum = sum.checked_sub(signed_term)?;
        }
    }

    let mut result = u128::try_from(sum).ok()?;
    for _ in 0..8 {
        result = mul_q64(result, result)?;
    }
    Some(result)
}

fn mul_q64(left: u128, right: u128) -> Option<u128> {
    let left_whole = left >> 64;
    let right_whole = right >> 64;
    let left_fraction = left & Q64_MASK;
    let right_fraction = right & Q64_MASK;
    let whole = left_whole.checked_mul(right_whole)?.checked_mul(Q64)?;
    let cross = left_whole
        .checked_mul(right_fraction)?
        .checked_add(left_fraction.checked_mul(right_whole)?)?;
    let fraction = left_fraction.checked_mul(right_fraction)? >> 64;
    whole.checked_add(cross)?.checked_add(fraction)
}

fn mul_i128_q64(left: i128, right: u128) -> Option<i128> {
    let product = mul_q64(left.unsigned_abs(), right)?;
    let product = i128::try_from(product).ok()?;
    if left.is_negative() {
        product.checked_neg()
    } else {
        Some(product)
    }
}

fn div_q64(numerator: u128, denominator: u128) -> Option<u128> {
    if denominator == 0 {
        return None;
    }
    let whole = numerator / denominator;
    let remainder = numerator % denominator;
    let scaled_remainder = match remainder.checked_mul(Q64) {
        Some(value) => value / denominator,
        None => fraction_q64(remainder, denominator),
    };
    whole.checked_mul(Q64)?.checked_add(scaled_remainder)
}

fn fraction_q64(mut remainder: u128, denominator: u128) -> u128 {
    let mut fraction = 0_u128;
    for _ in 0..64 {
        fraction <<= 1;
        if remainder >= denominator - remainder {
            remainder -= denominator - remainder;
            fraction |= 1;
        } else {
            remainder *= 2;
        }
    }
    fraction
}

fn integer_sqrt(value: u128) -> u128 {
    if value < 2 {
        return value;
    }
    let bit_length = 128 - value.leading_zeros();
    let mut root = 1_u128 << bit_length.div_ceil(2);
    loop {
        let next = (root + value / root) / 2;
        if next >= root {
            return root;
        }
        root = next;
    }
}

#[cfg(test)]
mod tests {
    use super::{calculate_premium, PremiumInput, MIN_PREMIUM};

    fn demo_input(window_secs: u64) -> PremiumInput {
        PremiumInput {
            spot: 7_082_000_000,
            limit: 6_900_000_000,
            min_window_secs: 300,
            window_secs,
            payout: 100_000_000,
            vol_bps: 10_000,
            margin_bps: 2_500,
        }
    }

    #[test]
    fn five_minute_demo_window_prices_with_minimum_premium() {
        let premium = calculate_premium(demo_input(300)).expect("300-second demo cover prices");
        assert!(premium >= MIN_PREMIUM);
    }

    #[test]
    fn demo_window_below_five_minutes_is_rejected() {
        assert_eq!(calculate_premium(demo_input(299)), None);
    }
}
