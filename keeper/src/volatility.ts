const MINUTES_PER_YEAR = 525_600;
const MIN_VOLATILITY_BPS = 4_000;
const MAX_VOLATILITY_BPS = 20_000;
const VOLATILITY_CHANGE_THRESHOLD_BPS = 500;

/** Annualized population standard deviation of one-minute log returns, in basis points. */
export function realizedVol(samples: readonly number[]): number {
  if (samples.length < 2 || samples.some((price) => !Number.isFinite(price) || price <= 0)) {
    throw new RangeError("samples must contain at least two finite positive prices");
  }

  const returns = samples.slice(1).map((price, index) => Math.log(price / samples[index]!));
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / returns.length;

  return Math.round(Math.sqrt(variance * MINUTES_PER_YEAR) * 10_000);
}

/** Return a keeper update in basis points only when the clamped change exceeds 500 bps. */
export function nextVolatility(current: number, realized: number): number | null {
  const next = Math.round(Math.min(MAX_VOLATILITY_BPS, Math.max(MIN_VOLATILITY_BPS, realized)));
  return Math.abs(next - current) > VOLATILITY_CHANGE_THRESHOLD_BPS ? next : null;
}
