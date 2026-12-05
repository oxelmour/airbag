import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { EventStore } from "./event-store.js";
import type { KeeperEvent } from "./events.js";

it("retains paid covers across restart, deduplicates signatures and separates vaults", () => {
  const db = new DatabaseSync(":memory:");
  const storage = {
    sql: {
      exec(query: string, ...args: (string | number)[]) {
        const statement = db.prepare(query);
        const rows = statement.all(...args);
        return { toArray: () => rows };
      },
    },
    transactionSync(fn: () => void) {
      db.exec("BEGIN");
      try {
        fn();
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as DurableObjectStorage;
  let store = new EventStore(storage, { asset: "demo" });
  const bought: KeeperEvent = {
    type: "coverBought",
    cover: "cover",
    owner: "buyer",
    asset: "asset",
    side: 0,
    limit: 14700000000n,
    payout: 10000000n,
    premium: 100000n,
    startTs: 120n,
    expiryTs: 420n,
    nonce: "18446744073709551615",
  };
  store.apply("buy", [bought]);
  store.apply("pay", [
    {
      type: "coverTriggered",
      cover: "cover",
      owner: "buyer",
      payout: 10000000n,
      price: 146n,
      ts: 121n,
      source: 2,
    },
  ]);
  store.apply("deposit", [
    { type: "deposit", owner: "lp", vault: "main", amount: 100n, shares: 100n },
  ]);
  store.apply("pay", [
    {
      type: "coverTriggered",
      cover: "cover",
      owner: "buyer",
      payout: 10000000n,
      price: 146n,
      ts: 121n,
      source: 2,
    },
  ]);
  store = new EventStore(storage, { asset: "demo" });
  expect(store.cursor()).toBe("deposit");
  expect(store.covers("buyer")[0]).toMatchObject({
    outcome: "paid",
    premium: 100000n,
    nonce: "18446744073709551615",
  });
  expect(store.covers("other")).toEqual([]);
  expect(store.stats()).toMatchObject({
    uniqueBuyers: 1,
    coversBought: 1,
    payouts: 10000000n,
    lpDeposits: 100n,
    byAsset: { asset: { payouts: 10000000n } },
  });
  expect(store.activity("main", 50)).toHaveLength(1);
  expect(store.activity("demo", 50)).toHaveLength(2);
  expect(store.activity("demo", 1)[0]?.signature).toBe("pay");
  expect(store.activity("demo", 0)).toEqual([]);
  // Payloads written before nonce indexing must still expose an explicit null.
  db.exec("UPDATE index_covers SET payload = json_remove(payload, '$.nonce')");
  store = new EventStore(storage, { asset: "demo" });
  expect(store.covers("buyer")[0]?.nonce).toBeNull();
  db.close();
});
