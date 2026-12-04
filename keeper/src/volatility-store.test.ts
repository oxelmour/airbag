import { expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { VolatilityStore } from "./volatility-store.js";
import type { OracleAsset } from "./accounts.js";

it("persists minute samples, gates hourly changes, skips small changes and trims a day", () => {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(query: string, ...args: (string | number)[]) {
      const statement = db.prepare(query);
      if (!query.startsWith("SELECT")) statement.run(...args);
      return { toArray: () => statement.all(...args) };
    },
  } as unknown as SqlStorage;
  const asset = { assetId: 0, volatilityBps: 8000 } as OracleAsset;
  let store = new VolatilityStore(sql);
  expect(store.record(asset, 100, 6000)).toBeNull();
  expect(store.record(asset, 999, 6003)).toBeNull();
  store = new VolatilityStore(sql);
  expect(store.record(asset, 100, 6060)).toBe(4000);
  expect(store.health()[0]).toMatchObject({ sampleCount: 2, currentBps: 8000, realizedBps: 0 });
  store.submitted(0, 6060);
  expect(store.record(asset, 100, 6120)).toBeNull();
  expect(store.record({ ...asset, volatilityBps: 4000 }, 100, 9660)).toBeNull();
  expect(store.health()[0]).toMatchObject({ lastChecked: 6060 });
  expect(store.record({ ...asset, volatilityBps: 4000 }, 100, 9720)).toBeNull();
  expect(store.health()[0]).toMatchObject({ lastChecked: 9720 });
  store.record(asset, null, 9720 + 86400);
  expect(store.health()[0]).toMatchObject({ sampleCount: 0 });
  db.close();
});
