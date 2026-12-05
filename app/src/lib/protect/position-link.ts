import { isAddress } from "@solana/kit";
import type { Position } from "@airbag/sdk";

export type PositionLink = Pick<Position, "venue" | "asset" | "side"> & { wallet: string };
type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

export function isPositionLink(value: unknown): value is PositionLink {
  if (typeof value !== "object" || value === null) return false;
  const link = value as Record<string, unknown>;
  return (
    typeof link.wallet === "string" &&
    isAddress(link.wallet) &&
    (link.venue === "jupiter" || link.venue === "pacifica" || link.venue === "phoenix") &&
    (link.asset === "SOL" || link.asset === "BTC" || link.asset === "ETH") &&
    (link.side === "long" || link.side === "short")
  );
}

function key(owner: string, cover: string) {
  return `airbag:position-link:${owner}:${cover}`;
}

export function savePositionLink(
  storage: Storage,
  owner: string,
  cover: string,
  link: PositionLink
) {
  storage.setItem(key(owner, cover), JSON.stringify(link));
}

export function readPositionLink(storage: Storage, owner: string, cover: string) {
  try {
    const value: unknown = JSON.parse(storage.getItem(key(owner, cover)) ?? "null");
    return isPositionLink(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export function reCoverHref(link: PositionLink) {
  return `/app/protect?${new URLSearchParams(link)}`;
}
