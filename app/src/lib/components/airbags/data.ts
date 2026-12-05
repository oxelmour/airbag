import {
  AIRBAG_PROGRAM_ADDRESS,
  COVER_DISCRIMINATOR,
  PRICE_TAPE_DISCRIMINATOR,
  getCoverDecoder,
  getPriceTapeDecoder,
  localnetDeployment,
} from "@airbag/sdk";
import { isAddress } from "@solana/kit";
import {
  distanceMeterValue,
  distanceToLimitBps,
  mapCoverState,
  type CoverSide,
  type CoverState,
} from "./model.js";

const TAPE_HEADER_SIZE = 18;
const TAPE_ENTRY_SIZE = 16;
const TAPE_CAPACITY = 2_048;
const U64_MAX = (1n << 64n) - 1n;
const BASE58_SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,100}$/;

type RecordValue = Record<string, unknown>;
type RpcAccount = { owner: string; executable: boolean; data: [string, "base64"] };

export type KeeperCover = {
  address: string;
  owner: string;
  asset: string;
  side: number;
  limit: bigint;
  payout: bigint;
  premium: bigint;
  startTs: bigint;
  expiryTs: bigint;
  state: "open" | "triggered" | "expired";
  outcome: "pending" | "paid" | "expired";
  /** Purchase nonce the keeper verified against the cover address, when it has one. */
  nonce?: string;
  triggeredAt?: bigint;
  triggerPrice?: bigint;
};

export type Cover = {
  address: string;
  owner: string;
  vault: string;
  /** Keeper-verified purchase nonce; still re-checked against the address before a claim. */
  keeperNonce?: string;
  assetId: number;
  asset: string;
  side: CoverSide;
  limit: bigint;
  payout: bigint;
  premium: bigint;
  startTs: bigint;
  expiryTs: bigint;
  onChainState: number;
  touched: boolean;
  currentPrice?: bigint;
  currentPriceTs?: number;
  distanceBps?: number;
  distanceMeter?: number;
  state: CoverState;
  venue?: string;
  triggerPrice?: bigint;
  triggeredAt?: bigint;
  signature?: string;
};

export type KeeperStatus = {
  live: boolean;
  newestAge: number | null;
};

export type PaidEvent = { signature: string; price: bigint; ts: bigint };

export type KeeperData = {
  offline: boolean;
  covers: KeeperCover[];
  paidEvents: Map<string, PaidEvent>;
  indexedCovers: number | null;
  error?: string;
};

function isRecord(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unsignedString(value: unknown): bigint | undefined {
  if (typeof value !== "string" || value.length > 20 || !/^\d+$/.test(value)) return undefined;
  const parsed = BigInt(value);
  return parsed <= U64_MAX ? parsed : undefined;
}

function decodeAccount(
  account: unknown,
  expectedOwner: string,
  discriminator: number,
  length: number
): Uint8Array | undefined {
  if (
    !isRecord(account) ||
    account.owner !== expectedOwner ||
    account.executable !== false ||
    !Array.isArray(account.data) ||
    account.data.length !== 2 ||
    typeof account.data[0] !== "string" ||
    account.data[1] !== "base64"
  )
    return undefined;

  try {
    const bytes = Uint8Array.from(atob(account.data[0]), (character) => character.charCodeAt(0));
    if (bytes.length !== length || bytes[0] !== discriminator) return undefined;
    return bytes;
  } catch {
    return undefined;
  }
}

async function rpcRequest(method: string, params: unknown[], fetcher: typeof fetch) {
  const response = await fetcher("/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(8_000),
  });
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error("Solana RPC returned invalid JSON.");
  }
  if (!response.ok || !isRecord(body) || body.error || !("result" in body)) {
    throw new Error("Solana RPC is unavailable.");
  }
  return body.result;
}

type OpenCover = Omit<Cover, "touched" | "currentPrice" | "currentPriceTs" | "state">;

export function decodeCoverAccount(
  pubkey: unknown,
  account: unknown,
  owner: string
): OpenCover | undefined {
  if (typeof pubkey !== "string" || !isAddress(pubkey)) return undefined;
  const bytes = decodeAccount(
    account,
    AIRBAG_PROGRAM_ADDRESS,
    COVER_DISCRIMINATOR,
    getCoverDecoder().fixedSize
  );
  if (!bytes) return undefined;
  try {
    const cover = getCoverDecoder().decode(bytes);
    const asset = localnetDeployment.assets.find((entry) => entry.assetId === cover.assetId);
    const vault = localnetDeployment.vaults.find((entry) => entry.vault === cover.vault);
    if (
      cover.discriminator !== COVER_DISCRIMINATOR ||
      cover.owner !== owner ||
      cover.assetId < 0 ||
      !asset ||
      !vault ||
      cover.side > 1 ||
      cover.state > 2 ||
      cover.limit === 0n ||
      cover.payout === 0n ||
      cover.premium === 0n ||
      cover.startTs < 0n ||
      cover.expiryTs <= cover.startTs
    )
      return undefined;
    return {
      address: pubkey,
      owner: cover.owner,
      vault: vault.vault,
      assetId: cover.assetId,
      asset: asset.symbol,
      side: cover.side === 0 ? "long" : "short",
      limit: cover.limit,
      payout: cover.payout,
      premium: cover.premium,
      startTs: cover.startTs,
      expiryTs: cover.expiryTs,
      onChainState: cover.state,
    };
  } catch {
    return undefined;
  }
}

export async function fetchOpenCovers(owner: string, fetcher: typeof fetch = fetch) {
  const result = await rpcRequest(
    "getProgramAccounts",
    [
      AIRBAG_PROGRAM_ADDRESS,
      {
        commitment: "confirmed",
        encoding: "base64",
        filters: [
          { dataSize: getCoverDecoder().fixedSize },
          { memcmp: { offset: 0, bytes: "7" } },
          { memcmp: { offset: 1, bytes: owner } },
        ],
      },
    ],
    fetcher
  );
  if (!Array.isArray(result)) throw new Error("Solana RPC returned an invalid cover list.");

  const covers: ReturnType<typeof decodeCoverAccount>[] = result.map((entry) => {
    if (!isRecord(entry)) return undefined;
    return decodeCoverAccount(entry.pubkey, entry.account, owner);
  });
  return {
    covers: covers.filter((cover): cover is NonNullable<typeof cover> => Boolean(cover)),
    invalidCount: covers.filter((cover) => !cover).length,
  };
}

export type TapeView = {
  currentPrice?: bigint;
  currentPriceTs?: number;
  touches: (cover: Pick<Cover, "side" | "limit" | "startTs" | "expiryTs">) => boolean;
};

/**
 * Reads a price tape account the way the program's trigger does: only entries inside the
 * cover window and not after the chain clock count, and a hit is price <= limit for a long
 * cover or price >= limit for a short one.
 */
export function decodeTape(account: unknown, assetId: number, now: number): TapeView {
  const expectedSize = TAPE_HEADER_SIZE + TAPE_ENTRY_SIZE * TAPE_CAPACITY;
  const bytes = decodeAccount(
    account,
    AIRBAG_PROGRAM_ADDRESS,
    PRICE_TAPE_DISCRIMINATOR,
    expectedSize
  );
  if (!bytes) throw new Error("Invalid price tape account.");

  const tape = getPriceTapeDecoder().decode(bytes.subarray(0, TAPE_HEADER_SIZE));
  if (tape.assetId !== assetId || tape.count > TAPE_CAPACITY || tape.head >= TAPE_CAPACITY) {
    throw new Error("Invalid price tape data.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const latestOffset =
    TAPE_HEADER_SIZE + ((tape.head + TAPE_CAPACITY - 1) % TAPE_CAPACITY) * TAPE_ENTRY_SIZE;
  const latestTs = view.getUint32(latestOffset + 8, true);
  const latestPrice = view.getBigUint64(latestOffset, true);
  const hasPrice = tape.count > 0 && latestPrice > 0n && latestTs > 0 && latestTs <= now;
  const entries = Array.from({ length: tape.count }, (_, index) => {
    const offset = TAPE_HEADER_SIZE + index * TAPE_ENTRY_SIZE;
    return {
      price: view.getBigUint64(offset, true),
      ts: BigInt(view.getUint32(offset + 8, true)),
      source: bytes[offset + 12]!,
    };
  }).filter(
    (entry) => entry.price > 0n && entry.ts > 0n && entry.ts <= BigInt(now) && entry.source <= 2
  );

  return {
    ...(hasPrice && { currentPrice: latestPrice, currentPriceTs: latestTs }),
    touches: (cover) =>
      entries.some(
        (entry) =>
          entry.ts >= cover.startTs &&
          entry.ts <= cover.expiryTs &&
          (cover.side === "long" ? entry.price <= cover.limit : entry.price >= cover.limit)
      ),
  };
}

/** Chain unix time from the Clock sysvar, so countdowns follow the chain, not this device. */
export async function fetchChainTime(fetcher: typeof fetch = fetch): Promise<number> {
  const result = await rpcRequest(
    "getAccountInfo",
    [
      "SysvarC1ock11111111111111111111111111111111",
      { commitment: "confirmed", encoding: "base64" },
    ],
    fetcher
  );
  const value = isRecord(result) ? result.value : undefined;
  const data = isRecord(value) && Array.isArray(value.data) ? value.data[0] : undefined;
  if (typeof data !== "string") throw new Error("Solana RPC returned an invalid clock.");
  const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
  if (bytes.length !== 40) throw new Error("Solana RPC returned an invalid clock.");
  const unixTimestamp = new DataView(bytes.buffer).getBigInt64(32, true);
  if (unixTimestamp <= 0n) throw new Error("Solana RPC returned an invalid clock.");
  return Number(unixTimestamp);
}

export async function addTapeState(
  covers: OpenCover[],
  now: number,
  fetcher: typeof fetch = fetch
) {
  const assets = [...new Set(covers.map((cover) => cover.assetId))].map((assetId) => {
    const asset = localnetDeployment.assets.find((entry) => entry.assetId === assetId);
    if (!asset) throw new Error("Cover references an unknown market.");
    return asset;
  });
  if (assets.length === 0) return [];
  const result = await rpcRequest(
    "getMultipleAccounts",
    [assets.map((asset) => asset.tape), { commitment: "confirmed", encoding: "base64" }],
    fetcher
  );
  const values = isRecord(result) ? result.value : undefined;
  if (!Array.isArray(values) || values.length !== assets.length) {
    throw new Error("Solana RPC returned an invalid price tape list.");
  }
  const tapes = new Map<number, TapeView>();
  assets.forEach((asset, index) => {
    try {
      tapes.set(asset.assetId, decodeTape(values[index], asset.assetId, now));
    } catch {
      // An unreadable tape leaves the cover visible without a price or a claim.
    }
  });

  return covers.map((cover): Cover => {
    const tape = tapes.get(cover.assetId);
    const touched = tape?.touches(cover) ?? false;
    const state = mapCoverState({
      onChainState: cover.onChainState,
      now,
      startTs: Number(cover.startTs),
      expiryTs: Number(cover.expiryTs),
      touched,
    });
    const currentPrice = tape?.currentPrice;
    const distanceBps =
      currentPrice === undefined
        ? undefined
        : distanceToLimitBps(currentPrice, cover.limit, cover.side);
    return {
      ...cover,
      touched,
      state,
      ...(currentPrice !== undefined && { currentPrice, currentPriceTs: tape?.currentPriceTs }),
      ...(distanceBps !== undefined && {
        distanceBps,
        distanceMeter: distanceMeterValue(distanceBps),
      }),
    };
  });
}

function parseKeeperCover(value: unknown, owner: string): KeeperCover | undefined {
  if (!isRecord(value)) return undefined;
  const limit = unsignedString(value.limit);
  const payout = unsignedString(value.payout);
  const premium = unsignedString(value.premium);
  const startTs = unsignedString(value.startTs);
  const expiryTs = unsignedString(value.expiryTs);
  const triggeredAt = unsignedString(value.triggeredAt);
  const triggerPrice = unsignedString(value.triggerPrice);
  const nonce = unsignedString(value.nonce) === undefined ? undefined : (value.nonce as string);
  if (
    typeof value.address !== "string" ||
    !isAddress(value.address) ||
    value.owner !== owner ||
    typeof value.asset !== "string" ||
    !isAddress(value.asset) ||
    (value.side !== 0 && value.side !== 1) ||
    limit === undefined ||
    limit === 0n ||
    payout === undefined ||
    payout === 0n ||
    premium === undefined ||
    startTs === undefined ||
    expiryTs === undefined ||
    expiryTs <= startTs ||
    !["open", "triggered", "expired"].includes(value.state as string) ||
    !["pending", "paid", "expired"].includes(value.outcome as string) ||
    (value.triggeredAt !== undefined && triggeredAt === undefined) ||
    (value.triggerPrice !== undefined && triggerPrice === undefined)
  )
    return undefined;
  return {
    address: value.address,
    owner,
    asset: value.asset,
    side: value.side,
    limit,
    payout,
    premium,
    startTs,
    expiryTs,
    state: value.state as KeeperCover["state"],
    outcome: value.outcome as KeeperCover["outcome"],
    ...(nonce !== undefined && { nonce }),
    ...(triggeredAt !== undefined && { triggeredAt }),
    ...(triggerPrice !== undefined && { triggerPrice }),
  };
}

function parsePaidEvents(value: unknown) {
  if (!Array.isArray(value)) return new Map<string, PaidEvent>();
  const paid = new Map<string, PaidEvent>();
  for (const entry of value) {
    if (!isRecord(entry) || !isRecord(entry.event)) continue;
    const event = entry.event;
    const price = unsignedString(event.price);
    const ts = unsignedString(event.ts);
    if (
      event.type === "coverTriggered" &&
      typeof event.cover === "string" &&
      isAddress(event.cover) &&
      typeof entry.signature === "string" &&
      BASE58_SIGNATURE.test(entry.signature) &&
      price !== undefined &&
      ts !== undefined
    ) {
      paid.set(event.cover, { signature: entry.signature, price, ts });
    }
  }
  return paid;
}

function parseKeeperStatus(value: unknown): KeeperStatus {
  if (!isRecord(value) || !Array.isArray(value.feeds))
    throw new Error("Invalid keeper health response.");
  const ages = value.feeds
    .filter((feed): feed is RecordValue => isRecord(feed))
    .map((feed) => feed.ageSeconds)
    .filter((age): age is number => typeof age === "number" && Number.isFinite(age) && age >= 0);
  const newestAge = ages.length ? Math.min(...ages) : null;
  return { live: newestAge !== null && newestAge < 30, newestAge };
}

export type KeeperSnapshot = KeeperData & { status: KeeperStatus | null };

async function keeperJson(url: string, fetcher: typeof fetch) {
  const response = await fetcher(url, { signal: AbortSignal.timeout(5_000) });
  if (!response.ok) throw new Error(`Keeper API returned ${response.status}.`);
  return response.json() as Promise<unknown>;
}

/**
 * Reads the keeper's public API. The keeper counts as offline only when no endpoint
 * answers. If /health alone fails (down, blocked by CORS or malformed) the keeper is
 * reachable but its status is unknown: `status` is null and `offline` is false.
 */
export async function fetchKeeperData(
  owner: string,
  baseUrl: string,
  fetcher: typeof fetch = fetch
): Promise<KeeperSnapshot> {
  const root = baseUrl.replace(/\/+$/, "");
  if (!root) {
    return { offline: true, covers: [], paidEvents: new Map(), indexedCovers: null, status: null };
  }
  const urls = [
    `${root}/covers?owner=${encodeURIComponent(owner)}`,
    `${root}/stats`,
    `${root}/health`,
    `${root}/vault/0/activity?limit=100`,
    `${root}/vault/1/activity?limit=100`,
  ];
  const results = await Promise.allSettled(urls.map((url) => keeperJson(url, fetcher)));
  const valueAt = (index: number) => {
    const result = results[index];
    return result?.status === "fulfilled" ? result.value : undefined;
  };

  const coversValue = valueAt(0);
  const covers = Array.isArray(coversValue)
    ? coversValue
        .map((cover) => parseKeeperCover(cover, owner))
        .filter((cover): cover is KeeperCover => Boolean(cover))
    : [];
  const paidEvents = new Map<string, PaidEvent>();
  for (const index of [3, 4]) {
    for (const [cover, event] of parsePaidEvents(valueAt(index))) paidEvents.set(cover, event);
  }
  const statsValue = valueAt(1);
  const indexedCovers =
    isRecord(statsValue) &&
    typeof statsValue.coversBought === "number" &&
    Number.isSafeInteger(statsValue.coversBought) &&
    statsValue.coversBought >= 0
      ? statsValue.coversBought
      : null;
  let status: KeeperStatus | null = null;
  try {
    status = parseKeeperStatus(valueAt(2));
  } catch {
    status = null;
  }
  return {
    offline: results.every((result) => result.status === "rejected"),
    covers,
    paidEvents,
    indexedCovers,
    status,
    ...(results[0]?.status === "rejected" && { error: "Keeper cover history is unavailable." }),
  };
}

/** Joins covers still on chain with the keeper's settled history. Never sorts; see groupCovers. */
export function mergeCovers(
  live: Cover[],
  history: KeeperCover[],
  paidEvents: Map<string, PaidEvent>,
  now: number
): Cover[] {
  const keeperByAddress = new Map(history.map((record) => [record.address, record]));
  const merged = live.map((cover): Cover => {
    const record = keeperByAddress.get(cover.address);
    if (record?.outcome === "paid") {
      return withPaidEvent({ ...cover, state: "paid" }, paidEvents.get(cover.address));
    }
    if (record?.outcome === "expired") return { ...cover, state: "expired" };
    return record?.nonce === undefined ? cover : { ...cover, keeperNonce: record.nonce };
  });

  const liveAddresses = new Set(live.map((cover) => cover.address));
  for (const record of history) {
    if (liveAddresses.has(record.address) || record.outcome === "pending") continue;
    const asset = localnetDeployment.assets.find((entry) => entry.asset === record.asset);
    const onChainState = record.state === "triggered" ? 1 : record.state === "expired" ? 2 : 0;
    const cover: Cover = {
      address: record.address,
      owner: record.owner,
      vault:
        localnetDeployment.vaults.find((entry) => entry.vaultId === (asset?.assetId === 3 ? 1 : 0))
          ?.vault ?? "",
      assetId: asset?.assetId ?? -1,
      asset: asset?.symbol ?? "Unknown",
      side: record.side === 0 ? "long" : "short",
      limit: record.limit,
      payout: record.payout,
      premium: record.premium,
      startTs: record.startTs,
      expiryTs: record.expiryTs,
      onChainState,
      touched: record.outcome === "paid",
      state: mapCoverState({
        onChainState,
        keeperOutcome: record.outcome,
        startTs: Number(record.startTs),
        expiryTs: Number(record.expiryTs),
        now,
        touched: false,
      }),
      ...(record.triggerPrice !== undefined && { triggerPrice: record.triggerPrice }),
      ...(record.triggeredAt !== undefined && { triggeredAt: record.triggeredAt }),
    };
    merged.push(withPaidEvent(cover, paidEvents.get(record.address)));
  }
  return merged;
}

function withPaidEvent(cover: Cover, event: PaidEvent | undefined): Cover {
  return event
    ? { ...cover, signature: event.signature, triggerPrice: event.price, triggeredAt: event.ts }
    : cover;
}

const THIRTY_DAYS = 30 * 24 * 60 * 60;

export type Summary = {
  /** Payout still owed to the trader by covers that are claimable, active or pending. */
  locked: bigint;
  /** Premiums of covers bought in the last 30 days. */
  premiums: bigint;
  /** Payouts of those covers that were paid. */
  paidOut: bigint;
  /** paidOut minus premiums; negative when the trader paid more than they received. */
  net: bigint;
};

export function summarize(
  covers: Pick<Cover, "state" | "payout" | "premium" | "startTs">[],
  now: number
): Summary {
  const since = BigInt(now - THIRTY_DAYS);
  let locked = 0n;
  let premiums = 0n;
  let paidOut = 0n;
  for (const cover of covers) {
    if (["claimable", "active", "pending"].includes(cover.state)) locked += cover.payout;
    if (cover.startTs < since) continue;
    premiums += cover.premium;
    if (cover.state === "paid") paidOut += cover.payout;
  }
  return { locked, premiums, paidOut, net: paidOut - premiums };
}
