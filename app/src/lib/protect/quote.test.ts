import { describe, expect, it } from "vitest";
import vectors from "../../../../packages/sdk/src/golden-vectors.json";
import { DEFAULT_PARAMETERS, manualPosition, money, previewProtection, priceUnits } from "./quote";

const base = {
  spot: 15_000_000_000n,
  limit: 145,
  side: "long" as const,
  windowSecs: 86_400,
  payout: 60,
  margin: 100,
  isDemo: false,
  parameters: { ...DEFAULT_PARAMETERS, volBps: 10_000 },
};

describe("Protect premium preview", () => {
  it.each(vectors.vectors)("matches the shared golden vector $id", (vector) => {
    const result = previewProtection({
      ...base,
      spot: BigInt(vector.spot),
      limit: vector.limit / 1e8,
      side: vector.side as "long" | "short",
      windowSecs: vector.window_secs,
      payout: vector.payout / 1e6,
      margin: 1_000,
      parameters: { ...DEFAULT_PARAMETERS, volBps: vector.vol_bps, marginBps: vector.margin_bps },
    });
    expect(result.errors).toEqual([]);
    expect(result.quote).not.toBeNull();
    expect(Math.abs(Number(result.quote!.premium) - vector.premium)).toBeLessThanOrEqual(10_000);
  });

  it("recomputes immediately for limit, window, payout, volatility and Config margin", () => {
    const premium = (override: Partial<typeof base>) =>
      previewProtection({ ...base, ...override }).quote!.premium;
    const original = premium({});
    expect(premium({ limit: 147 })).toBeGreaterThan(original);
    expect(premium({ windowSecs: 604_800 })).toBeGreaterThan(original);
    expect(premium({ payout: 80 })).toBeGreaterThan(original);
    expect(premium({ parameters: { ...base.parameters, volBps: 15_000 } })).toBeGreaterThan(
      original
    );
    expect(premium({ parameters: { ...base.parameters, marginBps: 5_000 } })).toBeGreaterThan(
      original
    );
  });

  it("uses the isolated formula and SDK default limit on either side", () => {
    expect(manualPosition(150, 10, "long")).toEqual({ liquidation: 135, limit: 135.675 });
    const short = manualPosition(150, 10, "short")!;
    expect(short.liquidation).toBeCloseTo(165);
    expect(short.limit).toBeCloseTo(164.175);
    expect(manualPosition(undefined, 10, "long")).toBeNull();
    expect(manualPosition(150, 1, "long")).toBeNull();
    expect(manualPosition(Infinity, 10, "long")).toBeNull();
  });

  it.each([
    [{ limit: 151 }, "LimitWrongSide"],
    [{ side: "short", limit: 149 }, "LimitWrongSide"],
    [{ limit: 148.50000001 }, "LimitTooClose"],
    [{ payout: 0 }, "PayoutZero"],
    [{ payout: 101 }, "PayoutTooLarge"],
    [{ payout: 1_001, margin: 2_000 }, "PayoutTooLarge"],
    [{ windowSecs: 300 }, "WindowOutOfRange"],
    [{ isDemo: true, windowSecs: 900 }, "WindowOutOfRange"],
    [{ spot: undefined }, "StalePrice"],
    [{ limit: 0 }, "InvalidLimit"],
  ] as const)("rejects invalid inputs: %j", (override, code) => {
    const result = previewProtection({ ...base, ...override });
    expect(result.quote).toBeNull();
    expect(result.errors.map((e) => e.code)).toContain(code);
  });

  it("accepts the exact 1% boundary and the 5-minute demo", () => {
    expect(previewProtection({ ...base, limit: 148.5 }).errors).toEqual([]);
    expect(previewProtection({ ...base, isDemo: true, windowSecs: 300 }).errors).toEqual([]);
  });

  it("mirrors the exposure cap and unlocked vault checks", () => {
    const result = previewProtection({
      ...base,
      capacity: { vaultValue: 100_000_000n, locked: 90_000_000n, assetSideLocked: 20_000_000n },
    });
    expect(result.errors.map((e) => e.code)).toEqual(["ExposureCapExceeded", "VaultInsolvent"]);
    expect(
      previewProtection({ ...base, parameters: { ...base.parameters, paused: true } }).errors[0]
        .code
    ).toBe("Paused");
  });

  it("keeps price and aUSDC precision at the SDK boundary", () => {
    expect(priceUnits(136.59000001)).toBe(13_659_000_001n);
    expect(() => priceUnits(Infinity)).toThrow();
    expect(money(4_123_456n)).toBe("4.123456");
    expect(money(-1_000n)).toBe("-0.001");
  });
});
