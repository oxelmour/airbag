import { describe, expect, it } from "vitest";
import {
  clearDemoRecord,
  demoRecordFromPurchase,
  readDemoRecord,
  writeDemoRecord,
  type DemoRecord,
} from "./demo-record";
import type { PendingCoverPurchase } from "../protect/pending-purchase";

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

const record: DemoRecord = {
  version: 1,
  owner: "Owner1111111111111111111111111111111111111",
  cover: "Cover1111111111111111111111111111111111111",
  vault: "Vault1111111111111111111111111111111111111",
  nonce: "123456789",
  limit: "14700000000",
  payout: "60000000",
  premium: "2500000",
  baseline: "97500000",
};

describe("demo record", () => {
  it("round-trips and clears per wallet", () => {
    const storage = memory();
    expect(readDemoRecord(storage, record.owner)).toBeUndefined();
    writeDemoRecord(storage, { ...record, wickSentAt: 1_700_000_000 });
    expect(readDemoRecord(storage, record.owner)).toEqual({ ...record, wickSentAt: 1_700_000_000 });
    expect(readDemoRecord(storage, "Other")).toBeUndefined();
    clearDemoRecord(storage, record.owner);
    expect(readDemoRecord(storage, record.owner)).toBeUndefined();
  });

  it("fails closed on corrupt or foreign data", () => {
    const key = `airbag:demo-cover:${record.owner}`;
    expect(() => readDemoRecord(memory({ [key]: "{not json" }), record.owner)).toThrow("clear it");
    expect(() =>
      readDemoRecord(memory({ [key]: JSON.stringify({ ...record, nonce: "-1" }) }), record.owner)
    ).toThrow("invalid");
    expect(() =>
      readDemoRecord(memory({ [key]: JSON.stringify({ ...record, owner: "Other" }) }), record.owner)
    ).toThrow("invalid");
  });
});

describe("a record without a known baseline", () => {
  it("round-trips, so a failed balance read after buying never invents a number", () => {
    const storage = memory();
    const { baseline: _unused, ...withoutBaseline } = record;
    writeDemoRecord(storage, withoutBaseline);
    expect(readDemoRecord(storage, record.owner)).toEqual(withoutBaseline);
  });

  it("demoRecordFromPurchase leaves the baseline out when it is unknown", () => {
    const purchase = {
      version: 1,
      owner: record.owner,
      cover: record.cover,
      vault: record.vault,
      nonce: record.nonce,
      signature: "sig",
      asset: "DEMO-SOL",
      side: "long",
      limit: record.limit,
      windowSecs: "300",
      payout: record.payout,
      premium: record.premium,
      lastValidBlockHeight: "99",
    } as const;
    expect(demoRecordFromPurchase(purchase, undefined)).not.toHaveProperty("baseline");
  });
});

describe("demoRecordFromPurchase", () => {
  it("keeps the purchase nonce and the post-purchase balance", () => {
    const purchase: PendingCoverPurchase = {
      version: 1,
      owner: record.owner,
      cover: record.cover,
      vault: record.vault,
      nonce: record.nonce,
      signature: "sig",
      asset: "DEMO-SOL",
      side: "long",
      limit: record.limit,
      windowSecs: "300",
      payout: record.payout,
      premium: record.premium,
      lastValidBlockHeight: "99",
    };
    expect(demoRecordFromPurchase(purchase, 97_500_000n)).toEqual(record);
  });
});
