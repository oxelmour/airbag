import type { Action } from "./vault";
export type Pending = {
  owner: string;
  signature: string;
  action: Action;
  amount: string;
  shares: string;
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
    !/^\d{1,39}$/.test(value.shares)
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
  readStatus: () => Promise<{ err: unknown; confirmationStatus: string | null } | null>
) {
  try {
    const status = await readStatus();
    if (!status || !["confirmed", "finalized"].includes(status.confirmationStatus ?? ""))
      return "pending";
    if (readPending(storage, pending.owner)?.signature !== pending.signature) return "pending";
    storage.removeItem(key(pending.owner));
    return status.err ? "failed" : "confirmed";
  } catch {
    return "pending";
  }
}
