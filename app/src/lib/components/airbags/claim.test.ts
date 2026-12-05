import {
  AIRBAG_ERROR__NO_TOUCH,
  AIRBAG_ERROR__NOT_ACTIVE,
  findAssociatedTokenPda,
  findCoverPda,
  getTriggerInstructionDataDecoder,
  localnetDeployment,
  TOKEN_PROGRAM_ADDRESS,
} from "@airbag/sdk";
import { generateKeyPairSigner, type Address } from "@solana/kit";
import { describe, expect, it, vi } from "vitest";
import {
  buildTriggerInstruction,
  checkClaimNonce,
  mapClaimRejection,
  resolveClaimNonce,
  readPendingClaim,
  reconcilePendingClaim,
  submitClaimOnce,
  type PendingClaim,
} from "./claim";

const owner = "3fFkxEvGUMBQs9G56AYpmf3yWgiNGAyfubfaAywazAvf";

async function coverFor(nonce: bigint, who = owner) {
  const [cover] = await findCoverPda({ owner: who as Address, nonce });
  return cover;
}

describe("claim nonce check", () => {
  it("accepts a saved nonce whose derived cover address matches", async () => {
    const cover = await coverFor(42n);
    expect(await checkClaimNonce(owner, cover, "42")).toEqual({ kind: "ok", nonce: 42n });
  });

  it("refuses a nonce that derives a different cover", async () => {
    const cover = await coverFor(42n);
    expect(await checkClaimNonce(owner, cover, "43")).toEqual({ kind: "mismatch" });
    expect(
      await checkClaimNonce(owner, await coverFor(42n, localnetDeployment.keeper), "42")
    ).toEqual({
      kind: "mismatch",
    });
  });

  it("refuses a malformed or out-of-range nonce without deriving anything", async () => {
    const cover = await coverFor(1n);
    for (const nonce of ["", "-1", "1.5", "abc", "18446744073709551616", "1".repeat(30)]) {
      expect(await checkClaimNonce(owner, cover, nonce)).toEqual({ kind: "mismatch" });
    }
    expect(await checkClaimNonce("not-an-address", cover, "1")).toEqual({ kind: "mismatch" });
  });

  it("reports a cover with no local nonce as missing, so the keeper settles it", async () => {
    expect(await checkClaimNonce(owner, await coverFor(1n), undefined)).toEqual({
      kind: "missing",
    });
  });
});

describe("claim nonce sources", () => {
  it("uses the first source that derives the cover, so a bad local record falls back to the keeper", async () => {
    const cover = await coverFor(42n);
    expect(await resolveClaimNonce(owner, cover, ["42", "7"])).toEqual({ kind: "ok", nonce: 42n });
    expect(await resolveClaimNonce(owner, cover, ["7", "42"])).toEqual({ kind: "ok", nonce: 42n });
    expect(await resolveClaimNonce(owner, cover, [undefined, "42"])).toEqual({
      kind: "ok",
      nonce: 42n,
    });
  });

  it("is missing when no source has a nonce and a mismatch when every one is wrong", async () => {
    const cover = await coverFor(42n);
    expect(await resolveClaimNonce(owner, cover, [undefined, null])).toEqual({ kind: "missing" });
    expect(await resolveClaimNonce(owner, cover, [])).toEqual({ kind: "missing" });
    expect(await resolveClaimNonce(owner, cover, ["7", null, "8"])).toEqual({ kind: "mismatch" });
  });
});

describe("trigger instruction", () => {
  it("passes the nonce and the cover's own accounts", async () => {
    const caller = await generateKeyPairSigner();
    const vault = localnetDeployment.vaults[0]!;
    const cover = await coverFor(42n, caller.address);

    const instruction = await buildTriggerInstruction({
      caller,
      owner: caller.address,
      cover,
      vault: vault.vault,
      assetId: 0,
      nonce: 42n,
    });

    const [ownerToken] = await findAssociatedTokenPda({
      owner: caller.address,
      mint: localnetDeployment.mint as Address,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    });
    expect(instruction.accounts.map((account) => account.address)).toEqual([
      caller.address,
      cover,
      vault.vault,
      caller.address,
      ownerToken,
      vault.tokenAccount,
      localnetDeployment.assets[0]!.tape,
      TOKEN_PROGRAM_ADDRESS,
      localnetDeployment.eventAuthority,
      localnetDeployment.program,
    ]);
    expect(getTriggerInstructionDataDecoder().decode(instruction.data).nonce).toBe(42n);
  });

  it("rejects a vault or asset the deployment does not know", async () => {
    const caller = await generateKeyPairSigner();
    const base = { caller, owner: caller.address, cover: await coverFor(1n), nonce: 1n };
    await expect(
      buildTriggerInstruction({ ...base, vault: caller.address, assetId: 0 })
    ).rejects.toThrow();
    await expect(
      buildTriggerInstruction({ ...base, vault: localnetDeployment.vaults[0]!.vault, assetId: 99 })
    ).rejects.toThrow();
  });
});

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

const claim: PendingClaim = {
  version: 1,
  owner,
  cover: "6NTsnjhGv15v73ZmFnCEFNd763nszNEHMgGraycbh3kM",
  nonce: "42",
  signature: "signature",
  lastValidBlockHeight: "500",
};

describe("claim sends once", () => {
  it("does not send a second time while the first outcome is unknown", async () => {
    const local = storage();
    const send = vi.fn(async () => {});

    expect(await submitClaimOnce(local, owner, claim.cover, async () => claim, send)).toBe(true);
    expect(await submitClaimOnce(local, owner, claim.cover, async () => claim, send)).toBe(false);

    expect(send).toHaveBeenCalledOnce();
    expect(readPendingClaim(local, owner, claim.cover)).toEqual(claim);
  });

  it("stays blocked when the send itself throws, because the transaction may have landed", async () => {
    const local = storage();
    const send = vi.fn(async () => {
      throw new Error("network dropped");
    });

    await expect(
      submitClaimOnce(local, owner, claim.cover, async () => claim, send)
    ).rejects.toThrow("network dropped");
    expect(await submitClaimOnce(local, owner, claim.cover, async () => claim, send)).toBe(false);
    expect(send).toHaveBeenCalledOnce();
  });

  it("reserves nothing when preparing or signing fails before the send", async () => {
    const local = storage();
    await expect(
      submitClaimOnce(
        local,
        owner,
        claim.cover,
        async () => {
          throw new Error("simulation rejected");
        },
        async () => {}
      )
    ).rejects.toThrow("simulation rejected");

    const send = vi.fn(async () => {});
    expect(await submitClaimOnce(local, owner, claim.cover, async () => claim, send)).toBe(true);
  });

  it("blocks different covers independently", async () => {
    const local = storage();
    const other = { ...claim, cover: "AnfpF76gYLsxT9LmX86YrQy2iUEtETpc3heimSiFnBwV" };
    const send = vi.fn(async () => {});

    await submitClaimOnce(local, owner, claim.cover, async () => claim, send);
    expect(await submitClaimOnce(local, owner, other.cover, async () => other, send)).toBe(true);
  });

  it("fails closed on a corrupt claim record", async () => {
    const local = storage();
    local.setItem(`airbag:pending-claim:${owner}:${claim.cover}`, "{broken");
    const send = vi.fn(async () => {});

    await expect(
      submitClaimOnce(local, owner, claim.cover, async () => claim, send)
    ).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("claim outcome", () => {
  async function reserved() {
    const local = storage();
    await submitClaimOnce(
      local,
      owner,
      claim.cover,
      async () => claim,
      async () => {}
    );
    return local;
  }

  it("stays pending while the signature is unknown and the blockhash is still valid", async () => {
    const local = await reserved();
    const result = await reconcilePendingClaim(local, claim, {
      readStatus: async () => null,
      getBlockHeight: async () => 500n,
    });
    expect(result).toEqual({ kind: "pending" });
    expect(readPendingClaim(local, owner, claim.cover)).toEqual(claim);
  });

  it("stays pending when a lookup fails or the status is only processed", async () => {
    const local = await reserved();
    expect(
      await reconcilePendingClaim(local, claim, {
        readStatus: async () => {
          throw new Error("rpc down");
        },
        getBlockHeight: async () => 900n,
      })
    ).toEqual({ kind: "pending" });
    expect(
      await reconcilePendingClaim(local, claim, {
        readStatus: async () => ({ err: null, confirmationStatus: "processed" }),
        getBlockHeight: async () => 900n,
      })
    ).toEqual({ kind: "pending" });
    expect(readPendingClaim(local, owner, claim.cover)).toEqual(claim);
  });

  it("clears the record when the claim is confirmed or finally failed", async () => {
    for (const [status, kind] of [
      [{ err: null, confirmationStatus: "confirmed" as const }, "paid"],
      [
        { err: { InstructionError: [1, { Custom: 9 }] }, confirmationStatus: "finalized" as const },
        "failed",
      ],
    ] as const) {
      const local = await reserved();
      const result = await reconcilePendingClaim(local, claim, {
        readStatus: async () => status,
        getBlockHeight: async () => 400n,
      });
      expect(result.kind).toBe(kind);
      expect(readPendingClaim(local, owner, claim.cover)).toBeUndefined();
    }
  });

  it("expires only after a second status read finds nothing past the last valid block", async () => {
    const local = await reserved();
    const readStatus = vi.fn(async () => null);

    const result = await reconcilePendingClaim(local, claim, {
      readStatus,
      getBlockHeight: async () => 501n,
    });

    expect(result).toEqual({ kind: "expired" });
    expect(readStatus).toHaveBeenCalledTimes(2);
    expect(readPendingClaim(local, owner, claim.cover)).toBeUndefined();
    expect(
      await submitClaimOnce(
        local,
        owner,
        claim.cover,
        async () => claim,
        async () => {}
      )
    ).toBe(true);
  });

  it("treats a transaction that lands during the expiry check as paid", async () => {
    const local = await reserved();
    let reads = 0;
    const result = await reconcilePendingClaim(local, claim, {
      readStatus: async () =>
        ++reads === 1 ? null : { err: null, confirmationStatus: "confirmed" },
      getBlockHeight: async () => 501n,
    });
    expect(result).toEqual({ kind: "paid" });
  });
});

describe("claim rejection", () => {
  it("explains the two expected refusals and falls back for anything else", () => {
    const custom = (code: number) => ({ InstructionError: [0, { Custom: code }] });
    expect(mapClaimRejection(custom(AIRBAG_ERROR__NO_TOUCH))).toMatch(/no qualifying price/);
    expect(mapClaimRejection(custom(AIRBAG_ERROR__NOT_ACTIVE))).toMatch(/no longer active/);
    expect(mapClaimRejection(custom(1))).toMatch(/did not accept/);
    expect(mapClaimRejection("BlockhashNotFound")).toMatch(/did not accept/);
    expect(mapClaimRejection(null)).toMatch(/did not accept/);
  });
});

describe("overlapping claim reconciliations", () => {
  const second: PendingClaim = { ...claim, signature: "signature-b", lastValidBlockHeight: "900" };

  it("never clears a newer claim's guard, so no extra trigger is sent", async () => {
    const local = storage();
    const send = vi.fn(async () => {});
    await submitClaimOnce(local, owner, claim.cover, async () => claim, send);

    // An older reconciliation of claim A is still waiting on its RPC reads.
    let releaseStatus = () => {};
    let reads = 0;
    const slow = reconcilePendingClaim(local, claim, {
      readStatus: () =>
        ++reads === 1
          ? new Promise((resolve) => (releaseStatus = () => resolve(null)))
          : Promise.resolve(null),
      getBlockHeight: async () => 501n,
    });

    // Meanwhile another reconciliation expires A and a new claim B is sent.
    expect(
      await reconcilePendingClaim(local, claim, {
        readStatus: async () => null,
        getBlockHeight: async () => 501n,
      })
    ).toEqual({ kind: "expired" });
    await submitClaimOnce(local, owner, claim.cover, async () => second, send);
    expect(send).toHaveBeenCalledTimes(2);

    releaseStatus();
    expect(await slow).toEqual({ kind: "pending" });

    expect(readPendingClaim(local, owner, claim.cover)).toEqual(second);
    expect(await submitClaimOnce(local, owner, claim.cover, async () => second, send)).toBe(false);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("does not report an old claim's final status as the outcome while a newer claim is pending", async () => {
    const local = storage();
    await submitClaimOnce(
      local,
      owner,
      claim.cover,
      async () => second,
      async () => {}
    );

    const result = await reconcilePendingClaim(local, claim, {
      readStatus: async () => ({ err: null, confirmationStatus: "confirmed" }),
      getBlockHeight: async () => 400n,
    });

    expect(result).toEqual({ kind: "pending" });
    expect(readPendingClaim(local, owner, claim.cover)).toEqual(second);
  });

  it("still settles when its own record was already cleared by another tab", async () => {
    const local = storage();
    const result = await reconcilePendingClaim(local, claim, {
      readStatus: async () => ({ err: null, confirmationStatus: "confirmed" }),
      getBlockHeight: async () => 400n,
    });
    expect(result).toEqual({ kind: "paid" });
  });
});
