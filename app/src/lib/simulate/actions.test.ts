import { describe, expect, it, vi } from "vitest";
import { readPendingClaim, type PendingClaim } from "../components/airbags/claim";
import { reconcileCoverAction, sendCoverAction } from "./actions";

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

const confirmedOk = { err: null, confirmationStatus: "confirmed" };
const noWait = async () => {};

function readers(
  readStatus: (signature: string) => Promise<unknown> = async () => confirmedOk,
  getBlockHeight: () => Promise<bigint> = async () => 1n
) {
  return { readStatus: readStatus as never, getBlockHeight };
}

function input(
  storage: ReturnType<typeof memory>,
  overrides: Partial<Parameters<typeof sendCoverAction>[0]> = {}
) {
  return {
    storage,
    owner: OWNER,
    cover: COVER,
    nonce: "42",
    action: "wick" as const,
    prepare: async () => ({ signature: "sig-1", lastValidBlockHeight: "1000" }),
    broadcast: async () => {},
    readers: readers(),
    sleep: noWait,
    maxPolls: 3,
    ...overrides,
  };
}

describe("sendCoverAction", () => {
  it("saves the record before it sends, then clears it once the transaction lands", async () => {
    const storage = memory();
    let savedBeforeSend: PendingClaim | undefined;
    const result = await sendCoverAction(
      input(storage, {
        broadcast: async () => {
          savedBeforeSend = readPendingClaim(storage, OWNER, COVER, "wick");
        },
      })
    );
    expect(result).toBe("landed");
    expect(savedBeforeSend).toMatchObject({ signature: "sig-1", action: "wick", cover: COVER });
    expect(readPendingClaim(storage, OWNER, COVER, "wick")).toBeUndefined();
  });

  it("stores nothing and rethrows when preparing fails before sending", async () => {
    const storage = memory();
    const broadcast = vi.fn(async () => {});
    await expect(
      sendCoverAction(
        input(storage, {
          prepare: async () => {
            throw new Error("The cover is not active yet.");
          },
          broadcast,
        })
      )
    ).rejects.toThrow("not active");
    expect(broadcast).not.toHaveBeenCalled();
    expect(readPendingClaim(storage, OWNER, COVER, "wick")).toBeUndefined();
  });

  it("blocks a second send after a send error left the outcome unknown (review reproduction)", async () => {
    const storage = memory();
    await expect(
      sendCoverAction(
        input(storage, {
          broadcast: async () => {
            throw new Error("RPC unavailable");
          },
        })
      )
    ).rejects.toThrow("RPC unavailable");
    expect(readPendingClaim(storage, OWNER, COVER, "wick")?.signature).toBe("sig-1");

    const prepare = vi.fn(async () => ({ signature: "sig-2", lastValidBlockHeight: "1000" }));
    const broadcast = vi.fn(async () => {});
    expect(await sendCoverAction(input(storage, { prepare, broadcast }))).toBe("blocked");
    expect(prepare).not.toHaveBeenCalled();
    expect(broadcast).not.toHaveBeenCalled();
    expect(readPendingClaim(storage, OWNER, COVER, "wick")?.signature).toBe("sig-1");
  });

  it("blocks a second send when the confirmation status never becomes readable (review reproduction)", async () => {
    const storage = memory();
    const unreadable = readers(async () => {
      throw new Error("RPC unavailable");
    });
    expect(await sendCoverAction(input(storage, { readers: unreadable }))).toBe("unknown");
    expect(readPendingClaim(storage, OWNER, COVER, "wick")?.signature).toBe("sig-1");
    expect(await sendCoverAction(input(storage, { readers: unreadable }))).toBe("blocked");
  });

  it("keeps blocking while the transaction is seen but not confirmed", async () => {
    const storage = memory();
    const processed = readers(async () => ({ err: null, confirmationStatus: "processed" }));
    expect(await sendCoverAction(input(storage, { readers: processed }))).toBe("unknown");
    expect(readPendingClaim(storage, OWNER, COVER, "wick")).toBeDefined();
  });

  it("clears the record and reports a final on-chain failure so the user may try again", async () => {
    const storage = memory();
    const failed = readers(async () => ({
      err: { InstructionError: [0, { Custom: 33 }] },
      confirmationStatus: "confirmed",
    }));
    await expect(sendCoverAction(input(storage, { readers: failed }))).rejects.toThrow(
      "failed on chain"
    );
    expect(readPendingClaim(storage, OWNER, COVER, "wick")).toBeUndefined();
  });

  it("clears the record when the blockhash expired and the transaction never landed", async () => {
    const storage = memory();
    const dropped = readers(
      async () => null,
      async () => 5_000n
    );
    await expect(sendCoverAction(input(storage, { readers: dropped }))).rejects.toThrow(
      "not included"
    );
    expect(readPendingClaim(storage, OWNER, COVER, "wick")).toBeUndefined();
  });

  it("keeps wick and claim records apart for the same cover", async () => {
    const storage = memory();
    const unreadable = readers(async () => {
      throw new Error("RPC unavailable");
    });
    await sendCoverAction(input(storage, { action: "wick", readers: unreadable }));
    // A pending wick does not hide a claim record, and a claim stored under the My Airbags key
    // blocks only claims.
    const prepare = vi.fn(async () => ({ signature: "claim-sig", lastValidBlockHeight: "1000" }));
    const sent = await sendCoverAction(input(storage, { action: "claim", prepare }));
    expect(sent).toBe("landed");
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(readPendingClaim(storage, OWNER, COVER, "wick")?.signature).toBe("sig-1");
    expect(readPendingClaim(storage, OWNER, COVER, "claim")).toBeUndefined();
  });

  it("uses the shared My Airbags key for claims", async () => {
    const storage = memory();
    const unreadable = readers(async () => {
      throw new Error("RPC unavailable");
    });
    await sendCoverAction(input(storage, { action: "claim", readers: unreadable }));
    expect(storage.data.has(`airbag:pending-claim:${OWNER}:${COVER}`)).toBe(true);
  });
});

describe("reconcileCoverAction", () => {
  function stored(storage: ReturnType<typeof memory>, signature: string, action = "wick") {
    const record: PendingClaim = {
      version: 1,
      owner: OWNER,
      cover: COVER,
      nonce: "42",
      signature,
      lastValidBlockHeight: "1000",
      action: action as "wick",
    };
    storage.setItem(`airbag:pending-${action}:${OWNER}:${COVER}`, JSON.stringify(record));
    return record;
  }
  const unreadable = readers(async () => {
    throw new Error("RPC unavailable");
  });

  it("stays pending while neither the status nor the chain shows the effect", async () => {
    const storage = memory();
    const record = stored(storage, "sig-1");
    expect(await reconcileCoverAction(storage, record, unreadable, false)).toBe("pending");
    expect(readPendingClaim(storage, OWNER, COVER, "wick")).toBeDefined();
  });

  it("clears when the cover account shows the effect even though the status is unreadable", async () => {
    const storage = memory();
    const record = stored(storage, "sig-1");
    expect(await reconcileCoverAction(storage, record, unreadable, true)).toBe("landed");
    expect(readPendingClaim(storage, OWNER, COVER, "wick")).toBeUndefined();
  });

  it("does not let a stale reconciliation clear a newer record (compare-and-delete)", async () => {
    const storage = memory();
    const older = { ...stored(storage, "older") };
    stored(storage, "newer");
    expect(await reconcileCoverAction(storage, older, unreadable, true)).toBe("pending");
    expect(readPendingClaim(storage, OWNER, COVER, "wick")?.signature).toBe("newer");
  });

  it("reports a confirmed failure and clears the record", async () => {
    const storage = memory();
    const record = stored(storage, "sig-1");
    const failed = readers(async () => ({ err: { Custom: 1 }, confirmationStatus: "finalized" }));
    expect(await reconcileCoverAction(storage, record, failed, false)).toBe("failed");
    expect(readPendingClaim(storage, OWNER, COVER, "wick")).toBeUndefined();
  });

  it("reports a dropped transaction once its blockhash expired", async () => {
    const storage = memory();
    const record = stored(storage, "sig-1");
    const dropped = readers(
      async () => null,
      async () => 5_000n
    );
    expect(await reconcileCoverAction(storage, record, dropped, false)).toBe("expired");
    expect(readPendingClaim(storage, OWNER, COVER, "wick")).toBeUndefined();
  });
});
