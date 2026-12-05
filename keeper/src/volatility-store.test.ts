import { expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { VolatilityStore } from "./volatility-store.js";
import type { OracleAsset } from "./accounts.js";

function makeStore(interval = 3600) {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(query: string, ...args: (string | number)[]) {
      const statement = db.prepare(query);
      if (!query.startsWith("SELECT")) statement.run(...args);
      return { toArray: () => statement.all(...args) };
    },
  } as unknown as SqlStorage;
  return { db, sql, store: new VolatilityStore(sql, interval) };
}

it("persists minute samples, gates hourly changes, skips small changes and trims a day", () => {
  const { db, sql, store: initialStore } = makeStore();
  const asset = { assetId: 0, volatilityBps: 8000 } as OracleAsset;
  let store = initialStore;
  expect(store.record(asset, 100, 6000)).toBeNull();
  expect(store.record(asset, 999, 6003)).toBeNull();
  store = new VolatilityStore(sql);
  for (let minute = 101; minute <= 459; minute++) store.record(asset, 100, minute * 60);
  const firstCheck = 459 * 60;
  expect(store.health()[0]).toMatchObject({ sampleCount: 360, currentBps: 8000, realizedBps: 0 });
  store.submitted(0, firstCheck);
  expect(store.record(asset, 100, firstCheck + 60)).toBeNull();
  expect(store.record({ ...asset, volatilityBps: 4000 }, 100, firstCheck + 3600)).toBeNull();
  expect(store.health()[0]).toMatchObject({ lastChecked: firstCheck + 3600 });
  expect(store.record({ ...asset, volatilityBps: 4000 }, 100, firstCheck + 3660)).toBeNull();
  store.record(asset, null, firstCheck + 3660 + 86400);
  expect(store.health()[0]).toMatchObject({ sampleCount: 0, waitingForHistory: true });
  db.close();
});

it("waits for 360 samples and reports when history is still incomplete", () => {
  const { db, store } = makeStore();
  const asset = { assetId: 0, volatilityBps: 8000 } as OracleAsset;

  for (let minute = 0; minute < 359; minute++) {
    expect(store.record(asset, 100, minute * 60)).toBeNull();
  }
  expect(store.health()[0]).toMatchObject({ sampleCount: 359, waitingForHistory: true });
  expect(store.record(asset, 100, 359 * 60)).toBe(4000);
  expect(store.health()[0]).toMatchObject({ sampleCount: 360, waitingForHistory: false });

  db.close();
});

it("skips returns across gaps longer than two minutes", () => {
  const { db, store } = makeStore();
  const asset = { assetId: 0, volatilityBps: 8000 } as OracleAsset;
  const oneMinuteReturn = 0.08 / Math.sqrt(525_600);

  for (let minute = 0; minute < 180; minute++) store.record(asset, 1_000, minute * 60);
  for (let sample = 0; sample < 180; sample++) {
    const minute = 182 + sample;
    const price = 100 * Math.exp(sample % 2 === 0 ? 0 : oneMinuteReturn);
    store.record(asset, price, minute * 60);
  }

  expect(store.health()[0]).toMatchObject({ sampleCount: 360, realizedBps: 566 });
  db.close();
});
