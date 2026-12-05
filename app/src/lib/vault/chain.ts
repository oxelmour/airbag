import { address, createSolanaRpc, getAddressDecoder } from "@solana/kit";
import {
  AIRBAG_PROGRAM_ADDRESS,
  TOKEN_PROGRAM_ADDRESS,
  localnetDeployment,
  findLpPositionPda,
  findAssociatedTokenPda,
  getVaultDecoder,
  getLpPositionDecoder,
  VAULT_DISCRIMINATOR,
  LP_POSITION_DISCRIMINATOR,
  type Vault,
} from "@airbag/sdk";

export const rpc = createSolanaRpc("/api/rpc");
export const mainVault = localnetDeployment.vaults[0]!;
export type Snapshot = {
  owner: string;
  vault: Vault;
  total: bigint;
  owned: bigint;
  balance: bigint;
  lp: string;
  ata: string;
};
type RawAccount = { owner: string; executable: boolean; data: readonly [string, "base64"] } | null;
function bytes(account: RawAccount, owner: string, size: number, discriminator?: number) {
  if (!account || account.executable || account.owner !== owner || account.data[1] !== "base64")
    throw Error("Unexpected Vault account owner.");
  const data = Uint8Array.from(atob(account.data[0]), (c) => c.charCodeAt(0));
  if (data.length !== size || (discriminator !== undefined && data[0] !== discriminator))
    throw Error("Invalid Vault account data.");
  return data;
}
function tokens(account: RawAccount, owner: string) {
  const data = bytes(account, TOKEN_PROGRAM_ADDRESS, 165);
  const decoder = getAddressDecoder();
  if (
    decoder.decode(data.subarray(0, 32)) !== localnetDeployment.mint ||
    decoder.decode(data.subarray(32, 64)) !== owner ||
    data[108] !== 1
  )
    throw Error("Invalid Vault token account.");
  return new DataView(data.buffer).getBigUint64(64, true);
}
export async function readVault(
  owner: string,
  commitment: "confirmed" | "finalized" = "confirmed"
): Promise<Snapshot> {
  const [[lp], [ata]] = await Promise.all([
    findLpPositionPda({ owner: address(owner), vault: address(mainVault.vault) }),
    findAssociatedTokenPda({
      owner: address(owner),
      mint: address(localnetDeployment.mint),
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    }),
  ]);
  const { value: accounts } = await rpc
    .getMultipleAccounts([address(mainVault.vault), address(mainVault.tokenAccount), lp, ata], {
      encoding: "base64",
      commitment,
    })
    .send({ abortSignal: AbortSignal.timeout(8000) });
  const vault = getVaultDecoder().decode(
    bytes(accounts[0], AIRBAG_PROGRAM_ADDRESS, getVaultDecoder().fixedSize, VAULT_DISCRIMINATOR)
  );
  if (
    vault.vaultId !== 0 ||
    vault.mint !== localnetDeployment.mint ||
    vault.tokenAccount !== mainVault.tokenAccount
  )
    throw Error("Vault configuration does not match.");
  let owned = 0n;
  if (accounts[2]) {
    const position = getLpPositionDecoder().decode(
      bytes(
        accounts[2],
        AIRBAG_PROGRAM_ADDRESS,
        getLpPositionDecoder().fixedSize,
        LP_POSITION_DISCRIMINATOR
      )
    );
    if (position.owner !== owner || position.vault !== mainVault.vault)
      throw Error("LP position does not match wallet.");
    owned = position.shares;
  }
  const total = tokens(accounts[1], mainVault.vault);
  if (vault.locked > total || owned > vault.totalShares)
    throw Error("Inconsistent Vault balances.");
  return {
    owner,
    vault,
    total,
    owned,
    balance: accounts[3] ? tokens(accounts[3], owner) : 0n,
    lp,
    ata,
  };
}
