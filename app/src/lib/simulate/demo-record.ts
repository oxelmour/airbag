import type { PendingCoverPurchase } from "../protect/pending-purchase";

/** The demo cover this browser is tracking, saved so a reload or Claim can use the purchase nonce. */
export type DemoRecord = {
  version: 1;
  owner: string;
  cover: string;
  vault: string;
  /** Purchase nonce; trigger needs it to validate the Cover PDA. */
  nonce: string;
  /** USD x 1e8. */
  limit: string;
  payout: string;
  premium: string;
  /**
   * Owner aUSDC base units right after the purchase, as one piece of payout evidence. Absent when
   * that balance could not be read, in which case the balance is never used as evidence.
   */
  baseline?: string;
  /** Unix seconds when this browser sent simulate_wick. */
  wickSentAt?: number;
};

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;

function key(owner: string) {
  return `airbag:demo-cover:${owner}`;
}

function isUnits(value: unknown): value is string {
  return typeof value === "string" && value.length <= 20 && /^\d+$/.test(value);
}

function isDemoRecord(value: unknown): value is DemoRecord {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record.version === 1 &&
    typeof record.owner === "string" &&
    record.owner.length <= 44 &&
    typeof record.cover === "string" &&
    record.cover.length <= 44 &&
    typeof record.vault === "string" &&
    record.vault.length <= 44 &&
    isUnits(record.nonce) &&
    isUnits(record.limit) &&
    isUnits(record.payout) &&
    isUnits(record.premium) &&
    (record.baseline === undefined || isUnits(record.baseline)) &&
    (record.wickSentAt === undefined ||
      (typeof record.wickSentAt === "number" && Number.isSafeInteger(record.wickSentAt)))
  );
}

/** Returns undefined when nothing is saved; throws when the saved value cannot be trusted. */
export function readDemoRecord(storage: Storage, owner: string): DemoRecord | undefined {
  const serialized = storage.getItem(key(owner));
  if (serialized === null) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(serialized);
  } catch {
    throw new Error("The saved demo cover could not be read; clear it to continue.");
  }
  if (!isDemoRecord(value) || value.owner !== owner) {
    throw new Error("The saved demo cover is invalid; clear it to continue.");
  }
  return value;
}

export function writeDemoRecord(storage: Storage, record: DemoRecord) {
  storage.setItem(key(record.owner), JSON.stringify(record));
}

export function clearDemoRecord(storage: Storage, owner: string) {
  storage.removeItem(key(owner));
}

/** Track a confirmed purchase; `baseline` is the owner's aUSDC right after buying, if it was read. */
export function demoRecordFromPurchase(
  purchase: PendingCoverPurchase,
  baseline: bigint | undefined
): DemoRecord {
  return {
    version: 1,
    owner: purchase.owner,
    cover: purchase.cover,
    vault: purchase.vault,
    nonce: purchase.nonce,
    limit: purchase.limit,
    payout: purchase.payout,
    premium: purchase.premium,
    ...(baseline !== undefined && { baseline: baseline.toString() }),
  };
}
