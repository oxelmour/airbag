import { describe, expect, it } from "vitest";
import { quotePremium } from "@airbag/sdk";
import { buildMarketRow } from "./live";
import { DEFAULT_PARAMETERS } from "$lib/protect/quote";

import { formatBaseUnits } from "$lib/solana/balances";
const money = (value: bigint) => formatBaseUnits(value, 6, 2);

const prices = [
  { source: "Pyth" as const, value: 15000000000n, publishTime: 950 },
  { source: "Chainlink" as const, value: 5700000000n, publishTime: 990 },
];
const snapshot = {
  prices,
  parameters: { ...DEFAULT_PARAMETERS, volBps: 8000 },
  volatilityOnChain: true,
};

describe("live landing market row", () => {
  it("uses the freshest valid feed and on-chain volatility for a 24h long quote", () => {
    const row = buildMarketRow("SOL", snapshot, 1000);
    expect(row.price).toBe("$57.00");
    expect(row.limit).toBe("$54.15");
    expect(row.status).toBe("Live");
    expect(row.premium).toBe(
      money(
        quotePremium({
          spot: 5700000000n,
          limit: 5415000000n,
          side: "long",
          windowSecs: 86400,
          payout: 100000000n,
          volBps: 8000,
          marginBps: 2500,
        }).premium
      )
    );
    expect(
      buildMarketRow(
        "SOL",
        { ...snapshot, parameters: { ...snapshot.parameters, volBps: 20000 } },
        1000
      ).premium
    ).not.toBe(row.premium);
  });
  it("shows Stale instead of numbers when all feeds are over 120 seconds old", () => {
    const row = buildMarketRow("SOL", snapshot, 1111);
    expect(row).toMatchObject({ price: "Stale", limit: "—", premium: "—", status: "Stale" });
  });
  it("keeps a price exactly 120 seconds old and ignores future prices", () => {
    expect(buildMarketRow("SOL", snapshot, 1110).price).toBe("$57.00");
    expect(buildMarketRow("SOL", snapshot, 960).price).toBe("$150.00");
  });
  it("shows a neutral loading state before data arrives", () => {
    expect(buildMarketRow("SOL", undefined, 1000)).toMatchObject({
      price: "—",
      limit: "—",
      premium: "—",
      status: "Loading live price",
    });
    expect(buildMarketRow("SOL", { ...snapshot, prices: [] }, 1000).status).toBe(
      "Loading live price"
    );
  });
  it("does not invent a premium when on-chain volatility is missing", () => {
    expect(buildMarketRow("SOL", { ...snapshot, volatilityOnChain: false }, 1000)).toMatchObject({
      price: "$57.00",
      premium: "—",
    });
  });
  it("quotes DEMO-SOL with its five-minute window", () => {
    const row = buildMarketRow("DEMO-SOL", snapshot, 1000);
    expect(row.premium).toBe(
      money(
        quotePremium({
          spot: 5700000000n,
          limit: 5415000000n,
          side: "long",
          windowSecs: 300,
          payout: 100000000n,
          volBps: 8000,
          marginBps: 2500,
          isDemo: true,
        }).premium
      )
    );
  });
});
