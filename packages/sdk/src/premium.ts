import type { PositionSide } from "./positions.js";

const Q64 = 1n << 64n;
const U64_MAX = (1n << 64n) - 1n;
const LN_2_Q64 = 0xb17217f7d1cf79abn;
const INV_SQRT_2_Q64 = 13_043_817_825_332_782_212n;
const AS_P_Q64 = (327_591_100n * Q64) / 1_000_000_000n;
const AS_A1_Q64 = (254_829_592n * Q64) / 1_000_000_000n;
const AS_A2_Q64 = (-284_496_736n * Q64) / 1_000_000_000n;
const AS_A3_Q64 = (1_421_413_741n * Q64) / 1_000_000_000n;
const AS_A4_Q64 = (-1_453_152_027n * Q64) / 1_000_000_000n;
const AS_A5_Q64 = (1_061_405_429n * Q64) / 1_000_000_000n;

export interface QuotePremiumInput {
  /** Oracle price in USD x 1e8. Numbers must be safe integers. */
  spot: bigint | number;
  /** Cover limit in USD x 1e8, at least 1% from spot on the covered side. */
  limit: bigint | number;
  side: PositionSide;
  /** 900–604,800 seconds for real assets; exactly 300 seconds for demo. */
  windowSecs: number;
  /** aUSDC base units (6 decimals), up to 1,000,000,000. */
  payout: bigint | number;
  /** Annual volatility, 4,000–20,000 bps. */
  volBps: number;
  /** Premium margin, 1,000–5,000 bps. */
  marginBps: number;
  /** Premium floor in base units. Defaults to 100,000 (0.10 aUSDC). */
  minPremium?: bigint | number;
  /** Select the fixed demo window; defaults to false. */
  isDemo?: boolean;
}

export interface PremiumQuote {
  premium: bigint;
  /** Touch probability in whole basis points, rounded down. */
  probabilityBps: number;
}

/**
 * Preview a premium using the Q64.64 algorithm in programs/airbag/src/premium.rs.
 * Throws RangeError for invalid cover parameters. Premiums round up to base units.
 */
export function quotePremium(input: QuotePremiumInput): PremiumQuote {
  const spot = u64(input.spot, "spot", 1n);
  const limit = u64(input.limit, "limit", 1n);
  const payout = u64(input.payout, "payout", 1n, 1_000_000_000n);
  const minPremium = u64(input.minPremium ?? 100_000n, "minPremium");
  validateSide(input.side);
  integerInRange(
    input.windowSecs,
    input.isDemo ? 300 : 900,
    input.isDemo ? 300 : 604_800,
    "windowSecs"
  );
  integerInRange(input.volBps, 4_000, 20_000, "volBps");
  integerInRange(input.marginBps, 1_000, 5_000, "marginBps");
  const distance = input.side === "long" ? spot - limit : limit - spot;
  if (distance * 10_000n < spot * 100n) {
    throw new RangeError("limit must be at least 1% from spot on the covered side");
  }

  const logDistance = lnRatioQ64(spot, limit);
  const yearFraction = (BigInt(input.windowSecs) * Q64) / 31_536_000n;
  const sqrtYearFraction = integerSqrt(yearFraction * Q64);
  const volatility = (BigInt(input.volBps) * Q64) / 10_000n;
  const d = divQ64(logDistance, mulQ64(volatility, sqrtYearFraction));
  const probability = normalTailQ64(d);
  const numerator = probability * payout * (10_000n + BigInt(input.marginBps));
  const divisor = Q64 * 10_000n;
  const rawPremium = (numerator + divisor - 1n) / divisor;
  return {
    premium: rawPremium > minPremium ? rawPremium : minPremium,
    probabilityBps: Number((probability * 10_000n) / Q64),
  };
}

/**
 * Move liquidation price 0.5% toward spot (up for long, down for short).
 * Number prices may be fractional USD; bigint prices retain their scale and round down.
 */
export function defaultLimit(liqPrice: number, side: PositionSide): number;
export function defaultLimit(liqPrice: bigint, side: PositionSide): bigint;
export function defaultLimit(liqPrice: bigint | number, side: PositionSide): bigint | number;
export function defaultLimit(liqPrice: bigint | number, side: PositionSide): bigint | number {
  validatePrice(liqPrice);
  validateSide(side);
  const factor = side === "long" ? 10_050 : 9_950;
  return typeof liqPrice === "bigint"
    ? u64((liqPrice * BigInt(factor)) / 10_000n, "default limit", 1n)
    : (liqPrice * factor) / 10_000;
}

/**
 * Distance from spot to the covered side in bps, including fractional bps.
 * Both prices must use the same type and scale. A crossed limit returns a negative distance.
 * Floating point is used only for this display helper, never for premium pricing.
 */
export function distanceBps(
  spot: bigint | number,
  limit: bigint | number,
  side: PositionSide
): number {
  validatePrice(spot);
  validatePrice(limit);
  validateSide(side);
  if (typeof spot === "bigint" && typeof limit === "bigint") {
    const distance = side === "long" ? spot - limit : limit - spot;
    return Number(distance * 10_000n) / Number(spot);
  }
  if (typeof spot === "number" && typeof limit === "number") {
    const distance = side === "long" ? spot - limit : limit - spot;
    return (distance / spot) * 10_000;
  }
  throw new RangeError("spot and limit must use the same price type and scale");
}

function validatePrice(price: bigint | number): void {
  if (typeof price === "bigint") {
    u64(price, "price", 1n);
  } else if (!Number.isFinite(price) || price <= 0) {
    throw new RangeError("price must be positive and finite");
  }
}

function u64(value: bigint | number, name: string, min = 0n, max = U64_MAX): bigint {
  if (typeof value === "number" && !Number.isSafeInteger(value)) {
    throw new RangeError(`${name} must be a safe integer or bigint`);
  }
  const result = BigInt(value);
  if (result < min || result > max) {
    throw new RangeError(`${name} must be between ${min} and ${max}`);
  }
  return result;
}

function integerInRange(value: number, min: number, max: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer between ${min} and ${max}`);
  }
}

function validateSide(side: PositionSide): void {
  if (side !== "long" && side !== "short") {
    throw new RangeError("side must be long or short");
  }
}

// BigInt division truncates toward zero, including signed polynomial terms,
// matching Rust's mul_i128_q64. Do not use a right shift for negative products.
function mulQ64(left: bigint, right: bigint): bigint {
  return (left * right) / Q64;
}

function divQ64(numerator: bigint, denominator: bigint): bigint {
  return (numerator * Q64) / denominator;
}

function lnRatioQ64(numerator: bigint, denominator: bigint): bigint {
  const [larger, smaller] =
    numerator >= denominator ? [numerator, denominator] : [denominator, numerator];
  let ratio = (larger * Q64) / smaller;
  let exponent = 0n;
  while (ratio >= 2n * Q64) {
    ratio >>= 1n;
    exponent += 1n;
  }
  const z = divQ64(ratio - Q64, ratio + Q64);
  const zSquared = mulQ64(z, z);
  let term = z;
  let sum = 0n;
  for (let index = 0n; index < 24n; index++) {
    sum += term / (2n * index + 1n);
    term = mulQ64(term, zSquared);
    if (term === 0n) break;
  }
  return 2n * sum + exponent * LN_2_Q64;
}

// Abramowitz–Stegun 7.1.26: directly evaluates 2 * (1 - Phi(d)).
function normalTailQ64(d: bigint): bigint {
  if (d === 0n) return Q64;
  if (d >= 8n * Q64) return 0n;
  const x = mulQ64(d, INV_SQRT_2_Q64);
  const exponential = expNegativeQ64(mulQ64(x, x));
  const t = divQ64(Q64, Q64 + mulQ64(AS_P_Q64, x));
  let polynomial = mulQ64(AS_A5_Q64, t) + AS_A4_Q64;
  polynomial = mulQ64(polynomial, t) + AS_A3_Q64;
  polynomial = mulQ64(polynomial, t) + AS_A2_Q64;
  polynomial = mulQ64(polynomial, t) + AS_A1_Q64;
  const erf = mulQ64(polynomial, t);
  if (erf >= Q64) return 0n;
  const probability = mulQ64(erf, exponential);
  return probability < Q64 ? probability : Q64;
}

function expNegativeQ64(value: bigint): bigint {
  const reduced = value / 256n;
  let term = Q64;
  let sum = Q64;
  for (let index = 1n; index <= 16n; index++) {
    term = mulQ64(term, reduced) / index;
    sum += index % 2n === 0n ? term : -term;
  }
  for (let index = 0; index < 8; index++) sum = mulQ64(sum, sum);
  return sum;
}

function integerSqrt(value: bigint): bigint {
  if (value < 2n) return value;
  const bitLength = value.toString(2).length;
  let root = 1n << BigInt(Math.ceil(bitLength / 2));
  for (;;) {
    const next = (root + value / root) / 2n;
    if (next >= root) return root;
    root = next;
  }
}
