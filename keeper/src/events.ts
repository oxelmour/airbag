import { AIRBAG_PROGRAM_ADDRESS } from "@airbag/sdk";

export type KeeperEvent =
  | { type: "deposit" | "withdraw"; vault: string; owner: string; amount: bigint; shares: bigint }
  | {
      type: "coverBought";
      cover: string;
      owner: string;
      asset: string;
      side: number;
      limit: bigint;
      payout: bigint;
      premium: bigint;
      startTs: bigint;
      expiryTs: bigint;
      nonce?: string | null;
    }
  | {
      type: "coverTriggered";
      cover: string;
      owner: string;
      payout: bigint;
      price: bigint;
      ts: bigint;
      source: number;
    }
  | { type: "coverExpired"; cover: string; owner: string }
  | { type: "demoPriceSet"; asset: string; price: bigint; ts: bigint }
  | { type: "demoWickSimulated"; cover: string; price: bigint; ts: bigint };

const EVENT_LENGTHS = [89, 89, 138, 90, 65, 49, 49] as const;
const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Decode the event payloads emitted as `Program data: <base64>` logs. */
export function decodeEvents(logs: readonly string[]): KeeperEvent[] {
  const events: KeeperEvent[] = [];
  const invocationStack: string[] = [];
  let hasInvocationLogs = false;
  for (const log of logs) {
    const invocation = /^Program (\S+) invoke \[(\d+)\]$/.exec(log);
    if (invocation) {
      hasInvocationLogs = true;
      const depth = Number(invocation[2]);
      if (Number.isSafeInteger(depth) && depth > 0) {
        invocationStack.length = depth - 1;
        invocationStack.push(invocation[1]!);
      }
      continue;
    }
    const completion = /^Program (\S+) (?:success|failed(?::.*)?)$/.exec(log);
    if (completion) {
      const index = invocationStack.lastIndexOf(completion[1]!);
      if (index >= 0) invocationStack.length = index;
      continue;
    }
    if (hasInvocationLogs && invocationStack.at(-1) !== AIRBAG_PROGRAM_ADDRESS) continue;

    const match = /^Program data: ([A-Za-z0-9+/]+={0,2})$/.exec(log);
    if (!match) continue;

    try {
      const binary = atob(match[1]!);
      const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
      const type = bytes[0];
      if (
        type === undefined ||
        type < 1 ||
        type > EVENT_LENGTHS.length ||
        bytes.length !== EVENT_LENGTHS[type - 1]
      ) {
        continue;
      }
      const event = decodeEvent(type, bytes);
      if (event) events.push(event);
    } catch {
      // Malformed log payloads are ignored; they do not invalidate other events in the transaction.
    }
  }
  return events;
}

function decodeEvent(type: number, bytes: Uint8Array): KeeperEvent | null {
  if (type === 1 || type === 2) {
    return {
      type: type === 1 ? "deposit" : "withdraw",
      vault: address(bytes, 1),
      owner: address(bytes, 33),
      amount: unsigned(bytes, 65, 8),
      shares: unsigned(bytes, 73, 16),
    };
  }
  if (type === 3) {
    return {
      type: "coverBought",
      cover: address(bytes, 1),
      owner: address(bytes, 33),
      asset: address(bytes, 65),
      side: bytes[97]!,
      limit: unsigned(bytes, 98, 8),
      payout: unsigned(bytes, 106, 8),
      premium: unsigned(bytes, 114, 8),
      startTs: signed(bytes, 122, 8),
      expiryTs: signed(bytes, 130, 8),
    };
  }
  if (type === 4) {
    return {
      type: "coverTriggered",
      cover: address(bytes, 1),
      owner: address(bytes, 33),
      payout: unsigned(bytes, 65, 8),
      price: unsigned(bytes, 73, 8),
      ts: signed(bytes, 81, 8),
      source: bytes[89]!,
    };
  }
  if (type === 5) {
    return { type: "coverExpired", cover: address(bytes, 1), owner: address(bytes, 33) };
  }
  if (type === 6) {
    return {
      type: "demoPriceSet",
      asset: address(bytes, 1),
      price: unsigned(bytes, 33, 8),
      ts: signed(bytes, 41, 8),
    };
  }
  if (type === 7) {
    return {
      type: "demoWickSimulated",
      cover: address(bytes, 1),
      price: unsigned(bytes, 33, 8),
      ts: signed(bytes, 41, 8),
    };
  }
  return null;
}

function unsigned(bytes: Uint8Array, offset: number, length: number): bigint {
  let value = 0n;
  for (let index = length - 1; index >= 0; index--) {
    value = (value << 8n) | BigInt(bytes[offset + index]!);
  }
  return value;
}

function address(bytes: Uint8Array, offset: number): string {
  const key = bytes.subarray(offset, offset + 32);
  let value = BigInt(`0x${Array.from(key, (byte) => byte.toString(16).padStart(2, "0")).join("")}`);
  let encoded = "";
  while (value > 0n) {
    const remainder = Number(value % 58n);
    encoded = BASE58_ALPHABET[remainder]! + encoded;
    value /= 58n;
  }
  let leadingZeros = 0;
  while (leadingZeros < key.length && key[leadingZeros] === 0) leadingZeros++;
  return "1".repeat(leadingZeros) + encoded;
}

function signed(bytes: Uint8Array, offset: number, length: number): bigint {
  const value = unsigned(bytes, offset, length);
  const signBit = 1n << BigInt(length * 8 - 1);
  return value >= signBit ? value - (1n << BigInt(length * 8)) : value;
}
