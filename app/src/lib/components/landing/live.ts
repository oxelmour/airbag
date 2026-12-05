import { quotePremium } from "@airbag/sdk";
import { freshPrice, type Market, type MarketSnapshot } from "$lib/protect/market";
import { usd } from "$lib/protect/quote";

import { formatBaseUnits } from "$lib/solana/balances";

export type LandingSnapshot = Pick<MarketSnapshot, "prices" | "parameters" | "volatilityOnChain">;

export function buildMarketRow(market: Market, snapshot: LandingSnapshot | undefined, now: number) {
  const row = {
    name: market === "DEMO-SOL" ? market : `${market}-PERP`,
    demo: market === "DEMO-SOL",
    cap: market === "DEMO-SOL" ? "2,500" : "25,000",
    price: "—",
    limit: "—",
    premium: "—",
    status: "Loading live price",
  };
  const price = freshPrice(snapshot?.prices ?? [], now);
  if (!price) {
    if (snapshot?.prices.some((price) => price.publishTime >= 0 && now - price.publishTime > 120)) {
      row.price = "Stale";
      row.status = "Stale";
    }
    return row;
  }
  const limit = (price.value * 95n) / 100n;
  row.price = usd(Number(price.value) / 1e8);
  row.limit = usd(Number(limit) / 1e8);
  row.status = "Live";
  if (snapshot?.volatilityOnChain) {
    try {
      row.premium = formatBaseUnits(
        quotePremium({
          spot: price.value,
          limit,
          side: "long",
          windowSecs: row.demo ? 300 : 86400,
          payout: 100000000n,
          volBps: snapshot.parameters.volBps,
          marginBps: snapshot.parameters.marginBps,
          minPremium: snapshot.parameters.minPremium,
          isDemo: row.demo,
        }).premium,
        6,
        2
      );
    } catch {
      // Keep the price visible when the on-chain parameters cannot produce a quote.
    }
  }
  return row;
}
