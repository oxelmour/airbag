import { describe, expect, it } from "vitest";
import { generateKeyPairSigner, getBase58Decoder, AccountRole, address } from "@solana/kit";
import {
  localnetDeployment,
  getBuyCoverInstructionDataEncoder,
  getTriggerInstructionDataDecoder,
  getExpireInstructionDataDecoder,
  type Cover,
} from "@airbag/sdk";
import { buildAction, purchaseNonce } from "./transactions.js";
import type { OracleAsset } from "./accounts.js";

describe("keeper transaction building", () => {
  it("recovers arbitrary purchase nonces and rejects other instructions", () => {
    const bytes = getBuyCoverInstructionDataEncoder().encode({
      nonce: 991337n,
      side: 0,
      limit: 14700000000n,
      windowSecs: 300n,
      payout: 10000000n,
      maxPremium: 1000000n,
    });
    expect(purchaseNonce(getBase58Decoder().decode(bytes))).toBe(991337n);
    expect(purchaseNonce("1")).toBeNull();
  });
  it("uses the observe helper account groups and settlement owner accounts", async () => {
    const signer = await generateKeyPairSigner();
    const deployment = localnetDeployment;
    const asset = {
      assetId: 3,
      tape: address(deployment.assets[3].tape),
      pythAccount: address(deployment.program),
      chainlinkAccount: address(deployment.program),
    } as OracleAsset;
    const observe = await buildAction({ type: "observe", assetIds: [3] }, signer, deployment, [
      asset,
    ]);
    expect(observe.accounts?.map((a) => a.role)).toEqual([
      AccountRole.READONLY_SIGNER,
      AccountRole.READONLY,
      AccountRole.READONLY,
      AccountRole.WRITABLE,
      AccountRole.READONLY,
      AccountRole.READONLY,
    ]);
    const cover = {
      owner: signer.address,
      assetId: 3,
      vault: address(deployment.vaults[1].vault),
    } as Cover;
    for (const type of ["trigger", "expire"] as const) {
      const instruction = await buildAction({ type, cover }, signer, deployment, [asset], {
        address: signer.address,
        nonce: 991337n,
      });
      expect(
        (type === "trigger"
          ? getTriggerInstructionDataDecoder()
          : getExpireInstructionDataDecoder()
        ).decode(instruction.data!).nonce
      ).toBe(991337n);
      expect(instruction.accounts?.[3].address).toBe(signer.address);
    }
    const demoAuthority = await generateKeyPairSigner();
    const demoAsset = {
      assetId: 3,
      tape: address(deployment.assets[3].tape),
      pythAccount: address(deployment.program),
      chainlinkAccount: address(deployment.program),
    } as OracleAsset;
    const setDemoPrice = await buildAction(
      { type: "setDemoPrice", price: 15_123_456_789n },
      signer,
      deployment,
      [demoAsset],
      undefined,
      demoAuthority
    );
    expect(setDemoPrice.accounts?.[0]).toMatchObject({
      address: demoAuthority.address,
      role: AccountRole.READONLY_SIGNER,
    });
    expect(setDemoPrice.accounts?.[3]).toMatchObject({
      address: demoAsset.tape,
      role: AccountRole.WRITABLE,
    });
  });
});
