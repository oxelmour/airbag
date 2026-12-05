import { describe, expect, it } from "vitest";
import { TOKEN_PROGRAM_ADDRESS, findAssociatedTokenPda, localnetDeployment } from "@airbag/sdk";
import { address } from "@solana/kit";

import { readBalances, readUsdcBalance } from "./balances.js";

const owner = localnetDeployment.faucet;
const mint = localnetDeployment.mint;

async function ownerAta() {
  const [ata] = await findAssociatedTokenPda({
    owner: address(owner),
    mint: address(mint),
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  return ata;
}

type Calls = { method: string; args: unknown[] }[];

/** A fake Kit RPC: each method returns `{ send }` and records its arguments. */
function fakeRpc(handlers: Record<string, (...args: never[]) => Promise<unknown>>) {
  const calls: Calls = [];
  const rpc = new Proxy(
    {},
    {
      get:
        (_target, method: string) =>
        (...args: unknown[]) => {
          calls.push({ method, args });
          return {
            send: () => {
              const handler = handlers[method];
              if (!handler) return Promise.reject(new Error(`unexpected ${method}`));
              return handler(...(args as never[]));
            },
          };
        },
    }
  );
  return { rpc: rpc as never, calls };
}

const balance = (amount: string, decimals = 6) => ({ value: { amount, decimals } });
const outage = async () => {
  throw new Error("RPC unavailable");
};

describe("readUsdcBalance", () => {
  it("reads the derived associated token account with getTokenAccountBalance", async () => {
    const { rpc, calls } = fakeRpc({ getTokenAccountBalance: async () => balance("1059900000") });
    expect(await readUsdcBalance(rpc, owner)).toBe(1_059_900_000n);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe("getTokenAccountBalance");
    expect(calls[0]!.args[0]).toBe(await ownerAta());
  });

  it("never calls getTokenAccountsByOwner, which the production RPC rejects", async () => {
    const { rpc, calls } = fakeRpc({ getTokenAccountBalance: async () => balance("1") });
    await readUsdcBalance(rpc, owner);
    expect(calls.map((call) => call.method)).not.toContain("getTokenAccountsByOwner");
  });

  it("returns 0 when the associated token account does not exist", async () => {
    const { rpc, calls } = fakeRpc({
      getTokenAccountBalance: async () => {
        throw new Error("Invalid param: could not find account");
      },
      getAccountInfo: async () => ({ value: null }),
    });
    expect(await readUsdcBalance(rpc, owner)).toBe(0n);
    expect(calls.map((call) => call.method)).toEqual(["getTokenAccountBalance", "getAccountInfo"]);
    expect(calls[1]!.args[0]).toBe(await ownerAta());
  });

  it("throws on an RPC error when the account may exist, never reporting 0", async () => {
    const { rpc } = fakeRpc({
      getTokenAccountBalance: outage,
      getAccountInfo: async () => ({ value: { owner: TOKEN_PROGRAM_ADDRESS } }),
    });
    await expect(readUsdcBalance(rpc, owner)).rejects.toThrow("RPC unavailable");
  });

  it("throws the original error when the existence check also fails", async () => {
    const { rpc } = fakeRpc({ getTokenAccountBalance: outage, getAccountInfo: outage });
    await expect(readUsdcBalance(rpc, owner)).rejects.toThrow("RPC unavailable");
  });

  it("rejects malformed amounts and wrong decimals instead of showing a false balance", async () => {
    for (const bad of [balance("NaN"), balance("-1"), balance("1", 9), { value: {} }]) {
      const { rpc } = fakeRpc({
        getTokenAccountBalance: async () => bad,
        getAccountInfo: async () => ({ value: { owner: TOKEN_PROGRAM_ADDRESS } }),
      });
      await expect(readUsdcBalance(rpc, owner)).rejects.toThrow("Invalid token balance response");
    }
  });
});

describe("readBalances", () => {
  const sol = async () => ({ value: 10_000_000n });
  const usdc = async () => balance("1000000000");

  it("reads SOL and aUSDC", async () => {
    const { rpc } = fakeRpc({ getBalance: sol, getTokenAccountBalance: usdc });
    expect(await readBalances(rpc, owner, {})).toEqual({
      balances: { sol: 10_000_000n, usdc: 1_000_000_000n },
      failed: false,
    });
  });

  it("keeps the previous aUSDC when only its read fails, and still updates SOL", async () => {
    const { rpc } = fakeRpc({
      getBalance: sol,
      getTokenAccountBalance: outage,
      getAccountInfo: outage,
    });
    expect(await readBalances(rpc, owner, { sol: 1n, usdc: 5_000_000n })).toEqual({
      balances: { sol: 10_000_000n, usdc: 5_000_000n },
      failed: true,
    });
  });

  it("keeps the previous SOL when only its read fails", async () => {
    const { rpc } = fakeRpc({ getBalance: outage, getTokenAccountBalance: usdc });
    expect(await readBalances(rpc, owner, { sol: 7n, usdc: 1n })).toEqual({
      balances: { sol: 7n, usdc: 1_000_000_000n },
      failed: true,
    });
  });

  it("keeps both previous values when everything fails, and recovers on the next read", async () => {
    const failing = fakeRpc({
      getBalance: outage,
      getTokenAccountBalance: outage,
      getAccountInfo: outage,
    });
    const first = await readBalances(failing.rpc, owner, { sol: 7n, usdc: 9n });
    expect(first).toEqual({ balances: { sol: 7n, usdc: 9n }, failed: true });
    const healthy = fakeRpc({ getBalance: sol, getTokenAccountBalance: usdc });
    expect(await readBalances(healthy.rpc, owner, first.balances)).toEqual({
      balances: { sol: 10_000_000n, usdc: 1_000_000_000n },
      failed: false,
    });
  });

  it("leaves a never-read balance unset instead of inventing a zero", async () => {
    const { rpc } = fakeRpc({
      getBalance: outage,
      getTokenAccountBalance: outage,
      getAccountInfo: outage,
    });
    expect(await readBalances(rpc, owner, {})).toEqual({ balances: {}, failed: true });
  });

  it("shows 0 aUSDC for a new wallet whose token account does not exist yet", async () => {
    const { rpc } = fakeRpc({
      getBalance: sol,
      getTokenAccountBalance: outage,
      getAccountInfo: async () => ({ value: null }),
    });
    expect(await readBalances(rpc, owner, {})).toEqual({
      balances: { sol: 10_000_000n, usdc: 0n },
      failed: false,
    });
  });

  it("issues its reads together", async () => {
    const order: string[] = [];
    const { rpc } = fakeRpc({
      getBalance: async () => (order.push("sol"), { value: 1n }),
      getTokenAccountBalance: async () => (order.push("usdc"), balance("1")),
    });
    await readBalances(rpc, owner, {});
    expect(order.sort()).toEqual(["sol", "usdc"]);
  });
});
