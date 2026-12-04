import { describe, expect, it } from "vitest";
import { AIRBAG_PROGRAM_ADDRESS, COVER_DISCRIMINATOR, PRICE_TAPE_DISCRIMINATOR } from "@airbag/sdk";
import type { Cover } from "@airbag/sdk";

import { decideTick } from "./index.js";
import type { TickFeed, TickInput, TickTape } from "./index.js";

const cover: Cover = {
  discriminator: COVER_DISCRIMINATOR,
  owner: AIRBAG_PROGRAM_ADDRESS,
  assetId: 0,
  vault: AIRBAG_PROGRAM_ADDRESS,
  side: 0,
  limit: 14_000_000_000n,
  payout: 100_000_000n,
  premium: 1_000_000n,
  startTs: 100n,
  expiryTs: 200n,
  state: 0,
  demoWickSimulated: false,
  bump: 255,
};

const tape: TickTape = {
  discriminator: PRICE_TAPE_DISCRIMINATOR,
  assetId: 0,
  head: 0,
  count: 0,
  lastTsPyth: 90,
  lastTsChainlink: 95,
  lastTsDemo: 0,
  entries: [],
};

function tick(input: Partial<TickInput> = {}) {
  return decideTick({ now: 150n, feeds: [], tapes: [tape], covers: [cover], ...input });
}

function pythFeed(
  publishTime: bigint,
  {
    assetId = 0,
    price = 10_000n,
    confidence = 100n,
  }: Partial<Pick<Extract<TickFeed, { source: "pyth" }>, "assetId" | "price" | "confidence">> = {}
): Extract<TickFeed, { source: "pyth" }> {
  return { assetId, source: "pyth", publishTime, price, confidence };
}

describe("decideTick", () => {
  it("records the last in-window update before settling an expired cover", () => {
    expect(
      tick({ now: 201n, feeds: [{ assetId: 0, source: "chainlink", publishTime: 199n }] })
    ).toEqual([{ type: "observe", assetIds: [0] }]);
    expect(
      tick({
        now: 204n,
        feeds: [{ assetId: 0, source: "chainlink", publishTime: 199n }],
        tapes: [
          {
            ...tape,
            lastTsChainlink: 199,
            count: 1,
            head: 1,
            entries: [{ price: cover.limit, ts: 199, source: 1 }],
          },
        ],
      })
    ).toEqual([{ type: "trigger", cover }]);
  });

  it("does nothing with no covers or demo", () => {
    expect(decideTick({ now: 100n, feeds: [], tapes: [], covers: [], demo: null })).toEqual([]);
  });

  it("observes an asset when only Pyth is newer than its source timestamp", () => {
    expect(
      tick({
        feeds: [pythFeed(91n), { assetId: 0, source: "chainlink", publishTime: 95n }],
      })
    ).toEqual([{ type: "observe", assetIds: [0] }]);
  });

  it("observes an asset when only Chainlink is newer, independently of Pyth", () => {
    expect(
      tick({
        tapes: [{ ...tape, lastTsPyth: 100 }],
        feeds: [pythFeed(100n), { assetId: 0, source: "chainlink", publishTime: 96n }],
      })
    ).toEqual([{ type: "observe", assetIds: [0] }]);
  });

  it("does nothing when both sources are unchanged or older", () => {
    expect(
      tick({
        feeds: [pythFeed(90n), { assetId: 0, source: "chainlink", publishTime: 94n }],
      })
    ).toEqual([]);
  });

  it("deduplicates assets across sources and covers, batching at most three", () => {
    const assetIds = [0, 1, 2, 4, 5, 6, 7];
    expect(
      tick({
        tapes: assetIds.map((assetId) => ({ ...tape, assetId })),
        covers: assetIds.flatMap((assetId) => [
          { ...cover, assetId },
          { ...cover, assetId },
        ]),
        feeds: assetIds.flatMap((assetId) => [
          pythFeed(96n, { assetId }),
          { assetId, source: "chainlink" as const, publishTime: 96n },
        ]),
      })
    ).toEqual([
      { type: "observe", assetIds: [0, 1, 2] },
      { type: "observe", assetIds: [4, 5, 6] },
      { type: "observe", assetIds: [7] },
    ]);
  });

  it("observes pending covers and covers exactly at expiry", () => {
    const feeds = [pythFeed(96n)];
    expect(tick({ now: 99n, feeds })).toEqual([{ type: "observe", assetIds: [0] }]);
    expect(tick({ now: 200n, feeds })).toEqual([{ type: "observe", assetIds: [0] }]);
    expect(tick({ now: 201n, feeds })).toEqual([{ type: "observe", assetIds: [0] }]);
  });

  it("skips feeds without an open cover for that asset", () => {
    expect(
      tick({
        feeds: [pythFeed(96n), { assetId: 1, source: "chainlink", publishTime: 96n }],
        covers: [],
      })
    ).toEqual([]);
  });

  it("triggers a long cover when a retained price touches inside its active window", () => {
    expect(
      tick({
        tapes: [
          { ...tape, count: 1, head: 1, entries: [{ price: cover.limit, ts: 110, source: 0 }] },
        ],
      })
    ).toEqual([{ type: "trigger", cover }]);
  });

  it.each([0, 1, 2] as const)("accepts a touch from tape source %s", (source) => {
    expect(
      tick({
        tapes: [
          { ...tape, count: 1, head: 1, entries: [{ price: cover.limit - 1n, ts: 110, source }] },
        ],
      })
    ).toEqual([{ type: "trigger", cover }]);
  });

  it.each([100, 200])("includes the active window boundary at %s", (ts) => {
    expect(
      tick({
        now: 200n,
        tapes: [{ ...tape, count: 1, head: 1, entries: [{ price: cover.limit, ts, source: 0 }] }],
      })
    ).toEqual([{ type: "trigger", cover }]);
  });

  it.each([99, 201])("ignores a touch outside the active window at %s", (ts) => {
    const tapes = [
      { ...tape, count: 1, head: 1, entries: [{ price: cover.limit, ts, source: 1 as const }] },
    ];
    expect(tick({ now: 200n, tapes })).toEqual([]);
    expect(tick({ now: 202n, tapes })).toEqual([{ type: "expire", cover }]);
  });

  it.each([0n, 1n])("triggers a short cover at or above its limit (offset %s)", (offset) => {
    const shortCover = { ...cover, side: 1 };
    expect(
      tick({
        covers: [shortCover],
        tapes: [
          {
            ...tape,
            count: 1,
            head: 1,
            entries: [{ price: cover.limit + offset, ts: 110, source: 1 }],
          },
        ],
      })
    ).toEqual([{ type: "trigger", cover: shortCover }]);
  });

  it.each([0, 1])("ignores prices on the non-paying side for side %s", (side) => {
    expect(
      tick({
        covers: [{ ...cover, side }],
        tapes: [
          {
            ...tape,
            count: 1,
            head: 1,
            entries: [
              { price: side === 0 ? cover.limit + 1n : cover.limit - 1n, ts: 110, source: 0 },
            ],
          },
        ],
      })
    ).toEqual([]);
  });

  it("does not trigger before activation", () => {
    expect(
      tick({
        now: 99n,
        tapes: [
          { ...tape, count: 1, head: 1, entries: [{ price: cover.limit, ts: 110, source: 0 }] },
        ],
      })
    ).toEqual([]);
  });

  it("triggers a retained touch after expiry instead of expiring it", () => {
    expect(
      tick({
        now: 201n,
        tapes: [
          {
            ...tape,
            count: 2,
            head: 2,
            entries: [
              { price: cover.limit + 1n, ts: 120, source: 0 },
              { price: cover.limit, ts: 110, source: 1 },
            ],
          },
        ],
      })
    ).toEqual([{ type: "trigger", cover }]);
  });

  it("does not use a different asset's tape to find a touch", () => {
    expect(
      tick({
        tapes: [
          tape,
          {
            ...tape,
            assetId: 1,
            count: 1,
            head: 1,
            entries: [{ price: cover.limit, ts: 110, source: 0 }],
          },
        ],
      })
    ).toEqual([]);
  });

  it.each([1, 2])("ignores closed covers with state %s", (state) => {
    expect(
      tick({
        now: 201n,
        covers: [{ ...cover, state }],
        feeds: [pythFeed(96n)],
        tapes: [
          { ...tape, count: 1, head: 1, entries: [{ price: cover.limit, ts: 110, source: 0 }] },
        ],
      })
    ).toEqual([]);
  });

  it("defers decisions for an asset whose tape snapshot is missing", () => {
    expect(tick({ now: 201n, tapes: [], feeds: [pythFeed(96n)] })).toEqual([]);
  });

  it("expires an untouched cover strictly after expiry", () => {
    expect(tick({ now: 200n })).toEqual([]);
    expect(tick({ now: 201n })).toEqual([{ type: "expire", cover }]);
  });

  it.each(["pyth", "chainlink"] as const)(
    "expires immediately when %s has no newer update at or before expiry",
    (source) => {
      for (const publishTime of [90n, 201n]) {
        const feed =
          source === "pyth"
            ? pythFeed(publishTime)
            : { assetId: 0, source: "chainlink" as const, publishTime };
        expect(tick({ now: 202n, feeds: [feed] })).toEqual([{ type: "expire", cover }]);
      }
    }
  );

  it("defers expiry only for covers whose window includes the pending update", () => {
    const earlier = { ...cover, expiryTs: 198n };
    expect(
      tick({
        now: 201n,
        covers: [earlier, cover],
        feeds: [pythFeed(199n)],
      })
    ).toEqual([
      { type: "observe", assetIds: [0] },
      { type: "expire", cover: earlier },
    ]);
  });

  it("does not let an over-wide Pyth update defer expiry after Chainlink records its in-window price", () => {
    const widePyth = {
      assetId: 0,
      source: "pyth" as const,
      publishTime: 199n,
      price: 10_000n,
      confidence: 201n,
    };
    const chainlink = { assetId: 0, source: "chainlink" as const, publishTime: 199n };
    const tapeAt198 = { ...tape, lastTsPyth: 198, lastTsChainlink: 198 };

    expect(tick({ now: 201n, tapes: [tapeAt198], feeds: [widePyth, chainlink] })).toEqual([
      { type: "observe", assetIds: [0] },
    ]);
    expect(
      tick({
        now: 204n,
        tapes: [
          {
            ...tapeAt198,
            lastTsChainlink: 199,
            count: 1,
            head: 1,
            entries: [{ price: cover.limit + 1n, ts: 199, source: 1 }],
          },
        ],
        feeds: [widePyth, chainlink],
      })
    ).toEqual([{ type: "expire", cover }]);
  });

  it("keeps an unrecorded Pyth update at exactly 2% eligible", () => {
    expect(
      tick({
        now: 201n,
        tapes: [{ ...tape, lastTsPyth: 198 }],
        feeds: [pythFeed(199n, { price: 10_000n, confidence: 200n })],
      })
    ).toEqual([{ type: "observe", assetIds: [0] }]);
  });

  it("steps the demo price once every ten seconds, even without covers", () => {
    const demo = { price: 15_000_000_000n, lastUpdateTs: 100n, random: 1 };
    expect(tick({ now: 109n, covers: [], demo })).toEqual([]);
    expect(tick({ now: 110n, covers: [], demo })).toEqual([
      { type: "setDemoPrice", price: 15_022_500_000n },
    ]);
    expect(tick({ now: 119n, covers: [], demo: { ...demo, lastUpdateTs: 110n } })).toEqual([]);
    expect(tick({ now: 150n, covers: [], demo })).toEqual([
      { type: "setDemoPrice", price: 15_022_500_000n },
    ]);
  });

  it.each([
    [0, 14_977_500_000n],
    [0.5, 15_000_000_000n],
    [1, 15_022_500_000n],
  ] as const)("walks the demo price with random draw %s", (random, price) => {
    expect(tick({ demo: { price: 15_000_000_000n, lastUpdateTs: 140n, random } })).toEqual([
      { type: "setDemoPrice", price },
    ]);
  });

  it.each([
    [16_000_000_000n, 15_990_000_000n],
    [14_000_000_000n, 14_010_000_000n],
  ] as const)("reverts toward $150 from price %s with neutral noise", (price, nextPrice) => {
    expect(tick({ demo: { price, lastUpdateTs: 140n, random: 0.5 } })).toEqual([
      { type: "setDemoPrice", price: nextPrice },
    ]);
  });

  it.each([
    [30_000_000_000n, 0, 29_955_000_000n],
    [7_500_000_000n, 1, 7_511_250_000n],
  ] as const)("caps drift plus noise at 0.15% from price %s", (price, random, nextPrice) => {
    expect(tick({ demo: { price, lastUpdateTs: 140n, random } })).toEqual([
      { type: "setDemoPrice", price: nextPrice },
    ]);
  });

  it("plans all action kinds from the snapshot without mutating it or drawing randomness", () => {
    const touched = Object.freeze({ ...cover, assetId: 1 });
    const expired = Object.freeze({ ...cover, assetId: 2, expiryTs: 149n });
    const entries = Object.freeze([
      Object.freeze({ price: cover.limit, ts: 110, source: 1 as const }),
    ]);
    const input: TickInput = Object.freeze({
      now: 150n,
      covers: Object.freeze([Object.freeze({ ...cover }), touched, expired]),
      feeds: Object.freeze([Object.freeze(pythFeed(96n))]),
      tapes: Object.freeze([
        Object.freeze({ ...tape, entries: Object.freeze([]) }),
        Object.freeze({ ...tape, assetId: 1, head: 1, count: 1, entries }),
        Object.freeze({ ...tape, assetId: 2, entries: Object.freeze([]) }),
      ]),
      demo: Object.freeze({ price: 15_000_000_000n, lastUpdateTs: 140n, random: 0 }),
    });
    const expected = [
      { type: "observe", assetIds: [0] },
      { type: "trigger", cover: touched },
      { type: "expire", cover: expired },
      { type: "setDemoPrice", price: 14_977_500_000n },
    ];
    expect(decideTick(input)).toEqual(expected);
    expect(decideTick(input)).toEqual(expected);
  });
});
