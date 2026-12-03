import { defaultLimit, distanceBps, quotePremium, type PositionSide } from "@airbag/sdk";

export const WINDOWS = [
  { value: "900", label: "15M" },
  { value: "3600", label: "1H" },
  { value: "14400", label: "4H" },
  { value: "86400", label: "24H" },
  { value: "259200", label: "3D" },
  { value: "604800", label: "7D" },
];

// docs/airbag-decisions.md; volatility starts at Config.vol_min_bps in add_asset.
export const DEFAULT_PARAMETERS = {
  volBps: 4_000,
  marginBps: 2_500,
  minDistanceBps: 100,
  maxStalenessSecs: 120,
  activationDelaySecs: 120,
  minPremium: 100_000n,
  maxPayout: 1_000_000_000n,
  minWindowSecs: 900,
  maxWindowSecs: 604_800,
  demoWindowSecs: 300,
  exposureCapBps: 2_500,
  paused: false,
};

export type Parameters = typeof DEFAULT_PARAMETERS;

export function manualPosition(
  entry: number | undefined,
  leverage: number | undefined,
  side: PositionSide
) {
  if (
    !entry ||
    !leverage ||
    !Number.isFinite(entry) ||
    !Number.isFinite(leverage) ||
    entry <= 0 ||
    leverage <= 1
  ) {
    return null;
  }
  const liquidation = entry * (side === "long" ? 1 - 1 / leverage : 1 + 1 / leverage);
  return { liquidation, limit: defaultLimit(liquidation, side) };
}

export function priceUnits(value: number): bigint {
  const scaled = Math.round(value * 1e8);
  if (!Number.isSafeInteger(scaled) || scaled <= 0)
    throw new RangeError("Enter a positive price with up to 8 decimals.");
  return BigInt(scaled);
}

export type PreviewInput = {
  spot?: bigint;
  limit?: number;
  side: PositionSide;
  windowSecs: number;
  payout: number;
  margin?: number;
  isDemo: boolean;
  parameters: Parameters;
  capacity?: { vaultValue: bigint; locked: bigint; assetSideLocked: bigint };
};

export function previewProtection(input: PreviewInput) {
  const { spot, limit, side, windowSecs, payout, margin, isDemo, parameters: p, capacity } = input;
  const errors: { code: string; message: string }[] = [];
  let boundary: bigint | undefined;
  try {
    boundary = priceUnits(limit ?? 0);
  } catch {
    errors.push({
      code: "InvalidLimit",
      message: "Enter a positive limit price (up to 8 decimals).",
    });
  }
  if (!spot)
    errors.push({
      code: "StalePrice",
      message: "Waiting for a fresh oracle price. Feeds must be no more than 120 seconds old.",
    });
  if (spot && boundary) {
    const distance = side === "long" ? spot - boundary : boundary - spot;
    if (distance <= 0n)
      errors.push({
        code: "LimitWrongSide",
        message: `A ${side} limit must be ${side === "long" ? "below" : "above"} the current price.`,
      });
    else if (distance * 10_000n < spot * BigInt(p.minDistanceBps))
      errors.push({
        code: "LimitTooClose",
        message: `Limit must be at least ${p.minDistanceBps / 100}% from the current price.`,
      });
  }
  const amount = Number.isFinite(payout) ? Math.round(payout * 1e6) : 0;
  const payoutUnits = BigInt(Number.isSafeInteger(amount) ? Math.max(0, amount) : 0);
  if (payoutUnits === 0n)
    errors.push({
      code: "PayoutZero",
      message: "Choose a payout greater than zero to see a quote.",
    });
  if (
    payoutUnits > p.maxPayout ||
    payoutUnits > 1_000_000_000n ||
    margin === undefined ||
    !Number.isFinite(margin) ||
    margin <= 0 ||
    payout > margin
  )
    errors.push({
      code: "PayoutTooLarge",
      message: "Payout cannot exceed your margin or 1,000 aUSDC.",
    });
  if (
    !Number.isInteger(windowSecs) ||
    (isDemo
      ? windowSecs !== p.demoWindowSecs
      : windowSecs < p.minWindowSecs || windowSecs > p.maxWindowSecs)
  )
    errors.push({
      code: "WindowOutOfRange",
      message: isDemo
        ? "DEMO-SOL uses a fixed 5-minute window."
        : "Choose a window from 15 minutes to 7 days.",
    });
  if (p.paused)
    errors.push({ code: "Paused", message: "Cover purchases are paused by the program." });
  if (capacity) {
    if (
      capacity.assetSideLocked + payoutUnits >
      (capacity.vaultValue * BigInt(p.exposureCapBps)) / 10_000n
    )
      errors.push({
        code: "ExposureCapExceeded",
        message: "This asset and side have reached the vault exposure cap. Try a smaller payout.",
      });
    if (capacity.locked + payoutUnits > capacity.vaultValue)
      errors.push({
        code: "VaultInsolvent",
        message: "The vault does not have enough unlocked funds for this payout.",
      });
  }
  const distance = spot && boundary ? distanceBps(spot, boundary, side) : undefined;
  if (errors.length || !spot || !boundary) return { errors, distance, quote: null };
  try {
    return {
      errors,
      distance,
      quote: quotePremium({
        spot,
        limit: boundary,
        side,
        windowSecs,
        payout: payoutUnits,
        volBps: p.volBps,
        marginBps: p.marginBps,
        minPremium: p.minPremium,
        isDemo,
      }),
    };
  } catch {
    return {
      errors: [
        {
          code: "InvalidArgument",
          message: "These parameters cannot be quoted. Check the position and limit.",
        },
      ],
      distance,
      quote: null,
    };
  }
}

export function money(units: bigint): string {
  return (Number(units) / 1e6).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  });
}

export function usd(value: number | undefined): string {
  return value !== undefined && Number.isFinite(value)
    ? value.toLocaleString("en-US", {
        style: "currency",
        currency: "USD",
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    : "—";
}
