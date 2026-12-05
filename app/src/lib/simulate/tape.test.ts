import { describe, expect, it } from "vitest";
import { getPriceTapeEncoder } from "@airbag/sdk";
import { findTouch, parseDemoTape, TAPE_CAPACITY } from "./tape";

const HEADER = 18;
const ENTRY = 16;

function tape(entries: { price: bigint; ts: number }[], head = entries.length, count = head) {
  const data = new Uint8Array(HEADER + TAPE_CAPACITY * ENTRY);
  data.set(
    getPriceTapeEncoder().encode({
      assetId: 3,
      head: head % TAPE_CAPACITY,
      count,
      lastTsPyth: 0,
      lastTsChainlink: 0,
      lastTsDemo: entries.at(-1)?.ts ?? 0,
    })
  );
  const view = new DataView(data.buffer);
  entries.forEach((entry, index) => {
    const offset = HEADER + index * ENTRY;
    view.setBigUint64(offset, entry.price, true);
    view.setUint32(offset + 8, entry.ts, true);
    data[offset + 12] = 2;
  });
  return data;
}

describe("parseDemoTape", () => {
  it("returns populated entries oldest first with USD prices", () => {
    const points = parseDemoTape(
      tape([
        { price: 15_000_000_000n, ts: 100 },
        { price: 14_850_000_000n, ts: 110 },
      ])
    );
    expect(points).toEqual([
      { time: 100, price: 150, units: 15_000_000_000n },
      { time: 110, price: 148.5, units: 14_850_000_000n },
    ]);
  });

  it("keeps only the newest entries", () => {
    const entries = Array.from({ length: 10 }, (_, i) => ({
      price: 15_000_000_000n + BigInt(i),
      ts: 100 + i,
    }));
    expect(parseDemoTape(tape(entries), 3).map((p) => p.time)).toEqual([107, 108, 109]);
  });

  it("reads a wrapped ring from the write head", () => {
    const entries = Array.from({ length: TAPE_CAPACITY }, (_, i) => ({
      price: 15_000_000_000n,
      ts: 1_000 + i,
    }));
    // head = 5 is the next write slot, so slot 4 is the newest entry and slot 5 the oldest.
    entries[3] = { price: 15_000_000_000n, ts: 8_999 };
    entries[4] = { price: 15_000_000_000n, ts: 9_000 };
    const points = parseDemoTape(tape(entries, 5, TAPE_CAPACITY), 2);
    expect(points.map((p) => p.time)).toEqual([8_999, 9_000]);
  });

  it("rejects an account that is not the demo tape", () => {
    const data = tape([{ price: 15_000_000_000n, ts: 100 }]);
    data[1] = 0;
    expect(() => parseDemoTape(data)).toThrow("demo tape");
    expect(() => parseDemoTape(new Uint8Array(10))).toThrow("demo tape");
  });
});

describe("findTouch", () => {
  const points = [
    { time: 90, price: 140, units: 14_000_000_000n },
    { time: 110, price: 150, units: 15_000_000_000n },
    { time: 120, price: 146.9, units: 14_690_000_000n },
    { time: 130, price: 150, units: 15_000_000_000n },
  ];

  it("finds the first long-side entry at or below the limit inside the window", () => {
    expect(
      findTouch(points, { side: 0, limit: 14_700_000_000n, startTs: 100, expiryTs: 400 })
    ).toMatchObject({ time: 120 });
  });

  it("ignores entries before the cover started", () => {
    expect(
      findTouch(points, { side: 0, limit: 14_100_000_000n, startTs: 100, expiryTs: 400 })
    ).toBeUndefined();
  });

  it("finds short-side touches at or above the limit", () => {
    expect(
      findTouch(points, { side: 1, limit: 15_000_000_000n, startTs: 100, expiryTs: 400 })
    ).toMatchObject({ time: 110 });
  });
});
