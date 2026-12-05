import { TOKEN_PROGRAM_ADDRESS, findAssociatedTokenPda, localnetDeployment } from "@airbag/sdk";
import { address, type createSolanaRpc } from "@solana/kit";
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type BalanceRpc = ReturnType<typeof createSolanaRpc>;
export type Balances = { sol?: bigint; usdc?: bigint };

/**
 * The owner's aUSDC, in base units, read from their associated token account.
 *
 * It uses getTokenAccountBalance on the derived ATA rather than getTokenAccountsByOwner, which
 * the production devnet RPC rejects (-32012, the token program's owner index is too large).
 * A missing account is 0 only once getAccountInfo confirms it is absent; any other failure
 * throws, so an RPC error can never look like an empty wallet.
 */
export async function readUsdcBalance(rpc: BalanceRpc, owner: string): Promise<bigint> {
  const [ata] = await findAssociatedTokenPda({
    owner: address(owner),
    mint: address(localnetDeployment.mint),
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  let response: unknown;
  try {
    response = await rpc.getTokenAccountBalance(ata, { commitment: "confirmed" }).send();
  } catch (error) {
    // The RPC reports a missing token account as an error; confirm it is really absent.
    let account: unknown;
    try {
      account = (
        await rpc.getAccountInfo(ata, { encoding: "base64", commitment: "confirmed" }).send()
      ).value;
    } catch {
      throw error;
    }
    if (account === null) return 0n;
    throw error;
  }
  const value = isRecord(response) ? response.value : undefined;
  if (
    !isRecord(value) ||
    value.decimals !== 6 ||
    typeof value.amount !== "string" ||
    !/^\d{1,20}$/.test(value.amount)
  ) {
    throw new Error("Invalid token balance response");
  }
  return BigInt(value.amount);
}

/**
 * Reads SOL and aUSDC independently. A read that fails keeps its previous value, so one RPC
 * failure never blanks a balance that was already shown, and the other balance still updates.
 * `failed` tells the caller to show a notice and retry.
 */
export async function readBalances(
  rpc: BalanceRpc,
  owner: string,
  previous: Balances
): Promise<{ balances: Balances; failed: boolean }> {
  const [sol, usdc] = await Promise.allSettled([
    rpc.getBalance(address(owner), { commitment: "confirmed" }).send(),
    readUsdcBalance(rpc, owner),
  ]);
  const balances: Balances = {
    ...(previous.sol !== undefined && { sol: previous.sol }),
    ...(previous.usdc !== undefined && { usdc: previous.usdc }),
  };
  if (sol.status === "fulfilled") balances.sol = sol.value.value;
  if (usdc.status === "fulfilled") balances.usdc = usdc.value;
  return { balances, failed: sol.status === "rejected" || usdc.status === "rejected" };
}
export function formatBaseUnits(amount: bigint, decimals: number, precision: number): string {
  const scale = 10n ** BigInt(decimals);
  const whole = (amount / scale).toLocaleString("en-US");
  const fraction = (amount % scale).toString().padStart(decimals, "0").slice(0, precision);
  return `${whole}.${fraction.padEnd(precision, "0")}`;
}
