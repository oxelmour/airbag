import { describe, expect, it, vi } from "vitest";
import {
  clearPendingClaim,
  readPendingClaim,
  reconcilePendingClaim,
  submitClaimOnce,
  type PendingClaim,
} from "./claim";

const OWNER = "F2C2nLotPu4sRsCKNsqNokBMYeb3aTuDC9dPcorzq9Ex";
const COVER = "6ykdHfUGbV2PhQgBtkj8qR4XVnbzisne3ag8rVQdEnFN";

function memory() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

function record(signature: string, action?: "claim" | "wick"): PendingClaim {
  return {
    version: 1,
    owner: OWNER,
    cover: COVER,
    nonce: "42",
    signature,
    lastValidBlockHeight: "1000",
    ...(action && { action }),
  };
}

const confirmed = { err: null, confirmationStatus: "confirmed" };

describe("pending wick records", () => {
  it("are stored apart from a pending claim for the same cover", async () => {
    const storage = memory();
    await submitClaimOnce(
      storage,
      OWNER,
      COVER,
      async () => record("wick-sig", "wick"),
      async () => {},
      "wick"
    );
    expect(readPendingClaim(storage, OWNER, COVER, "wick")?.signature).toBe("wick-sig");
    expect(readPendingClaim(storage, OWNER, COVER)).toBeUndefined();
    expect(storage.data.has(`airbag:pending-claim:${OWNER}:${COVER}`)).toBe(false);
  });

  it("keep claims on the existing My Airbags key", async () => {
    const storage = memory();
    await submitClaimOnce(
      storage,
      OWNER,
      COVER,
      async () => record("claim-sig"),
      async () => {}
    );
    expect(storage.data.has(`airbag:pending-claim:${OWNER}:${COVER}`)).toBe(true);
    expect(readPendingClaim(storage, OWNER, COVER, "wick")).toBeUndefined();
  });

  it("block a second send while the first outcome is unknown (review reproduction)", async () => {
    const storage = memory();
    // The send fails with an RPC error after the record was written: the outcome is unknown.
    await expect(
      submitClaimOnce(
        storage,
        OWNER,
        COVER,
        async () => record("first", "wick"),
        async () => {
          throw new Error("RPC unavailable");
        },
        "wick"
      )
    ).rejects.toThrow("RPC unavailable");
    expect(readPendingClaim(storage, OWNER, COVER, "wick")?.signature).toBe("first");

    const prepare = vi.fn(async () => record("second", "wick"));
    const submit = vi.fn(async () => {});
    expect(await submitClaimOnce(storage, OWNER, COVER, prepare, submit, "wick")).toBe(false);
    expect(prepare).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(readPendingClaim(storage, OWNER, COVER, "wick")?.signature).toBe("first");
  });

  it("are not stored when preparing fails before sending", async () => {
    const storage = memory();
    await expect(
      submitClaimOnce(
        storage,
        OWNER,
        COVER,
        async () => {
          throw new Error("The cover is not active yet");
        },
        async () => {},
        "wick"
      )
    ).rejects.toThrow("not active");
    expect(readPendingClaim(storage, OWNER, COVER, "wick")).toBeUndefined();
  });

  it("reject a prepared record for another action", async () => {
    await expect(
      submitClaimOnce(
        memory(),
        OWNER,
        COVER,
        async () => record("s", "claim"),
        async () => {},
        "wick"
      )
    ).rejects.toThrow("does not match");
  });

  it("reject a stored record whose action does not belong under the key", () => {
    const storage = memory();
    storage.setItem(`airbag:pending-claim:${OWNER}:${COVER}`, JSON.stringify(record("s", "wick")));
    expect(() => readPendingClaim(storage, OWNER, COVER)).toThrow("invalid");
  });

  it("clear on a final failure and report it", async () => {
    const storage = memory();
    const pending = record("failed-sig", "wick");
    await submitClaimOnce(
      storage,
      OWNER,
      COVER,
      async () => pending,
      async () => {},
      "wick"
    );
    const outcome = await reconcilePendingClaim(storage, pending, {
      readStatus: async () => ({
        err: { InstructionError: [0, { Custom: 38 }] },
        confirmationStatus: "confirmed",
      }),
      getBlockHeight: async () => 1n,
    });
    expect(outcome.kind).toBe("failed");
    expect(readPendingClaim(storage, OWNER, COVER, "wick")).toBeUndefined();
  });

  it("stay while the status or block height cannot be read", async () => {
    const storage = memory();
    const pending = record("unknown-sig", "wick");
    await submitClaimOnce(
      storage,
      OWNER,
      COVER,
      async () => pending,
      async () => {},
      "wick"
    );
    const outcome = await reconcilePendingClaim(storage, pending, {
      readStatus: async () => {
        throw new Error("RPC unavailable");
      },
      getBlockHeight: async () => 1n,
    });
    expect(outcome.kind).toBe("pending");
    expect(readPendingClaim(storage, OWNER, COVER, "wick")?.signature).toBe("unknown-sig");
  });

  it("never let a stale reconciliation clear a newer record (compare-and-delete)", async () => {
    const storage = memory();
    const older = record("older", "wick");
    const newer = record("newer", "wick");
    storage.setItem(`airbag:pending-wick:${OWNER}:${COVER}`, JSON.stringify(newer));
    const outcome = await reconcilePendingClaim(storage, older, {
      readStatus: async () => confirmed,
      getBlockHeight: async () => 1n,
    });
    expect(outcome.kind).toBe("pending");
    expect(readPendingClaim(storage, OWNER, COVER, "wick")?.signature).toBe("newer");
    expect(clearPendingClaim(storage, older)).toBe(false);
    expect(readPendingClaim(storage, OWNER, COVER, "wick")?.signature).toBe("newer");
  });

  it("clearPendingClaim removes only the exact record it started from", () => {
    const storage = memory();
    const pending = record("exact", "wick");
    storage.setItem(`airbag:pending-wick:${OWNER}:${COVER}`, JSON.stringify(pending));
    expect(clearPendingClaim(storage, pending)).toBe(true);
    expect(readPendingClaim(storage, OWNER, COVER, "wick")).toBeUndefined();
    expect(clearPendingClaim(storage, pending)).toBe(false);
  });
});
