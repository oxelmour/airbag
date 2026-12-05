import { describe, expect, it, vi } from "vitest";
import { readPositionLink } from "./position-link";
import {
  clearPendingPurchase,
  reconcilePendingPurchase,
  readCoverNonce,
  submitPurchaseOnce,
  type PendingCoverPurchase,
} from "./pending-purchase.js";

const pending: PendingCoverPurchase = {
  version: 1,
  owner: "wallet",
  cover: "11111111111111111111111111111111",
  vault: "vault",
  nonce: "42",
  signature: "signature",
  asset: "SOL",
  side: "long",
  limit: "14000000000",
  windowSecs: "86400",
  payout: "60000000",
  premium: "1000000",
  lastValidBlockHeight: "500",
};

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
}

describe("pending cover purchase", () => {
  it("preserves the imported wallet link after confirmation and clearing the pending purchase", async () => {
    const localStorage = storage();
    const positionLink = {
      wallet: "11111111111111111111111111111111",
      venue: "pacifica",
      asset: "SOL",
      side: "long",
    } as const;
    const purchase = { ...pending, positionLink };
    await submitPurchaseOnce(
      localStorage,
      pending.owner,
      async () => purchase,
      async () => {}
    );
    expect(JSON.parse(localStorage.getItem("airbag:pending-cover:wallet")!).positionLink).toEqual(
      positionLink
    );
    expect(readPositionLink(localStorage, pending.owner, pending.cover)).toEqual(positionLink);
    const result = await reconcilePendingPurchase(localStorage, purchase, {
      readCover: async () => ({}),
      readStatus: async () => null,
      getBlockHeight: async () => 400n,
    });
    expect(result.kind).toBe("confirmed");
    expect(localStorage.getItem("airbag:pending-cover:wallet")).toBeNull();
    expect(readPositionLink(localStorage, pending.owner, pending.cover)).toEqual(positionLink);
    expect(readPositionLink(localStorage, "another-owner", pending.cover)).toBeUndefined();
  });
  it("keeps a submitted purchase blocked when status lookup fails", async () => {
    const localStorage = storage();
    const send = vi.fn(async () => {
      const current = JSON.parse(
        localStorage.getItem("airbag:pending-cover:wallet") ?? "null"
      ) as PendingCoverPurchase;
      const result = await reconcilePendingPurchase(localStorage, current, {
        readCover: async () => undefined,
        readStatus: async () => {
          throw new Error("status lookup failed");
        },
        getBlockHeight: async () => 400n,
      });
      expect(result).toEqual({ kind: "pending" });
      throw new Error("status lookup failed after submission");
    });

    await expect(
      submitPurchaseOnce(localStorage, "wallet", async () => pending, send)
    ).rejects.toThrow("status lookup failed");
    await expect(
      submitPurchaseOnce(localStorage, "wallet", async () => pending, send)
    ).resolves.toBe(false);

    expect(send).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("airbag:pending-cover:wallet")).not.toBeNull();
  });

  it("keeps a processed-commitment error pending", async () => {
    const localStorage = storage();
    await submitPurchaseOnce(
      localStorage,
      "wallet",
      async () => pending,
      async () => {}
    );

    const result = await reconcilePendingPurchase(localStorage, pending, {
      readCover: async () => undefined,
      readStatus: async () => ({
        err: { InstructionError: [1, { Custom: 1 }] },
        confirmationStatus: "processed",
      }),
      getBlockHeight: async () => 400n,
    });

    expect(result).toEqual({ kind: "pending" });
    expect(localStorage.getItem("airbag:pending-cover:wallet")).not.toBeNull();
  });

  it("clears a final failed signature when no cover exists", async () => {
    const localStorage = storage();
    await submitPurchaseOnce(
      localStorage,
      "wallet",
      async () => pending,
      async () => {}
    );

    const result = await reconcilePendingPurchase(localStorage, pending, {
      readCover: async () => undefined,
      readStatus: async () => ({
        err: { InstructionError: [1, { Custom: 1 }] },
        confirmationStatus: "confirmed",
      }),
      getBlockHeight: async () => 400n,
    });

    expect(result.kind).toBe("failed");
    expect(localStorage.getItem("airbag:pending-cover:wallet")).toBeNull();
  });

  it("keeps a successful signature pending until its cover account is visible", async () => {
    const localStorage = storage();
    await submitPurchaseOnce(
      localStorage,
      "wallet",
      async () => pending,
      async () => {}
    );

    const result = await reconcilePendingPurchase(localStorage, pending, {
      readCover: async () => undefined,
      readStatus: async () => ({ err: null, confirmationStatus: "confirmed" }),
      getBlockHeight: async () => 501n,
    });

    expect(result).toEqual({ kind: "pending" });
    expect(localStorage.getItem("airbag:pending-cover:wallet")).not.toBeNull();
  });

  it("finds a cover that appears after the initial read and before expiry resolution", async () => {
    const localStorage = storage();
    const send = vi.fn(async () => {});
    await submitPurchaseOnce(localStorage, "wallet", async () => pending, send);
    const calls: string[] = [];
    let coverReads = 0;
    const readCover = vi.fn().mockImplementation(async () => {
      calls.push("cover");
      coverReads++;
      return coverReads === 1 ? undefined : { premium: "1000000" };
    });

    const result = await reconcilePendingPurchase(localStorage, pending, {
      readCover,
      readStatus: async () => {
        calls.push("status");
        return null;
      },
      getBlockHeight: async () => {
        calls.push("height");
        return 501n;
      },
    });

    expect(result).toEqual({ kind: "confirmed", cover: { premium: "1000000" } });
    expect(readCover).toHaveBeenCalledTimes(2);
    expect(calls).toEqual(["cover", "status", "height", "cover"]);
    expect(send).toHaveBeenCalledOnce();
    expect(localStorage.getItem("airbag:pending-cover:wallet")).toBeNull();
  });

  it("keeps an unexpired purchase pending without a second cover read", async () => {
    const localStorage = storage();
    await submitPurchaseOnce(
      localStorage,
      "wallet",
      async () => pending,
      async () => {}
    );
    const readCover = vi.fn(async () => undefined);

    const result = await reconcilePendingPurchase(localStorage, pending, {
      readCover,
      readStatus: async () => null,
      getBlockHeight: async () => 500n,
    });

    expect(result).toEqual({ kind: "pending" });
    expect(readCover).toHaveBeenCalledOnce();
    expect(localStorage.getItem("airbag:pending-cover:wallet")).not.toBeNull();
  });

  it("resolves and clears a pending purchase when its cover account exists", async () => {
    const localStorage = storage();
    await submitPurchaseOnce(
      localStorage,
      "wallet",
      async () => pending,
      async () => {}
    );

    const result = await reconcilePendingPurchase(localStorage, pending, {
      readCover: async () => ({ premium: "1000000" }),
      readStatus: async () => {
        throw new Error("status RPC is unnecessary");
      },
      getBlockHeight: async () => 400n,
    });

    expect(result).toEqual({ kind: "confirmed", cover: { premium: "1000000" } });
    expect(localStorage.getItem("airbag:pending-cover:wallet")).toBeNull();
    expect(readCoverNonce(localStorage, "wallet", pending.cover)).toBe("42");
  });

  it("keeps the nonce of a cover found only after the purchase window expired", async () => {
    const localStorage = storage();
    await submitPurchaseOnce(
      localStorage,
      "wallet",
      async () => pending,
      async () => {}
    );
    let reads = 0;

    await reconcilePendingPurchase(localStorage, pending, {
      readCover: async () => (++reads === 1 ? undefined : { premium: "1000000" }),
      readStatus: async () => null,
      getBlockHeight: async () => 501n,
    });

    expect(readCoverNonce(localStorage, "wallet", pending.cover)).toBe("42");
  });

  it("keeps earlier cover nonces and does not save one for a failed purchase", async () => {
    const localStorage = storage();
    const earlier = { ...pending, cover: "22222222222222222222222222222222", nonce: "7" };
    await submitPurchaseOnce(
      localStorage,
      "wallet",
      async () => earlier,
      async () => {}
    );
    await reconcilePendingPurchase(localStorage, earlier, {
      readCover: async () => ({}),
      readStatus: async () => null,
      getBlockHeight: async () => 400n,
    });
    await submitPurchaseOnce(
      localStorage,
      "wallet",
      async () => pending,
      async () => {}
    );
    await reconcilePendingPurchase(localStorage, pending, {
      readCover: async () => undefined,
      readStatus: async () => ({
        err: { InstructionError: [1, { Custom: 1 }] },
        confirmationStatus: "confirmed",
      }),
      getBlockHeight: async () => 400n,
    });

    expect(readCoverNonce(localStorage, "wallet", earlier.cover)).toBe("7");
    expect(readCoverNonce(localStorage, "wallet", pending.cover)).toBeUndefined();
  });

  it("still confirms a purchase when the saved nonce record is corrupt", async () => {
    const localStorage = storage();
    localStorage.setItem("airbag:cover-nonces:wallet", "{not json");
    await submitPurchaseOnce(
      localStorage,
      "wallet",
      async () => pending,
      async () => {}
    );

    const result = await reconcilePendingPurchase(localStorage, pending, {
      readCover: async () => ({ premium: "1000000" }),
      readStatus: async () => null,
      getBlockHeight: async () => 400n,
    });

    expect(result.kind).toBe("confirmed");
    expect(readCoverNonce(localStorage, "wallet", pending.cover)).toBe("42");
  });

  it("clears an expired transaction with no cover so a retry can start", async () => {
    const localStorage = storage();
    await submitPurchaseOnce(
      localStorage,
      "wallet",
      async () => pending,
      async () => {}
    );
    const readCover = vi.fn(async () => undefined);

    const result = await reconcilePendingPurchase(localStorage, pending, {
      readCover,
      readStatus: async () => null,
      getBlockHeight: async () => 501n,
    });
    const send = vi.fn(async () => {});
    const retry = await submitPurchaseOnce(localStorage, "wallet", async () => pending, send);

    expect(result).toEqual({ kind: "expired" });
    expect(readCover).toHaveBeenCalledTimes(2);
    expect(retry).toBe(true);
    expect(send).toHaveBeenCalledOnce();
  });

  it("does not reserve a purchase when signing is rejected before submit", async () => {
    const localStorage = storage();
    const send = vi.fn(async () => {});
    await expect(
      submitPurchaseOnce(
        localStorage,
        "wallet",
        async () => {
          throw new Error("User rejected the request");
        },
        send
      )
    ).rejects.toThrow("User rejected");
    const retry = await submitPurchaseOnce(localStorage, "wallet", async () => pending, send);

    expect(retry).toBe(true);
    expect(send).toHaveBeenCalledOnce();
  });

  it("clears only the matching purchase reservation", async () => {
    const localStorage = storage();
    await submitPurchaseOnce(
      localStorage,
      "wallet",
      async () => pending,
      async () => {}
    );

    expect(clearPendingPurchase(localStorage, { ...pending, nonce: "different" })).toBe(false);
    expect(clearPendingPurchase(localStorage, pending)).toBe(true);
  });

  it("fails closed when the persisted purchase record is malformed", async () => {
    const localStorage = storage();
    localStorage.setItem("airbag:pending-cover:wallet", '{"signature":"bad"}');
    const send = vi.fn(async () => {});

    await expect(
      submitPurchaseOnce(localStorage, "wallet", async () => pending, send)
    ).rejects.toThrow("pending purchase is invalid");

    expect(send).not.toHaveBeenCalled();
  });
});
