import type { Cover, PriceTape } from "@airbag/sdk";

type TickFeedBase = Readonly<{ assetId: PriceTape["assetId"]; publishTime: bigint }>;
export type TickFeed =
  | (TickFeedBase & Readonly<{ source: "pyth"; price: bigint; confidence: bigint }>)
  | (TickFeedBase & Readonly<{ source: "chainlink" }>);

/** Populated tape slots only, decoded by the caller; prices are USD x 1e8. */
export type TickTapeEntry = Readonly<{ price: bigint; ts: number; source: 0 | 1 | 2 }>;
export type TickTape = Readonly<PriceTape> & { readonly entries: readonly TickTapeEntry[] };

export type TickDemo = Readonly<{
  /** USD x 1e8 price and Unix seconds of the last successful update. */
  price: bigint;
  lastUpdateTs: bigint;
  /** Random draw in [0, 1], supplied by the caller to keep decisions pure. */
  random: number;
}>;

export type TickInput = Readonly<{
  /** Unix seconds, matching the program clock and cover timestamps. */
  now: bigint;
  feeds: readonly TickFeed[];
  tapes: readonly TickTape[];
  covers: readonly Readonly<Cover>[];
  demo?: TickDemo | null;
}>;

export type TickAction =
  | { type: "observe"; assetIds: number[] }
  | { type: "trigger"; cover: Readonly<Cover> }
  | { type: "expire"; cover: Readonly<Cover> }
  | { type: "setDemoPrice"; price: bigint };

const MAX_PYTH_CONFIDENCE_BPS = 200n;

/** Plan actions from one snapshot. The executor owns I/O and successful-action state. */
export function decideTick({ now, feeds, tapes, covers, demo }: TickInput): TickAction[] {
  const actions: TickAction[] = [];
  const tapesByAsset = new Map(tapes.map((tape) => [tape.assetId, tape]));
  // State 0 is open on-chain, including covers still waiting for activation.
  const openCovers = covers.filter((cover) => cover.state === 0);
  const observedAssets = new Set<number>();
  const pendingExpiries = new Set<Readonly<Cover>>();
  for (const feed of feeds) {
    if (!isFeedEligible(feed)) continue;
    const tape = tapesByAsset.get(feed.assetId);
    if (!tape) continue;
    const lastTs = feed.source === "pyth" ? tape.lastTsPyth : tape.lastTsChainlink;
    if (feed.publishTime <= BigInt(lastTs)) continue;
    for (const cover of openCovers) {
      if (cover.assetId !== feed.assetId) continue;
      if (now <= cover.expiryTs || feed.publishTime <= cover.expiryTs) {
        observedAssets.add(feed.assetId);
      }
      // Settle against a refreshed tape on a later tick, after observe succeeds.
      if (feed.publishTime <= cover.expiryTs) pendingExpiries.add(cover);
    }
  }
  const assetIds = [...observedAssets];
  for (let i = 0; i < assetIds.length; i += 3) {
    actions.push({ type: "observe", assetIds: assetIds.slice(i, i + 3) });
  }
  for (const cover of openCovers) {
    const tape = tapesByAsset.get(cover.assetId);
    if (!tape || now < cover.startTs) continue;
    const touched = tape.entries.some(
      (entry) =>
        BigInt(entry.ts) >= cover.startTs &&
        BigInt(entry.ts) <= cover.expiryTs &&
        ((cover.side === 0 && entry.price <= cover.limit) ||
          (cover.side === 1 && entry.price >= cover.limit))
    );
    if (touched) actions.push({ type: "trigger", cover });
    else if (now > cover.expiryTs && !pendingExpiries.has(cover)) {
      actions.push({ type: "expire", cover });
    }
  }
  if (demo && now - demo.lastUpdateTs >= 10n) {
    if (!(demo.random >= 0 && demo.random <= 1)) {
      throw new RangeError("demo.random must be in [0, 1]");
    }
    // Uniform noise up to 15 bps, plus a drift of 1% of the gap to $150.
    // Clamp the combined move so mean reversion also respects the 0.15% cap.
    const noiseBps = BigInt(Math.round((demo.random * 2 - 1) * 15));
    const drift = (15_000_000_000n - demo.price) / 100n;
    const maxStep = (demo.price * 15n) / 10_000n;
    const step = (demo.price * noiseBps) / 10_000n + drift;
    const boundedStep = step < -maxStep ? -maxStep : step > maxStep ? maxStep : step;
    actions.push({ type: "setDemoPrice", price: demo.price + boundedStep });
  }
  return actions;
}

function isFeedEligible(feed: TickFeed): boolean {
  if (feed.source !== "pyth") return true;
  // Match MAX_PYTH_CONFIDENCE_BPS in programs/airbag/src/oracle.rs; only a strict excess is rejected.
  const absolutePrice = feed.price < 0n ? -feed.price : feed.price;
  return feed.confidence * 10_000n <= absolutePrice * MAX_PYTH_CONFIDENCE_BPS;
}
