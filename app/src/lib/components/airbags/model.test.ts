import { describe, expect, it } from "vitest";
import {
  distanceMeterValue,
  distanceToLimitBps,
  groupCovers,
  mapCoverState,
  type CoverState,
} from "./model";

describe("distance meter", () => {
  it("measures distance in basis points of the limit, for either side", () => {
    expect(distanceToLimitBps(15_000_000_000n, 14_000_000_000n, "long")).toBe(714);
    expect(distanceToLimitBps(13_000_000_000n, 14_000_000_000n, "short")).toBe(714);
  });

  it("is zero at or beyond the limit and never negative", () => {
    expect(distanceToLimitBps(14_000_000_000n, 14_000_000_000n, "long")).toBe(0);
    expect(distanceToLimitBps(13_000_000_000n, 14_000_000_000n, "long")).toBe(0);
    expect(distanceToLimitBps(15_000_000_000n, 14_000_000_000n, "short")).toBe(0);
    expect(distanceToLimitBps(1n, 0n, "long")).toBe(0);
  });

  it("fills linearly over a ten-percent window", () => {
    expect(distanceMeterValue(0)).toBe(1);
    expect(distanceMeterValue(250)).toBe(0.75);
    expect(distanceMeterValue(500)).toBe(0.5);
    expect(distanceMeterValue(1_000)).toBe(0);
    expect(distanceMeterValue(9_000)).toBe(0);
    expect(distanceMeterValue(-5)).toBe(1);
  });
});

describe("cover state", () => {
  const open = { onChainState: 0, startTs: 100, expiryTs: 200, now: 150, touched: false };

  it("separates pending, active and expired open covers by time", () => {
    expect(mapCoverState({ ...open, now: 99 })).toBe("pending");
    expect(mapCoverState(open)).toBe("active");
    expect(mapCoverState({ ...open, now: 200 })).toBe("active");
    expect(mapCoverState({ ...open, now: 201 })).toBe("expired");
  });

  it("shows a touched open cover as claimable, even after its window ended", () => {
    expect(mapCoverState({ ...open, touched: true })).toBe("claimable");
    expect(mapCoverState({ ...open, touched: true, now: 250 })).toBe("claimable");
  });

  it("takes paid and expired from the keeper or from a settled account", () => {
    expect(mapCoverState({ ...open, keeperOutcome: "paid" })).toBe("paid");
    expect(mapCoverState({ ...open, keeperOutcome: "expired" })).toBe("expired");
    expect(mapCoverState({ ...open, keeperOutcome: "pending" })).toBe("active");
    expect(mapCoverState({ ...open, onChainState: 1 })).toBe("paid");
    expect(mapCoverState({ ...open, onChainState: 2 })).toBe("expired");
    expect(mapCoverState({ ...open, onChainState: 9 })).toBe("unknown");
  });
});

describe("cover grouping", () => {
  const cover = (id: string, state: CoverState, startTs: number, expiryTs: number) => ({
    id,
    state,
    startTs: BigInt(startTs),
    expiryTs: BigInt(expiryTs),
  });
  const ids = (covers: { id: string }[]) => covers.map((entry) => entry.id);

  it("puts claimable first, then active, pending and history", () => {
    const groups = groupCovers([
      cover("paid", "paid", 10, 20),
      cover("pending", "pending", 500, 900),
      cover("active", "active", 100, 300),
      cover("claim", "claimable", 100, 300),
    ]);

    expect(ids(groups.claimable)).toEqual(["claim"]);
    expect(ids(groups.active)).toEqual(["active"]);
    expect(ids(groups.pending)).toEqual(["pending"]);
    expect(ids(groups.history)).toEqual(["paid"]);
  });

  it("orders each group and keeps every cover exactly once", () => {
    const covers = [
      cover("a-late", "active", 100, 900),
      cover("a-soon", "active", 100, 300),
      cover("p-late", "pending", 800, 900),
      cover("p-soon", "pending", 400, 900),
      cover("old", "expired", 1, 2),
      cover("new", "paid", 50, 60),
      cover("odd", "unknown", 20, 30),
    ];
    const groups = groupCovers(covers);

    expect(ids(groups.active)).toEqual(["a-soon", "a-late"]);
    expect(ids(groups.pending)).toEqual(["p-soon", "p-late"]);
    expect(ids(groups.history)).toEqual(["new", "odd", "old"]);
    expect([
      ...groups.claimable,
      ...groups.active,
      ...groups.pending,
      ...groups.history,
    ]).toHaveLength(covers.length);
  });
});
