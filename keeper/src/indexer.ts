import type { KeeperEvent } from "./events.js";

export type IndexedCover = Readonly<{
  address: string;
  owner: string;
  asset: string;
  side: number;
  limit: bigint;
  payout: bigint;
  premium: bigint;
  startTs: bigint;
  expiryTs: bigint;
  nonce: string | null;
  state: "open" | "triggered" | "expired";
  outcome: "pending" | "paid" | "expired";
  triggeredAt?: bigint;
  triggerPrice?: bigint;
}>;

export type IndexedEvent = Readonly<{
  signature: string;
  eventIndex: number;
  event: KeeperEvent;
}>;

export type KeeperIndexState = Readonly<{
  processedSignatures: readonly string[];
  covers: Readonly<Record<string, IndexedCover>>;
  events: readonly IndexedEvent[];
}>;

export type AssetStats = Readonly<{ coversBought: number; premiums: bigint; payouts: bigint }>;
export type KeeperStats = Readonly<{
  uniqueBuyers: number;
  coversBought: number;
  premiums: bigint;
  payouts: bigint;
  lpDeposits: bigint;
  byAsset: Readonly<Record<string, AssetStats>>;
}>;

export function emptyIndexState(): KeeperIndexState {
  return { processedSignatures: [], covers: {}, events: [] };
}

/** Apply one transaction's decoded events, ignoring signatures already in the state. */
export function applyEvents(
  state: KeeperIndexState,
  signature: string,
  events: readonly KeeperEvent[]
): KeeperIndexState {
  if (state.processedSignatures.includes(signature)) return state;

  let covers = state.covers;
  for (const event of events) {
    if (event.type === "coverBought") {
      covers = {
        ...covers,
        [event.cover]: {
          address: event.cover,
          owner: event.owner,
          asset: event.asset,
          side: event.side,
          limit: event.limit,
          payout: event.payout,
          premium: event.premium,
          startTs: event.startTs,
          expiryTs: event.expiryTs,
          nonce: event.nonce ?? null,
          state: "open",
          outcome: "pending",
        },
      };
    } else if (event.type === "coverTriggered" && covers[event.cover]) {
      covers = {
        ...covers,
        [event.cover]: {
          ...covers[event.cover]!,
          state: "triggered",
          outcome: "paid",
          triggeredAt: event.ts,
          triggerPrice: event.price,
        },
      };
    } else if (event.type === "coverExpired" && covers[event.cover]) {
      covers = {
        ...covers,
        [event.cover]: { ...covers[event.cover]!, state: "expired", outcome: "expired" },
      };
    }
  }

  return {
    processedSignatures: [...state.processedSignatures, signature],
    covers,
    events: [
      ...state.events,
      ...events.map((event, eventIndex) => ({ signature, eventIndex, event })),
    ],
  };
}

export function getCoversByOwner(state: KeeperIndexState, owner: string): IndexedCover[] {
  return Object.values(state.covers)
    .filter((cover) => cover.owner === owner)
    .map((cover) => ({ ...cover, nonce: cover.nonce ?? null }))
    .reverse();
}

/** Return recent vault-relevant events first; a limit of zero returns no activity. */
export function getVaultActivity(state: KeeperIndexState, limit = 50): IndexedEvent[] {
  if (!Number.isInteger(limit) || limit < 0)
    throw new RangeError("limit must be a non-negative integer");
  if (limit === 0) return [];
  return state.events
    .filter(({ event }) =>
      ["deposit", "withdraw", "coverBought", "coverTriggered", "coverExpired"].includes(event.type)
    )
    .slice(-limit)
    .reverse();
}

export function getStats(state: KeeperIndexState): KeeperStats {
  const buyers = new Set<string>();
  const byAsset: Record<string, { coversBought: number; premiums: bigint; payouts: bigint }> = {};
  let coversBought = 0;
  let premiums = 0n;
  let payouts = 0n;
  let lpDeposits = 0n;

  const assetStats = (asset: string) => {
    byAsset[asset] ??= { coversBought: 0, premiums: 0n, payouts: 0n };
    return byAsset[asset]!;
  };

  for (const { event } of state.events) {
    if (event.type === "coverBought") {
      buyers.add(event.owner);
      coversBought++;
      premiums += event.premium;
      const stats = assetStats(event.asset);
      stats.coversBought++;
      stats.premiums += event.premium;
    } else if (event.type === "coverTriggered") {
      payouts += event.payout;
      const cover = state.covers[event.cover];
      if (cover) assetStats(cover.asset).payouts += event.payout;
    } else if (event.type === "deposit") {
      lpDeposits += event.amount;
    }
  }

  return { uniqueBuyers: buyers.size, coversBought, premiums, payouts, lpDeposits, byAsset };
}
