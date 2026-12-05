import type { Action } from "./vault";
export type Pending = {
  owner: string;
  signature: string;
  action: Action;
  amount: string;
  shares: string;
  lastValidBlockHeight?: string;
  beforeShares?: string;
};
type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;
const key = (owner: string) => `airbag:pending-vault:${owner}`;
export function readPending(storage: Storage, owner: string): Pending | null {
  const raw = storage.getItem(key(owner));
  if (raw === null) return null;
  const value = JSON.parse(raw);
  if (
    !value ||
    value.owner !== owner ||
    typeof value.signature !== "string" ||
    !value.signature ||
    !["deposit", "withdraw"].includes(value.action) ||
    !/^\d{1,20}$/.test(value.amount) ||
    !/^\d{1,39}$/.test(value.shares) ||
    (value.lastValidBlockHeight !== undefined &&
      (typeof value.lastValidBlockHeight !== "string" ||
        !/^\d{1,20}$/.test(value.lastValidBlockHeight))) ||
    (value.beforeShares !== undefined &&
      (typeof value.beforeShares !== "string" || !/^\d{1,39}$/.test(value.beforeShares)))
  ) {
    throw Error("Pending Vault transaction is invalid; sending is blocked.");
  }
  return value;
}
export async function submitOnce(storage: Storage, pending: Pending, send: () => Promise<void>) {
  if (readPending(storage, pending.owner)) return false;
  storage.setItem(key(pending.owner), JSON.stringify(pending));
  await send();
  return true;
}
export async function reconcile(
  storage: Storage,
  pending: Pending,
  readStatus: () => Promise<{ err: unknown; confirmationStatus: string | null } | null>,
  expiry?: { getBlockHeight: () => Promise<bigint>; readShares: () => Promise<bigint> }
) {
  try {
    let status = await readStatus();
    let expired = false;
    if (
      !status &&
      expiry &&
      pending.lastValidBlockHeight !== undefined &&
      pending.beforeShares !== undefined &&
      (await expiry.getBlockHeight()) > BigInt(pending.lastValidBlockHeight)
    ) {
      const shares = await expiry.readShares();
      status = await readStatus();
      expired = !status && shares === BigInt(pending.beforeShares);
    }
    // shortcut: legacy records have no expiry evidence; retain their lock until status is known.
    if (
      !expired &&
      (!status || !["confirmed", "finalized"].includes(status.confirmationStatus ?? ""))
    )
      return "pending";
    if (readPending(storage, pending.owner)?.signature !== pending.signature) return "pending";
    storage.removeItem(key(pending.owner));
    return expired ? "expired" : status?.err ? "failed" : "confirmed";
  } catch {
    return "pending";
  }
}
