import {
  getAddressEncoder,
  getProgramDerivedAddress,
  getUtf8Encoder,
  type Address,
} from "@solana/kit";
import {
  AIRBAG_PROGRAM_ADDRESS,
  findConfigPda,
  findAssetPda,
  findPriceTapePda,
  findVaultPda,
} from "./generated/client/index.js";

export const TAPE_SIZE = 32786;
export const FAUCET_FLOAT_AMOUNT = 1_000_000_000_000n;
export const FAUCET_LOCAL_SOL_TARGET = 2_000_000_000n;
export const seedDepositNeeded = (lpExists: boolean) => !lpExists;

export function faucetFloatNeeded(balance: bigint) {
  return balance >= FAUCET_FLOAT_AMOUNT ? 0n : FAUCET_FLOAT_AMOUNT - balance;
}

export function faucetLocalSolNeeded(cluster: string, balance: bigint) {
  return cluster !== "localnet" || balance >= FAUCET_LOCAL_SOL_TARGET
    ? 0n
    : FAUCET_LOCAL_SOL_TARGET - balance;
}

export function tapeGrowthRemaining(size: number) {
  if (!Number.isInteger(size) || size < 10240 || size > TAPE_SIZE)
    throw new Error("Invalid tape size");
  return Math.ceil((TAPE_SIZE - size) / 10240);
}

export function validateCluster(cluster: string, genesisHash: string) {
  if (!/^(localnet|devnet)$/.test(cluster)) throw new Error("Cluster must be localnet or devnet");
  if (genesisHash.startsWith("5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp"))
    throw new Error("Mainnet is forbidden");
  if (cluster === "devnet" && genesisHash !== "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG")
    throw new Error("Not devnet");
}

export async function deriveBootstrapAddresses() {
  const pda = async (seed: string, id?: number) =>
    (
      await getProgramDerivedAddress({
        programAddress: AIRBAG_PROGRAM_ADDRESS,
        seeds: [getUtf8Encoder().encode(seed), ...(id === undefined ? [] : [new Uint8Array([id])])],
      })
    )[0];
  const programData = (
    await getProgramDerivedAddress({
      programAddress: "BPFLoaderUpgradeab1e11111111111111111111111" as Address,
      seeds: [getAddressEncoder().encode(AIRBAG_PROGRAM_ADDRESS)],
    })
  )[0];
  return {
    program: AIRBAG_PROGRAM_ADDRESS,
    programData,
    config: (await findConfigPda())[0],
    eventAuthority: await pda("event_authority"),
    assets: await Promise.all(
      [0, 1, 2, 3].map(async (assetId) => ({
        assetId,
        symbol: ["SOL", "BTC", "ETH", "DEMO-SOL"][assetId]!,
        asset: (await findAssetPda({ assetId }))[0],
        tape: (await findPriceTapePda({ assetId }))[0],
      }))
    ),
    vaults: await Promise.all(
      [0, 1].map(async (vaultId) => ({
        vaultId,
        vault: (await findVaultPda({ vaultId }))[0],
        tokenAccount: await pda("vault_token", vaultId),
      }))
    ),
  };
}
