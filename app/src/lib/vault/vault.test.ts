import { describe, expect, it } from "vitest";
import { parseAmount, vaultMath, previewAction } from "./vault";
import { readPending, submitOnce, reconcile } from "./pending";

describe("Vault money", () => {
  it("prices empty shares at one and includes premiums and losses", () => {
    expect(vaultMath(0n, 0n, 0n, 0n).price).toBe(1_000_000n);
    expect(vaultMath(120n, 0n, 100n, 10n).value).toBe(12n);
    expect(vaultMath(80n, 0n, 100n, 10n).price).toBe(800_000n);
  });
  it("caps withdrawal to owned shares and unlocked custody, including rounding", () => {
    expect(vaultMath(100n, 90n, 100n, 50n).maxWithdraw).toBe(10n);
    expect(vaultMath(100n, 0n, 100n, 2n).maxWithdraw).toBe(2n);
    expect(vaultMath(7n, 5n, 10n, 10n).maxShares).toBe(4n);
    expect(vaultMath(7n, 5n, 10n, 10n).maxWithdraw).toBe(2n);
    expect(previewAction("withdraw", 11n, 100n, 90n, 100n, 50n, 0n).error).toContain(
      "InsufficientUnlocked"
    );
  });
  it("previews minted shares and rounds withdraw shares down", () => {
    expect(previewAction("deposit", 20n, 120n, 0n, 100n, 10n, 30n).shares).toBe(16n);
    expect(previewAction("withdraw", 2n, 7n, 0n, 10n, 10n, 0n).shares).toBe(2n);
    expect(previewAction("deposit", 1n, 100n, 0n, 1n, 0n, 10n).error).toBeTruthy();
  });
  it("never withdraws more than entered on either side of a share boundary", () => {
    for (const amount of [999_998n, 999_999n, 1_000_000n, 1_000_001n, 1_000_002n]) {
      const quote = previewAction(
        "withdraw",
        amount,
        150_000_000n,
        0n,
        100_000_000n,
        100_000_000n,
        0n
      );
      expect(quote.shares).toBe((amount * 100_000_000n) / 150_000_000n);
      expect(quote.transfer).toBe((quote.shares * 150_000_000n) / 100_000_000n);
      expect(quote.transfer).toBeLessThanOrEqual(amount);
    }
  });
  it("matches the program payout without overspending across small integer states", () => {
    for (let total = 1n; total <= 12n; total++)
      for (let supply = 1n; supply <= 12n; supply++) {
        for (let amount = 1n; amount <= total; amount++) {
          const quote = previewAction("withdraw", amount, total, 0n, supply, supply, 0n);
          expect(quote.transfer).toBe((quote.shares * total) / supply);
          expect(quote.transfer).toBeLessThanOrEqual(amount);
          if (quote.transfer === 0n) expect(quote.error).toBeTruthy();
        }
      }
  });
  it("parses six decimals exactly without floating point or u64 overflow", () => {
    expect(parseAmount("100.000001")).toBe(100_000_001n);
    for (const bad of ["-1", "1e3", "NaN", "0.0000001", "18446744073710"])
      expect(parseAmount(bad)).toBeNull();
  });
});

function storage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
}
const pending = {
  owner: "owner",
  signature: "signature",
  action: "deposit" as const,
  amount: "100",
  shares: "100",
  lastValidBlockHeight: "100",
  beforeShares: "20",
};
describe("Vault fail-closed sends", () => {
  it("persists before send, blocks a retry after transport failure and reload", async () => {
    const saved = storage();
    await expect(
      submitOnce(saved, pending, async () => {
        expect(readPending(saved, "owner")).toEqual(pending);
        throw Error("timeout");
      })
    ).rejects.toThrow("timeout");
    expect(
      await submitOnce(saved, pending, async () => {
        throw Error("must not send");
      })
    ).toBe(false);
    expect(readPending(saved, "owner")).toEqual(pending);
  });
  it("keeps missing, processed and failed status lookups pending", async () => {
    const saved = storage();
    await submitOnce(saved, pending, async () => {});
    for (const status of [null, { err: null, confirmationStatus: "processed" }]) {
      expect(await reconcile(saved, pending, async () => status)).toBe("pending");
    }
    expect(
      await reconcile(saved, pending, async () => {
        throw Error("offline");
      })
    ).toBe("pending");
    expect(readPending(saved, "owner")).toEqual(pending);
  });
  it("only releases the send guard after confirmed success or failure", async () => {
    for (const err of [null, { InstructionError: [0, "failure"] }]) {
      const saved = storage();
      await submitOnce(saved, pending, async () => {});
      expect(
        await reconcile(saved, pending, async () => ({ err, confirmationStatus: "confirmed" }))
      ).toBe(err ? "failed" : "confirmed");
      expect(readPending(saved, "owner")).toBeNull();
    }
  });
  it("fails closed when storage is corrupt or unavailable", async () => {
    const saved = storage();
    saved.setItem("airbag:pending-vault:owner", "{}");
    expect(() => readPending(saved, "owner")).toThrow();
    await expect(
      submitOnce(
        {
          ...storage(),
          setItem: () => {
            throw Error("storage disabled");
          },
        },
        pending,
        async () => {
          throw Error("must not send");
        }
      )
    ).rejects.toThrow("storage disabled");
  });
});

describe("Vault expired sends", () => {
  it("releases a missing signature only after finalized expiry and a fresh no-effect read", async () => {
    const saved = storage();
    await submitOnce(saved, pending, async () => {});
    const reads: string[] = [];
    expect(
      await reconcile(
        saved,
        pending,
        async () => {
          reads.push("status");
          return null;
        },
        {
          getBlockHeight: async () => {
            reads.push("height");
            return 101n;
          },
          readShares: async () => {
            reads.push("shares");
            return 20n;
          },
        }
      )
    ).toBe("expired");
    expect(reads).toEqual(["status", "height", "shares", "status"]);
    expect(readPending(saved, pending.owner)).toBeNull();
  });
  it("keeps the guard before expiry, after effects, or when fresh reads fail", async () => {
    for (const [height, shares] of [
      [100n, 20n],
      [101n, 120n],
      [101n, null],
    ]) {
      const saved = storage();
      await submitOnce(saved, pending, async () => {});
      expect(
        await reconcile(saved, pending, async () => null, {
          getBlockHeight: async () => height!,
          readShares: async () => {
            if (shares === null) throw Error("offline");
            return shares!;
          },
        })
      ).toBe("pending");
      expect(readPending(saved, pending.owner)).toEqual(pending);
    }
  });
  it("does not expire a processed signature or one that confirms during the fresh read", async () => {
    for (const confirmationStatus of ["processed", "confirmed"]) {
      const saved = storage();
      await submitOnce(saved, pending, async () => {});
      let calls = 0;
      expect(
        await reconcile(
          saved,
          pending,
          async () => (++calls === 1 ? null : { err: null, confirmationStatus }),
          {
            getBlockHeight: async () => 101n,
            readShares: async () => 20n,
          }
        )
      ).toBe(confirmationStatus === "confirmed" ? "confirmed" : "pending");
    }
  });
  it("keeps legacy records without expiry evidence blocked", async () => {
    const saved = storage();
    const legacy = {
      owner: "owner",
      signature: "sig",
      action: "deposit" as const,
      amount: "1",
      shares: "1",
    };
    await submitOnce(saved, legacy, async () => {});
    expect(
      await reconcile(saved, legacy, async () => null, {
        getBlockHeight: async () => 999n,
        readShares: async () => 0n,
      })
    ).toBe("pending");
  });
});
