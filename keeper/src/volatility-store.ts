import type { OracleAsset } from "./accounts.js";
import { realizedVol, nextVolatility } from "./volatility.js";

export class VolatilityStore {
  constructor(
    private sql: SqlStorage,
    private interval = 3600
  ) {
    sql.exec(
      "CREATE TABLE IF NOT EXISTS samples (assetId INTEGER, minute INTEGER, price REAL NOT NULL, PRIMARY KEY (assetId, minute))"
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS volatility (assetId INTEGER PRIMARY KEY, currentBps INTEGER, realizedBps INTEGER, lastChecked INTEGER)"
    );
  }

  record(asset: OracleAsset, price: number | null, now: number): number | null {
    const minute = Math.floor(now / 60);
    this.sql.exec("DELETE FROM samples WHERE minute <= ?", minute - 1440);
    this.sql.exec(
      "INSERT INTO volatility (assetId, currentBps) VALUES (?, ?) ON CONFLICT(assetId) DO UPDATE SET currentBps = excluded.currentBps",
      asset.assetId,
      asset.volatilityBps
    );
    if (price === null) return null;
    this.sql.exec("INSERT OR IGNORE INTO samples VALUES (?, ?, ?)", asset.assetId, minute, price);
    const { lastChecked } = this.sql
      .exec<{ lastChecked: number | null }>(
        "SELECT lastChecked FROM volatility WHERE assetId = ?",
        asset.assetId
      )
      .toArray()[0]!;
    if (lastChecked !== null && now - lastChecked < this.interval) return null;
    const rows = this.sql
      .exec<{ minute: number; price: number }>(
        "SELECT minute, price FROM samples WHERE assetId = ? ORDER BY minute",
        asset.assetId
      )
      .toArray();
    // Missing minutes are not one-minute returns: use only the contiguous tail.
    let start = rows.length - 1;
    while (start > 0 && rows[start]!.minute - rows[start - 1]!.minute === 1) start--;
    if (rows.length - start < 2) return null;
    const realized = realizedVol(rows.slice(start).map((row) => row.price));
    this.sql.exec(
      "UPDATE volatility SET realizedBps = ? WHERE assetId = ?",
      realized,
      asset.assetId
    );
    const next = nextVolatility(asset.volatilityBps, realized);
    if (next === null) this.submitted(asset.assetId, now);
    return next;
  }

  submitted(assetId: number, now: number) {
    this.sql.exec("UPDATE volatility SET lastChecked = ? WHERE assetId = ?", now, assetId);
  }

  health() {
    return this.sql
      .exec(
        "SELECT v.*, COUNT(s.minute) AS sampleCount, MAX(s.minute) * 60 AS lastSampleTime FROM volatility v LEFT JOIN samples s ON s.assetId = v.assetId GROUP BY v.assetId ORDER BY v.assetId"
      )
      .toArray();
  }
}
