export type CoverSide = "long" | "short";
export type CoverState = "claimable" | "active" | "pending" | "paid" | "expired" | "unknown";

/** The distance meter fills as the price closes in; it is empty at 10% away or more. */
export const METER_WINDOW_BPS = 1_000;

export function mapCoverState(input: {
  onChainState: number;
  keeperOutcome?: "pending" | "paid" | "expired";
  startTs: number;
  expiryTs: number;
  now: number;
  touched: boolean;
}): CoverState {
  if (input.keeperOutcome === "paid" || input.onChainState === 1) return "paid";
  if (input.keeperOutcome === "expired" || input.onChainState === 2) return "expired";
  if (input.onChainState !== 0) return "unknown";
  if (input.touched) return "claimable";
  if (input.now < input.startTs) return "pending";
  if (input.now > input.expiryTs) return "expired";
  return "active";
}

/** Whole basis points between the price and the limit; 0 once the limit is reached. */
export function distanceToLimitBps(price: bigint, limit: bigint, side: CoverSide): number {
  if (limit <= 0n) return 0;
  const distance = side === "long" ? price - limit : limit - price;
  if (distance <= 0n) return 0;
  return Number((distance * 10_000n) / limit);
}

/** 1 at the limit, 0 at METER_WINDOW_BPS or more away. */
export function distanceMeterValue(distanceBps: number): number {
  return Math.max(0, Math.min(1, 1 - distanceBps / METER_WINDOW_BPS));
}

type Groupable = { state: CoverState; startTs: bigint; expiryTs: bigint };

export type CoverGroups<T> = {
  claimable: T[];
  active: T[];
  pending: T[];
  history: T[];
};

/**
 * Screen order: claimable first, then active (ending soonest first), then pending
 * (starting soonest first), then history (newest first). Unknown states go to history
 * so a cover the app cannot interpret is never hidden.
 */
export function groupCovers<T extends Groupable>(covers: T[]): CoverGroups<T> {
  const by = (compare: (a: T, b: T) => bigint) => (a: T, b: T) => {
    const difference = compare(a, b);
    return difference < 0n ? -1 : difference > 0n ? 1 : 0;
  };
  const only = (...states: CoverState[]) => covers.filter((cover) => states.includes(cover.state));
  return {
    claimable: only("claimable").sort(by((a, b) => a.expiryTs - b.expiryTs)),
    active: only("active").sort(by((a, b) => a.expiryTs - b.expiryTs)),
    pending: only("pending").sort(by((a, b) => a.startTs - b.startTs)),
    history: only("paid", "expired", "unknown").sort(by((a, b) => b.startTs - a.startTs)),
  };
}
