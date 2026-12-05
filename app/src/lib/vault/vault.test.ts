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
  it("previews minted shares and rounds withdraw shares up", () => {
    expect(previewAction("deposit", 20n, 120n, 0n, 100n, 10n, 30n).shares).toBe(16n);
    expect(previewAction("withdraw", 2n, 7n, 0n, 10n, 10n, 0n).shares).toBe(3n);
    expect(previewAction("deposit", 1n, 100n, 0n, 1n, 0n, 10n).error).toBeTruthy();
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
