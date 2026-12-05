import { describe, expect, it } from "vitest";
import { AIRBAG_PROGRAM_ADDRESS } from "@airbag/sdk";

import {
  applyEvents,
  decodeEvents,
  emptyIndexState,
  getCoversByOwner,
  getStats,
  getVaultActivity,
  nextVolatility,
  realizedVol,
} from "./index.js";
import type { KeeperEvent } from "./index.js";

const MINUTES_PER_YEAR = 525_600;

describe("realizedVol", () => {
  it("annualizes a synthetic series with known volatility in basis points", () => {
    const oneMinuteReturn = 0.8 / Math.sqrt(MINUTES_PER_YEAR);
    const samples = Array.from(
      { length: 101 },
      (_, index) => 100 * Math.exp(index % 2 === 0 ? 0 : oneMinuteReturn)
    );

    const volatility = realizedVol(samples);
    expect(Math.abs(volatility - 8_000) / 8_000).toBeLessThan(0.01);
    expect(Number.isInteger(volatility)).toBe(true);
  });
});

describe("nextVolatility", () => {
  it("clamps to the minimum and maximum, and only updates beyond five percentage points", () => {
    expect(nextVolatility(10_000, 1_000)).toBe(4_000);
    expect(nextVolatility(10_000, 25_000)).toBe(20_000);
    expect(nextVolatility(10_000, 10_499)).toBeNull();
    expect(nextVolatility(10_000, 10_500)).toBeNull();
    expect(nextVolatility(10_000, 10_501)).toBe(10_501);
  });
});

describe("decodeEvents", () => {
  it("decodes deposit fields from a program data log and skips unrelated data", () => {
    const payload = [
      1,
      ...new Array(64).fill(0),
      ...littleEndian(123n, 8),
      ...littleEndian(456n, 16),
    ];
    const logs = [
      "Program log: unrelated",
      `Program data: ${toBase64(payload)}`,
      "Program data: not-base64!",
    ];

    expect(decodeEvents(logs)).toEqual([
      {
        type: "deposit",
        vault: "11111111111111111111111111111111",
        owner: "11111111111111111111111111111111",
        amount: 123n,
        shares: 456n,
      },
    ]);
  });

  it("ignores matching data emitted by a nested non-Airbag program", () => {
    const payload = [
      1,
      ...new Array(64).fill(0),
      ...littleEndian(123n, 8),
      ...littleEndian(456n, 16),
    ];

    expect(
      decodeEvents([
        `Program ${AIRBAG_PROGRAM_ADDRESS} invoke [1]`,
        "Program 11111111111111111111111111111111 invoke [2]",
        `Program data: ${toBase64(payload)}`,
        "Program 11111111111111111111111111111111 success",
        `Program data: ${toBase64(payload)}`,
        `Program ${AIRBAG_PROGRAM_ADDRESS} success`,
      ])
    ).toHaveLength(1);
  });

  it("decodes every event layout and ignores unknown or malformed payloads", () => {
    const zeroAddress = new Array(32).fill(0);
    const payloads = [
      [2, ...zeroAddress, ...zeroAddress, ...littleEndian(321n, 8), ...littleEndian(654n, 16)],
      [
        3,
        ...zeroAddress,
        ...zeroAddress,
        ...zeroAddress,
        1,
        ...littleEndian(101n, 8),
        ...littleEndian(202n, 8),
        ...littleEndian(303n, 8),
        ...littleEndian(-404n, 8),
        ...littleEndian(505n, 8),
      ],
      [
        4,
        ...zeroAddress,
        ...zeroAddress,
        ...littleEndian(606n, 8),
        ...littleEndian(707n, 8),
        ...littleEndian(-808n, 8),
        2,
      ],
      [5, ...zeroAddress, ...zeroAddress],
      [6, ...zeroAddress, ...littleEndian(909n, 8), ...littleEndian(-1_010n, 8)],
      [7, ...zeroAddress, ...littleEndian(1_111n, 8), ...littleEndian(1_212n, 8)],
      [99, ...new Array(20).fill(0)],
      [4, ...new Array(10).fill(0)],
    ];

    expect(decodeEvents(payloads.map((payload) => `Program data: ${toBase64(payload)}`))).toEqual([
      {
        type: "withdraw",
        vault: "11111111111111111111111111111111",
        owner: "11111111111111111111111111111111",
        amount: 321n,
        shares: 654n,
      },
      {
        type: "coverBought",
        cover: "11111111111111111111111111111111",
        owner: "11111111111111111111111111111111",
        asset: "11111111111111111111111111111111",
        side: 1,
        limit: 101n,
        payout: 202n,
        premium: 303n,
        startTs: -404n,
        expiryTs: 505n,
      },
      {
        type: "coverTriggered",
        cover: "11111111111111111111111111111111",
        owner: "11111111111111111111111111111111",
        payout: 606n,
        price: 707n,
        ts: -808n,
        source: 2,
      },
      {
        type: "coverExpired",
        cover: "11111111111111111111111111111111",
        owner: "11111111111111111111111111111111",
      },
      { type: "demoPriceSet", asset: "11111111111111111111111111111111", price: 909n, ts: -1_010n },
      {
        type: "demoWickSimulated",
        cover: "11111111111111111111111111111111",
        price: 1_111n,
        ts: 1_212n,
      },
    ]);
  });
});

describe("keeper index", () => {
  it("applies a signature once and answers cover, activity, and stats queries", () => {
    const events: KeeperEvent[] = [
      {
        type: "coverBought",
        cover: "cover-a",
        owner: "alice",
        asset: "SOL",
        side: 0,
        limit: 90n,
        payout: 100n,
        premium: 5n,
        startTs: 100n,
        expiryTs: 200n,
      },
      {
        type: "coverTriggered",
        cover: "cover-a",
        owner: "alice",
        payout: 100n,
        price: 89n,
        ts: 150n,
        source: 0,
      },
      { type: "deposit", vault: "vault", owner: "lp", amount: 500n, shares: 500n },
      {
        type: "coverBought",
        cover: "cover-b",
        owner: "bob",
        asset: "ETH",
        side: 1,
        limit: 110n,
        payout: 40n,
        premium: 7n,
        startTs: 100n,
        expiryTs: 200n,
      },
      { type: "coverExpired", cover: "cover-b", owner: "bob" },
      { type: "withdraw", vault: "vault", owner: "lp", amount: 100n, shares: 100n },
    ];
    const indexed = applyEvents(emptyIndexState(), "signature-1", events);

    expect(applyEvents(indexed, "signature-1", events)).toBe(indexed);
    expect(getCoversByOwner(indexed, "alice")).toEqual([
      {
        address: "cover-a",
        nonce: null,
        owner: "alice",
        asset: "SOL",
        side: 0,
        limit: 90n,
        payout: 100n,
        premium: 5n,
        startTs: 100n,
        expiryTs: 200n,
        state: "triggered",
        outcome: "paid",
        triggeredAt: 150n,
        triggerPrice: 89n,
      },
    ]);
    expect(getCoversByOwner(indexed, "bob")).toMatchObject([
      { address: "cover-b", state: "expired", outcome: "expired" },
    ]);
    expect(getVaultActivity(indexed, 3).map(({ event }) => event.type)).toEqual([
      "withdraw",
      "coverExpired",
      "coverBought",
    ]);
    expect(getVaultActivity(indexed, 0)).toEqual([]);
    expect(getStats(indexed)).toEqual({
      uniqueBuyers: 2,
      coversBought: 2,
      premiums: 12n,
      payouts: 100n,
      lpDeposits: 500n,
      byAsset: {
        SOL: { coversBought: 1, premiums: 5n, payouts: 100n },
        ETH: { coversBought: 1, premiums: 7n, payouts: 0n },
      },
    });
  });
});

function littleEndian(value: bigint, width: number): number[] {
  const bits = BigInt(width * 8);
  const unsigned = value < 0n ? (1n << bits) + value : value;
  return Array.from({ length: width }, (_, index) =>
    Number((unsigned >> BigInt(index * 8)) & 0xffn)
  );
}

function toBase64(bytes: number[]): string {
  return btoa(String.fromCharCode(...bytes));
}
