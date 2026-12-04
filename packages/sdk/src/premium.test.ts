import { describe, expect, it } from "vitest";
import doc from "./golden-vectors.json";
import { defaultLimit, distanceBps, quotePremium } from "./index.js";
import type { QuotePremiumInput } from "./index.js";

const vector = doc.vectors[0];
const input: QuotePremiumInput = {
  spot: vector.spot,
  limit: vector.limit,
  side: "long",
  windowSecs: vector.window_secs,
  payout: vector.payout,
  volBps: vector.vol_bps,
  marginBps: vector.margin_bps,
};

describe("quotePremium", () => {
  it.each(doc.vectors)("matches the shared golden premium: $id", (vector) => {
    const { premium, probabilityBps } = quotePremium({
      spot: BigInt(vector.spot),
      limit: BigInt(vector.limit),
      side: vector.side as "long" | "short",
      windowSecs: vector.window_secs,
      payout: BigInt(vector.payout),
      volBps: vector.vol_bps,
      marginBps: vector.margin_bps,
    });
    const difference = premium - BigInt(vector.premium);
    expect(difference < 0n ? -difference : difference).toBeLessThanOrEqual(10_000n);
    expect(probabilityBps).toBeGreaterThanOrEqual(0);
    expect(probabilityBps).toBeLessThanOrEqual(10_000);
    expect(Math.abs(probabilityBps - vector.probability * 10_000)).toBeLessThanOrEqual(1);
  });

  it("applies the default or caller-supplied minimum in base units", () => {
    expect(quotePremium(input).premium).toBe(100_000n);
    expect(quotePremium({ ...input, minPremium: 250_000n }).premium).toBe(250_000n);
    expect(quotePremium({ ...input, minPremium: 50_000 }).premium).toBe(50_000n);
  });

  it("accepts the demo minimum and real-asset window endpoints", () => {
    for (const options of [
      { windowSecs: 300, isDemo: true },
      { windowSecs: 900 },
      { windowSecs: 604_800 },
    ]) {
      expect(quotePremium({ ...input, ...options }).premium).toBeGreaterThanOrEqual(100_000n);
    }
  });

  it.each([
    { windowSecs: 301, isDemo: true },
    { windowSecs: 900, isDemo: true },
    { windowSecs: 899 },
    { windowSecs: 604_801 },
    { windowSecs: 299, isDemo: true },
    { windowSecs: 604_801, isDemo: true },
    { windowSecs: 900.5 },
    { volBps: 3_999 },
    { volBps: 20_001 },
    { volBps: NaN },
    { marginBps: 999 },
    { marginBps: 5_001 },
    { marginBps: 2_500.5 },
    { payout: 0n },
    { payout: -1n },
    { payout: 1_000_000_001n },
    { spot: 0n },
    { limit: 0n },
    { spot: 1n << 64n },
    { limit: 1n << 64n },
    { spot: Number.MAX_SAFE_INTEGER + 1 },
    { limit: Infinity },
    { minPremium: -1n },
    { minPremium: 1n << 64n },
    { limit: input.spot },
    { limit: input.spot, side: "short" as const },
    { limit: vector.spot + 1 },
    { side: "short" as const },
    { limit: vector.spot - 1 },
    { side: "short" as const, limit: vector.spot + 1 },
  ])("rejects invalid cover parameters: %o", (invalid) => {
    expect(() => quotePremium({ ...input, ...invalid })).toThrow(RangeError);
  });
});

describe("defaultLimit", () => {
  it.each([
    ["long", 100.5, 10_050_000_000n],
    ["short", 99.5, 9_950_000_000n],
  ] as const)("moves the %s liquidation price 0.5% toward spot", (side, usd, scaled) => {
    expect(defaultLimit(100, side)).toBe(usd);
    expect(defaultLimit(10_000_000_000n, side)).toBe(scaled);
  });

  it("retains fractional USD prices and floors integer oracle prices", () => {
    expect(defaultLimit(0.5, "long")).toBe(0.5025);
    expect(defaultLimit(101n, "long")).toBe(101n);
    expect(defaultLimit(101n, "short")).toBe(100n);
  });
});

describe("distanceBps", () => {
  it.each([
    ["long", 135, 13_500_000_000n],
    ["short", 165, 16_500_000_000n],
  ] as const)("returns the %s distance from spot in bps", (side, usd, scaled) => {
    expect(distanceBps(150, usd, side)).toBe(1_000);
    expect(distanceBps(15_000_000_000n, scaled, side)).toBe(1_000);
  });

  it("preserves fractional bps and reports crossed limits as negative", () => {
    expect(distanceBps(100, 99.995, "long")).toBeCloseTo(0.5);
    expect(distanceBps(10_000n, 10_001n, "short")).toBe(1);
    expect(distanceBps(100, 110, "long")).toBe(-1_000);
    expect(distanceBps(100n, 90n, "short")).toBe(-1_000);
    expect(distanceBps(100, 100, "long")).toBe(0);
  });

  it.each([0, -1, NaN, Infinity, 0n, -1n])("rejects invalid prices: %s", (price) => {
    expect(() => defaultLimit(price, "long")).toThrow(RangeError);
    expect(() => distanceBps(price, price, "short")).toThrow(RangeError);
  });
});
