import { describe, expect, it } from "vitest";
import { keeperEvidence, settleClosedCover } from "./settlement";
import type { KeeperSnapshot } from "../components/airbags/data";

const PAYOUT = 60_000_000n;
const BASELINE = 999_900_000n;
const COVER = "6ykdHfUGbV2PhQgBtkj8qR4XVnbzisne3ag8rVQdEnFN";

function settle(
  readBalance: () => Promise<bigint>,
  readKeeper: () => Promise<ReturnType<typeof keeperEvidence>> = async () => ({})
) {
  return settleClosedCover({ payout: PAYOUT, baseline: BASELINE, readBalance, readKeeper });
}

const unavailable = async () => {
  throw new Error("RPC unavailable");
};

describe("settleClosedCover", () => {
  it("is paid when the balance rose by the payout", async () => {
    expect(await settle(async () => BASELINE + PAYOUT)).toBe("paid");
  });

  it("is still checking, not expired, when the balance read fails (review reproduction)", async () => {
    expect(await settle(unavailable)).toBe("checking");
  });

  it("recovers to paid on the next attempt after a failed balance read", async () => {
    let calls = 0;
    const readBalance = async () => {
      calls += 1;
      if (calls === 1) throw new Error("RPC unavailable");
      return BASELINE + PAYOUT;
    };
    expect(await settle(readBalance)).toBe("checking");
    expect(await settle(readBalance)).toBe("paid");
  });

  it("does not call a cover expired just because no payout is visible", async () => {
    expect(await settle(async () => BASELINE)).toBe("checking");
    expect(await settle(async () => BASELINE - 1n)).toBe("checking");
    expect(await settle(async () => BASELINE + PAYOUT - 1n)).toBe("checking");
  });

  it("is expired only with a keeper expired outcome", async () => {
    expect(
      await settle(
        async () => BASELINE,
        async () => ({ outcome: "expired" })
      )
    ).toBe("expired");
  });

  it("is expired from the keeper even when the balance read fails", async () => {
    expect(await settle(unavailable, async () => ({ outcome: "expired" }))).toBe("expired");
  });

  it("prefers the keeper's expired outcome over a balance rise from another source", async () => {
    expect(
      await settle(
        async () => BASELINE + PAYOUT,
        async () => ({ outcome: "expired" })
      )
    ).toBe("expired");
  });

  it("is paid from the keeper's paid outcome or a CoverTriggered event without a balance", async () => {
    expect(await settle(unavailable, async () => ({ outcome: "paid" }))).toBe("paid");
    expect(await settle(unavailable, async () => ({ triggered: true }))).toBe("paid");
  });

  it("ignores a keeper that still lists the cover as pending", async () => {
    expect(
      await settle(
        async () => BASELINE,
        async () => ({ outcome: "pending" })
      )
    ).toBe("checking");
    expect(
      await settle(
        async () => BASELINE + PAYOUT,
        async () => ({ outcome: "pending" })
      )
    ).toBe("paid");
  });

  it("does not treat the balance as evidence when the baseline is unknown", async () => {
    const outcome = await settleClosedCover({
      payout: PAYOUT,
      baseline: undefined,
      readBalance: async () => 5_000_000_000n,
      readKeeper: async () => ({}),
    });
    expect(outcome).toBe("checking");
    const paid = await settleClosedCover({
      payout: PAYOUT,
      baseline: undefined,
      readBalance: async () => 0n,
      readKeeper: async () => ({ outcome: "paid" }),
    });
    expect(paid).toBe("paid");
  });

  it("keeps checking when both the balance and the keeper are unavailable", async () => {
    expect(await settle(unavailable, unavailable)).toBe("checking");
  });
});

describe("keeperEvidence", () => {
  const base: KeeperSnapshot = {
    offline: false,
    covers: [],
    paidEvents: new Map(),
    indexedCovers: null,
    status: null,
  };
  const cover = (outcome: "pending" | "paid" | "expired") =>
    ({
      address: COVER,
      owner: "o",
      asset: "a",
      side: 0,
      limit: 1n,
      payout: 1n,
      premium: 1n,
      startTs: 1n,
      expiryTs: 2n,
      state: outcome === "pending" ? "open" : outcome === "paid" ? "triggered" : "expired",
      outcome,
    }) as const;

  it("reads the outcome of this cover", () => {
    expect(keeperEvidence({ ...base, covers: [cover("expired")] }, COVER)).toEqual({
      outcome: "expired",
    });
    expect(keeperEvidence({ ...base, covers: [cover("paid")] }, COVER)).toEqual({
      outcome: "paid",
    });
  });

  it("reports a CoverTriggered event", () => {
    const paidEvents = new Map([[COVER, { signature: "s", price: 1n, ts: 1n }]]);
    expect(keeperEvidence({ ...base, paidEvents }, COVER)).toEqual({ triggered: true });
  });

  it("has no evidence when the keeper has not indexed the cover yet", () => {
    expect(keeperEvidence(base, COVER)).toEqual({});
  });

  it("treats an offline keeper or a failed cover history read as unavailable", () => {
    expect(() => keeperEvidence({ ...base, offline: true }, COVER)).toThrow("unavailable");
    expect(() =>
      keeperEvidence({ ...base, error: "Keeper cover history is unavailable." }, COVER)
    ).toThrow("unavailable");
  });
});
