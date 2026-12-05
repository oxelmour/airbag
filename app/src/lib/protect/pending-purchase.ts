import { isPositionLink, savePositionLink, type PositionLink } from "./position-link";

export type PendingCoverPurchase = {
  version: 1;
  positionLink?: PositionLink;
  owner: string;
  cover: string;
  vault: string;
  nonce: string;
  signature: string;
  asset: "SOL" | "BTC" | "ETH" | "DEMO-SOL";
  side: "long" | "short";
  limit: string;
  windowSecs: string;
  payout: string;
  premium: string;
  lastValidBlockHeight: string;
};

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;
type PurchaseStatus = {
  err: unknown | null;
  confirmationStatus: "processed" | "confirmed" | "finalized" | null;
};

function storageKey(owner: string) {
  return `airbag:pending-cover:${owner}`;
}

function coverNoncesKey(owner: string) {
  return `airbag:cover-nonces:${owner}`;
}

function isIntegerString(value: unknown): value is string {
  return typeof value === "string" && value.length <= 20 && /^\d+$/.test(value);
}

function readCoverNonces(storage: Storage, owner: string): Record<string, string> {
  const serialized = storage.getItem(coverNoncesKey(owner));
  if (serialized === null) return {};

  let value: unknown;
  try {
    value = JSON.parse(serialized);
  } catch {
    throw new Error("Saved cover details are invalid; clear browser storage to continue.");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Saved cover details are invalid; clear browser storage to continue.");
  }
  const record = value as Record<string, unknown>;
  const covers = record.covers;
  if (
    record.version !== 1 ||
    record.owner !== owner ||
    typeof covers !== "object" ||
    covers === null ||
    Array.isArray(covers) ||
    !Object.entries(covers).every(
      ([cover, nonce]) =>
        cover.length <= 44 &&
        cover.length >= 32 &&
        isIntegerString(nonce) &&
        BigInt(nonce) <= (1n << 64n) - 1n
    )
  ) {
    throw new Error("Saved cover details are invalid; clear browser storage to continue.");
  }
  return covers as Record<string, string>;
}

export function readCoverNonce(storage: Storage, owner: string, cover: string) {
  return readCoverNonces(storage, owner)[cover];
}

/**
 * Keeps the purchase nonce after the buy so My Airbags can claim later. This is best
 * effort: a full or corrupt store must not stop the purchase from settling, and a cover
 * without a saved nonce is simply settled by the keeper.
 */
function saveCoverNonce(storage: Storage, purchase: PendingCoverPurchase) {
  try {
    let covers: Record<string, string>;
    try {
      covers = readCoverNonces(storage, purchase.owner);
    } catch {
      covers = {};
    }
    covers[purchase.cover] = purchase.nonce;
    storage.setItem(
      coverNoncesKey(purchase.owner),
      JSON.stringify({ version: 1, owner: purchase.owner, covers })
    );
  } catch {
    // Ignore storage failures; see above.
  }
}

function isPendingCoverPurchase(value: unknown): value is PendingCoverPurchase {
  if (typeof value !== "object" || value === null) return false;
  const purchase = value as Record<string, unknown>;
  return (
    purchase.version === 1 &&
    (purchase.positionLink === undefined || isPositionLink(purchase.positionLink)) &&
    typeof purchase.owner === "string" &&
    purchase.owner.length <= 44 &&
    typeof purchase.cover === "string" &&
    purchase.cover.length <= 44 &&
    typeof purchase.vault === "string" &&
    purchase.vault.length <= 44 &&
    isIntegerString(purchase.nonce) &&
    typeof purchase.signature === "string" &&
    purchase.signature.length <= 100 &&
    ["SOL", "BTC", "ETH", "DEMO-SOL"].includes(purchase.asset as string) &&
    (purchase.side === "long" || purchase.side === "short") &&
    isIntegerString(purchase.limit) &&
    isIntegerString(purchase.windowSecs) &&
    isIntegerString(purchase.payout) &&
    isIntegerString(purchase.premium) &&
    isIntegerString(purchase.lastValidBlockHeight)
  );
}

export function readPendingPurchase(storage: Storage, owner: string) {
  const serialized = storage.getItem(storageKey(owner));
  if (serialized === null) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(serialized);
  } catch {
    throw new Error("A pending purchase could not be read; clear browser storage to continue.");
  }
  if (!isPendingCoverPurchase(value) || value.owner !== owner) {
    throw new Error("A pending purchase is invalid; clear browser storage to continue.");
  }
  return value;
}

export async function submitPurchaseOnce(
  storage: Storage,
  owner: string,
  prepare: () => Promise<PendingCoverPurchase>,
  submit: (purchase: PendingCoverPurchase) => Promise<void>,
  onPending?: (purchase: PendingCoverPurchase) => void
) {
  if (readPendingPurchase(storage, owner)) return false;
  const purchase = await prepare();
  if (purchase.owner !== owner) throw new Error("Pending purchase wallet does not match.");
  if (readPendingPurchase(storage, owner)) return false;
  if (purchase.positionLink)
    savePositionLink(storage, owner, purchase.cover, purchase.positionLink);
  storage.setItem(storageKey(owner), JSON.stringify(purchase));
  onPending?.(purchase);
  await submit(purchase);
  return true;
}

export function clearPendingPurchase(storage: Storage, purchase: PendingCoverPurchase) {
  const current = readPendingPurchase(storage, purchase.owner);
  if (!current || current.nonce !== purchase.nonce) return false;
  storage.removeItem(storageKey(purchase.owner));
  return true;
}

export async function reconcilePendingPurchase<TCover>(
  storage: Storage,
  purchase: PendingCoverPurchase,
  readers: {
    readCover: (purchase: PendingCoverPurchase) => Promise<TCover | undefined>;
    readStatus: (signature: string) => Promise<PurchaseStatus | null>;
    getBlockHeight: () => Promise<bigint>;
  }
): Promise<
  | { kind: "confirmed"; cover: TCover }
  | { kind: "failed"; error: unknown }
  | { kind: "expired" }
  | { kind: "pending" }
> {
  let cover: TCover | undefined;
  try {
    cover = await readers.readCover(purchase);
  } catch {
    return { kind: "pending" };
  }
  if (cover !== undefined) {
    saveCoverNonce(storage, purchase);
    if (!clearPendingPurchase(storage, purchase)) return { kind: "pending" };
    return { kind: "confirmed", cover };
  }

  let status: PurchaseStatus | null;
  try {
    status = await readers.readStatus(purchase.signature);
  } catch {
    return { kind: "pending" };
  }
  if (
    status?.err &&
    (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized")
  ) {
    if (!clearPendingPurchase(storage, purchase)) return { kind: "pending" };
    return { kind: "failed", error: status.err };
  }
  if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
    return { kind: "pending" };
  }

  let blockHeight: bigint;
  try {
    blockHeight = await readers.getBlockHeight();
  } catch {
    return { kind: "pending" };
  }
  if (blockHeight > BigInt(purchase.lastValidBlockHeight)) {
    try {
      cover = await readers.readCover(purchase);
    } catch {
      return { kind: "pending" };
    }
    if (cover !== undefined) {
      saveCoverNonce(storage, purchase);
      if (!clearPendingPurchase(storage, purchase)) return { kind: "pending" };
      return { kind: "confirmed", cover };
    }
    if (!clearPendingPurchase(storage, purchase)) return { kind: "pending" };
    return { kind: "expired" };
  }
  return { kind: "pending" };
}
