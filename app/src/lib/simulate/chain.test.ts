import { describe, expect, it, vi } from "vitest";
import { address, generateKeyPairSigner } from "@solana/kit";
import {
  AIRBAG_ERROR__DEMO_WICK_ALREADY_SIMULATED,
  AIRBAG_ERROR__NOT_ACTIVE,
  AIRBAG_PROGRAM_ADDRESS,
  localnetDeployment,
} from "@airbag/sdk";
import {
  broadcast,
  buildWickInstruction,
  describeProgramError,
  parseClockTimestamp,
  prepareTransaction,
  readUsdc,
  demoAccounts,
} from "./chain";
import { buildTriggerInstruction } from "../components/airbags/claim";
import type { DemoRecord } from "./demo-record";

async function recordFor(owner: string): Promise<DemoRecord> {
  return {
    version: 1,
    owner,
    cover: localnetDeployment.faucet,
    vault: demoAccounts().vault.vault,
    nonce: "42",
    limit: "14700000000",
    payout: "60000000",
    premium: "2500000",
    baseline: "97500000",
  };
}

describe("describeProgramError", () => {
  it("maps simulate_wick and trigger rejections", () => {
    expect(
      describeProgramError({ InstructionError: [0, { Custom: AIRBAG_ERROR__NOT_ACTIVE }] })
    ).toMatch(/not active/);
    expect(
      describeProgramError({
        InstructionError: [0, { Custom: AIRBAG_ERROR__DEMO_WICK_ALREADY_SIMULATED }],
      })
    ).toMatch(/already been simulated/);
  });

  it("leaves unknown errors to the caller", () => {
    expect(describeProgramError({ InstructionError: [0, { Custom: 9999 }] })).toBeUndefined();
    expect(describeProgramError("boom")).toBeUndefined();
    expect(describeProgramError(null)).toBeUndefined();
  });
});

describe("demo instructions", () => {
  it("simulate_wick targets the saved cover, the DEMO asset and the DEMO tape", async () => {
    const caller = await generateKeyPairSigner();
    const record = await recordFor(caller.address);
    const instruction = buildWickInstruction(caller, record);
    const demo = demoAccounts();
    expect(instruction.programAddress).toBe(AIRBAG_PROGRAM_ADDRESS);
    expect(instruction.accounts?.map((meta) => meta.address)).toEqual([
      caller.address,
      address(record.cover),
      demo.asset,
      demo.tape,
      address(localnetDeployment.eventAuthority),
      address(AIRBAG_PROGRAM_ADDRESS),
    ]);
    expect(Array.from(instruction.data!.slice(1))).toEqual([42, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("claim reuses the My Airbags trigger builder with the DEMO vault, tape and saved nonce", async () => {
    const caller = await generateKeyPairSigner();
    const record = await recordFor(caller.address);
    const demo = demoAccounts();
    const instruction = await buildTriggerInstruction({
      caller,
      owner: record.owner,
      cover: record.cover,
      vault: record.vault,
      assetId: 3,
      nonce: BigInt(record.nonce),
    });
    const metas = instruction.accounts!.map((meta) => meta.address);
    expect(metas[0]).toBe(caller.address);
    expect(metas[1]).toBe(address(record.cover));
    expect(metas[2]).toBe(address(demo.vault.vault));
    expect(metas[3]).toBe(caller.address);
    expect(metas[5]).toBe(address(demo.vault.tokenAccount));
    expect(metas[6]).toBe(demo.tape);
    expect(Array.from(instruction.data!.slice(1))).toEqual([42, 0, 0, 0, 0, 0, 0, 0]);
  });
});
describe("parseClockTimestamp", () => {
  it("reads unix_timestamp from the Clock sysvar layout", () => {
    const data = new Uint8Array(40);
    new DataView(data.buffer).setBigInt64(32, 1_796_439_007n, true);
    expect(parseClockTimestamp(data)).toBe(1_796_439_007);
  });

  it("rejects a truncated account", () => {
    expect(() => parseClockTimestamp(new Uint8Array(16))).toThrow("clock");
  });
});

describe("readUsdc", () => {
  const mint = localnetDeployment.mint;
  const owner = localnetDeployment.faucet;
  const account = (amount: string) => ({
    account: {
      data: {
        program: "spl-token",
        parsed: { info: { mint, tokenAmount: { amount, decimals: 6 } } },
      },
    },
  });
  const fakeRpc = (send: () => Promise<unknown>) =>
    ({ getTokenAccountsByOwner: () => ({ send }) }) as never;

  it("reads the owner's aUSDC balance", async () => {
    expect(
      await readUsdc(
        fakeRpc(async () => ({ value: [account("1059900000")] })),
        owner
      )
    ).toBe(1_059_900_000n);
  });

  it("returns zero only when the owner really has no token account", async () => {
    expect(
      await readUsdc(
        fakeRpc(async () => ({ value: [] })),
        owner
      )
    ).toBe(0n);
  });

  it("throws on an RPC failure instead of reporting a zero balance (review reproduction)", async () => {
    const failing = fakeRpc(async () => {
      throw new Error("RPC unavailable");
    });
    await expect(readUsdc(failing, owner)).rejects.toThrow("RPC unavailable");
  });

  it("throws on a malformed response instead of reporting a zero balance", async () => {
    await expect(
      readUsdc(
        fakeRpc(async () => ({ nope: true })),
        owner
      )
    ).rejects.toThrow();
  });
});
describe("prepareTransaction and broadcast", () => {
  const fakeRpc = (overrides: Record<string, () => Promise<unknown>>) =>
    new Proxy(
      {},
      {
        get: (_target, method: string) => () => ({
          send: overrides[method] ?? (async () => ({})),
        }),
      }
    ) as never;

  it("simulates and signs without sending, returning the signature and lifetime", async () => {
    const signer = await generateKeyPairSigner();
    const record = await recordFor(signer.address);
    const sent = vi.fn(async () => "sig");
    const rpc = fakeRpc({
      getLatestBlockhash: async () => ({
        value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 777n },
      }),
      simulateTransaction: async () => ({ value: { err: null } }),
      sendTransaction: sent,
    });
    const prepared = await prepareTransaction(
      rpc,
      signer,
      [buildWickInstruction(signer, record)],
      describeProgramError,
      "The wick could not be simulated."
    );
    expect(prepared.lastValidBlockHeight).toBe("777");
    expect(prepared.signature).toMatch(/^[1-9A-HJ-NP-Za-km-z]{64,90}$/);
    expect(sent).not.toHaveBeenCalled();
    await broadcast(rpc, prepared);
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("throws the mapped program message before anything is signed when simulation fails", async () => {
    const signer = await generateKeyPairSigner();
    const record = await recordFor(signer.address);
    const sent = vi.fn(async () => "sig");
    const rpc = fakeRpc({
      getLatestBlockhash: async () => ({
        value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1n },
      }),
      simulateTransaction: async () => ({
        value: { err: { InstructionError: [0, { Custom: AIRBAG_ERROR__NOT_ACTIVE }] } },
      }),
      sendTransaction: sent,
    });
    await expect(
      prepareTransaction(
        rpc,
        signer,
        [buildWickInstruction(signer, record)],
        describeProgramError,
        "fallback"
      )
    ).rejects.toThrow(/not active/);
    expect(sent).not.toHaveBeenCalled();
  });
});
