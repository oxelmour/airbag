import type { KeeperSnapshot } from "../components/airbags/data";

export type KeeperEvidence = {
  /** The keeper's recorded outcome for this cover. "pending" means it has not settled it yet. */
  outcome?: "pending" | "paid" | "expired";
  /** The keeper saw a CoverTriggered event for this cover. */
  triggered?: boolean;
};

export type Settlement = "paid" | "expired" | "checking";

/**
 * What the keeper knows about one cover. Throws when the keeper cannot answer, so the caller
 * treats it as "no evidence yet" instead of reading a missing answer as "not paid".
 */
export function keeperEvidence(snapshot: KeeperSnapshot, cover: string): KeeperEvidence {
  if (snapshot.offline || snapshot.error) throw new Error("Keeper history is unavailable.");
  const record = snapshot.covers.find((entry) => entry.address === cover);
  return {
    ...(record && { outcome: record.outcome }),
    ...(snapshot.paidEvents.has(cover) && { triggered: true }),
  };
}

async function attempt<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch {
    return undefined;
  }
}

/**
 * Classifies a cover whose account is gone, from evidence only.
 *
 * - Paid: the keeper recorded the payout (outcome or CoverTriggered event), or the owner's
 *   aUSDC rose by at least the payout.
 * - Expired: only the keeper's expired outcome (the CoverExpired event it indexed).
 * - Otherwise "checking". A failed read is never evidence, so an RPC error can never turn a
 *   paid cover into Expired. The caller retries on its next poll.
 */
export async function settleClosedCover(input: {
  payout: bigint;
  /** Owner aUSDC right after the purchase; without it the balance is not evidence. */
  baseline: bigint | undefined;
  /** Throws when the balance cannot be read. */
  readBalance: () => Promise<bigint>;
  /** Throws when the keeper cannot answer. */
  readKeeper: () => Promise<KeeperEvidence>;
}): Promise<Settlement> {
  const [balance, keeper] = await Promise.all([
    attempt(input.readBalance),
    attempt(input.readKeeper),
  ]);
  if (keeper?.outcome === "paid" || keeper?.triggered) return "paid";
  if (keeper?.outcome === "expired") return "expired";
  if (
    balance !== undefined &&
    input.baseline !== undefined &&
    balance - input.baseline >= input.payout
  ) {
    return "paid";
  }
  return "checking";
}
