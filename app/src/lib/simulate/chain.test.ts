import { describe, expect, it } from "vitest";
import { address, generateKeyPairSigner } from "@solana/kit";
import {
  AIRBAG_ERROR__DEMO_WICK_ALREADY_SIMULATED,
  AIRBAG_ERROR__NOT_ACTIVE,
  AIRBAG_PROGRAM_ADDRESS,
  localnetDeployment,
} from "@airbag/sdk";
import {
  buildClaimInstruction,
  buildWickInstruction,
  describeProgramError,
  parseClockTimestamp,
  demoAccounts,
} from "./chain";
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

  it("claim is trigger paying the owner's token account from the DEMO vault", async () => {
    const caller = await generateKeyPairSigner();
    const record = await recordFor(caller.address);
    const instruction = await buildClaimInstruction(caller, record);
    const demo = demoAccounts();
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
