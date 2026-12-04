import type { Address, ReadonlyUint8Array } from "@solana/kit";
import { getAssetDecoder, getCoverDecoder, getPriceTapeDecoder } from "@airbag/sdk";
import type { TickFeed, TickTape } from "./decide-tick.js";

export type OracleAsset = ReturnType<ReturnType<typeof getAssetDecoder>["decode"]>;
export type AccountBytes = { owner: string; data: ReadonlyUint8Array };

function checked(account: AccountBytes, owner: string, discriminator: number, size: number) {
  if (
    account.owner !== owner ||
    account.data.length !== size ||
    account.data[0] !== discriminator
  ) {
    throw new Error("Invalid account owner, size or discriminator");
  }
  return account.data;
}

export function decodeAsset(account: AccountBytes, program: Address): OracleAsset {
  return getAssetDecoder().decode(checked(account, program, 2, getAssetDecoder().fixedSize));
}

export function decodeCover(account: AccountBytes, program: Address) {
  const cover = getCoverDecoder().decode(checked(account, program, 6, 110));
  if (cover.side > 1 || cover.state > 2 || cover.assetId > 3) throw new Error("Invalid cover");
  return cover;
}

export function decodeTape(account: AccountBytes, program: Address): TickTape {
  const bytes = checked(account, program, 5, 18 + 2048 * 16);
  const tape = getPriceTapeDecoder().decode(bytes);
  if (tape.head >= 2048 || tape.count > 2048) throw new Error("Invalid tape ring");
  const data = new DataView(Uint8Array.from(bytes).buffer);
  const entries: TickTape["entries"][number][] = [];
  for (let i = 0; i < tape.count; i++) {
    const slot = (tape.head + 2048 - tape.count + i) % 2048;
    const offset = 18 + slot * 16;
    const source = data.getUint8(offset + 12);
    if (source > 2) throw new Error("Invalid tape source");
    entries.push({
      price: data.getBigUint64(offset, true),
      ts: data.getUint32(offset + 8, true),
      source: source as 0 | 1 | 2,
    });
  }
  return { ...tape, entries };
}

export function decodeFeed(
  account: AccountBytes,
  asset: Pick<OracleAsset, "assetId" | "pythOwner" | "chainlinkOwner" | "pythFeedId">,
  source: "pyth" | "chainlink"
): TickFeed {
  const bytes = account.data;
  const discriminator =
    source === "pyth"
      ? [34, 241, 35, 99, 157, 126, 244, 205]
      : [96, 179, 69, 66, 128, 129, 73, 117];
  if (
    account.owner !== (source === "pyth" ? asset.pythOwner : asset.chainlinkOwner) ||
    bytes.length < (source === "pyth" ? 133 : 248) ||
    discriminator.some((b, i) => bytes[i] !== b)
  )
    throw new Error("Invalid oracle account");
  const data = new DataView(Uint8Array.from(bytes).buffer);
  if (source === "chainlink")
    return { assetId: asset.assetId, source, publishTime: BigInt(data.getUint32(208, true)) };
  if (bytes[40] !== 1 || asset.pythFeedId.some((b, i) => bytes[41 + i] !== b))
    throw new Error("Invalid Pyth verification or feed ID");
  return {
    assetId: asset.assetId,
    source,
    publishTime: data.getBigInt64(93, true),
    price: data.getBigInt64(73, true),
    confidence: data.getBigUint64(81, true),
  };
}

/** Validated, confidence-filtered oracle price in USD; stale feeds never become samples. */
export function samplePrice(
  account: AccountBytes,
  asset: OracleAsset,
  source: "pyth" | "chainlink",
  now: number
): number | null {
  const feed = decodeFeed(account, asset, source);
  if (Number(feed.publishTime) > now + 10 || now - Number(feed.publishTime) > 120) return null;
  const data = new DataView(Uint8Array.from(account.data).buffer);
  if (source === "pyth") {
    if (feed.source !== "pyth" || feed.price <= 0n || feed.confidence * 10000n > feed.price * 200n)
      return null;
    const price = Number(feed.price) * 10 ** data.getInt32(89, true);
    return Number.isFinite(price) && price > 0 ? price : null;
  }
  const low = data.getBigUint64(216, true);
  const high = data.getBigInt64(224, true);
  const price = Number((high << 64n) + low) / 10 ** data.getUint8(138);
  return Number.isFinite(price) && price > 0 ? price : null;
}
