import {
  address,
  getBase58Encoder,
  type Address,
  type Instruction,
  type TransactionSigner,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import {
  buildObserveInstruction,
  getTriggerInstruction,
  getExpireInstruction,
  getBuyCoverInstructionDataDecoder,
  getSetDemoPriceInstruction,
  localnetDeployment,
  type Cover,
} from "@airbag/sdk";
import type { TickAction } from "./decide-tick.js";

import type { OracleAsset } from "./accounts.js";

export type Deployment = typeof localnetDeployment;
export function purchaseNonce(data: string): bigint | null {
  const bytes = getBase58Encoder().encode(data);
  if (bytes[0] !== 15 || bytes.length !== getBuyCoverInstructionDataDecoder().fixedSize)
    return null;
  return getBuyCoverInstructionDataDecoder().decode(bytes).nonce;
}

export async function buildAction(
  action: TickAction,
  keeper: TransactionSigner,
  deployment: Deployment,
  assets: readonly OracleAsset[],
  settlement?: { address: Address; nonce: bigint },
  demoAuthority?: TransactionSigner
): Promise<Instruction> {
  if (action.type === "setDemoPrice") {
    if (!demoAuthority) throw new Error("Missing demo authority");
    const demoAsset = assets.find((asset) => asset.assetId === 3)!;
    return getSetDemoPriceInstruction({
      demoAuthority,
      config: address(deployment.config),
      asset: address(deployment.assets.find((asset) => asset.assetId === 3)!.asset),
      priceTape: demoAsset.tape,
      eventAuthority: address(deployment.eventAuthority),
      airbagProgram: address(deployment.program),
      price: action.price,
    });
  }
  if (action.type === "observe")
    return buildObserveInstruction({
      keeper,
      groups: action.assetIds.map((id) => {
        const asset = assets.find((a) => a.assetId === id)!;
        return {
          asset: address(deployment.assets.find((a) => a.assetId === id)!.asset),
          tape: asset.tape,
          pyth: asset.pythAccount,
          chainlink: asset.chainlinkAccount,
        };
      }),
    });
  if (!settlement) throw new Error("Missing purchase nonce");
  const cover: Readonly<Cover> = action.cover;
  const common = {
    caller: keeper,
    cover: settlement.address,
    nonce: settlement.nonce,
    vault: cover.vault,
    owner: cover.owner,
    priceTape: assets.find((a) => a.assetId === cover.assetId)!.tape,
    eventAuthority: address(deployment.eventAuthority),
    airbagProgram: address(deployment.program),
  };
  if (action.type === "expire") return getExpireInstruction(common);
  const [ownerTokenAccount] = await findAssociatedTokenPda({
    owner: cover.owner,
    mint: address(deployment.mint),
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  return getTriggerInstruction({
    ...common,
    ownerTokenAccount,
    vaultTokenAccount: address(
      deployment.vaults.find((v) => v.vault === cover.vault)!.tokenAccount
    ),
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
}
