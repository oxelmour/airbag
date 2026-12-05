import { render } from "svelte/server";
import { describe, expect, it } from "vitest";
import CoverCard from "./CoverCard.svelte";
import type { Cover } from "./data";
import { checkPosition } from "./position-check";

const base: Cover = {
  address: "6NTsnjhGv15v73ZmFnCEFNd763nszNEHMgGraycbh3kM",
  owner: "3fFkxEvGUMBQs9G56AYpmf3yWgiNGAyfubfaAywazAvf",
  vault: "BLyhdHR59a8pe2jrqsn9aWgS9k4pukvzB94AwrA8eKuV",
  assetId: 0,
  asset: "SOL",
  side: "long",
  limit: 5_065_000_000n,
  payout: 12_000_000n,
  premium: 380_000n,
  startTs: 1_000n,
  expiryTs: 90_000n,
  onChainState: 0,
  touched: false,
  state: "active",
  currentPrice: 5_569_000_000n,
  currentPriceTs: 990,
  distanceBps: 995,
  distanceMeter: 0.005,
};

const html = (cover: Cover) => render(CoverCard, { props: { cover, now: 940 } }).body;

describe("cover card meter", () => {
  it("offers Re-cover only on a warning and retains the existing cover limit", () => {
    const body = render(CoverCard, {
      props: {
        cover: base,
        now: 940,
        positionCheck: { kind: "warning", href: "/app/protect?wallet=test" },
      },
    }).body;
    expect(body).toContain("Liquidation price moved past");
    expect(body).toContain("Re-cover");
    expect(body).toContain("/app/protect?wallet=test");
    expect(body).toContain("existing cover stays unchanged");
    expect(base.limit).toBe(5_065_000_000n);
  });
  it("shows unavailable without a false warning or Re-cover action", () => {
    const body = render(CoverCard, {
      props: {
        cover: base,
        now: 940,
        positionCheck: { kind: "unavailable", href: "/app/protect" },
      },
    }).body;
    expect(body).toContain("Position check unavailable");
    expect(body).not.toContain("Re-cover");
    expect(body).not.toContain("Liquidation price moved past");
  });
  it("shows unavailable when the linked position is missing, without a false warning or Re-cover action", () => {
    const check = checkPosition(
      { wallet: base.owner, venue: "pacifica", asset: base.asset, side: base.side },
      base.limit,
      { positions: [], errors: [] }
    );
    const body = render(CoverCard, {
      props: {
        cover: base,
        now: 940,
        positionCheck: { ...check, href: "/app/protect" },
      },
    }).body;
    expect(body).toContain("Position check unavailable");
    expect(body).not.toContain("Re-cover");
    expect(body).not.toContain("Liquidation price moved past");
  });
  it("shows the distance meter on a pending cover, marked as not active yet", () => {
    const body = html({ ...base, state: "pending" });
    expect(body).toContain('role="meter"');
    expect(body).toContain("(not active yet)");
    expect(body).toContain("9.95% from limit");
    expect(body).toContain("Starts in");
  });

  it("shows the meter on active covers without the pending label", () => {
    const body = html(base);
    expect(body).toContain('role="meter"');
    expect(body).not.toContain("not active yet");
  });

  it("says the meter is paused when a pending cover has no price yet", () => {
    const { currentPrice, distanceBps, distanceMeter, currentPriceTs, ...noPrice } = base;
    const body = html({ ...noPrice, state: "pending" });
    expect(body).not.toContain('role="meter"');
    expect(body).toContain("distance meter is paused");
  });

  it("has no meter once a cover is settled", () => {
    expect(html({ ...base, state: "paid" })).not.toContain('role="meter"');
    expect(html({ ...base, state: "expired" })).not.toContain('role="meter"');
  });
});
