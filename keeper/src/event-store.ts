import type { KeeperEvent } from "./events.js";
import {
  applyEvents,
  emptyIndexState,
  getCoversByOwner,
  getStats,
  getVaultActivity,
  type IndexedCover,
  type IndexedEvent,
} from "./indexer.js";

const encode = (value: unknown) =>
  JSON.stringify(value, (_, v) => (typeof v === "bigint" ? { bigint: String(v) } : v));
const decode = (value: string) =>
  JSON.parse(value, (_, v) =>
    v && typeof v === "object" && typeof v.bigint === "string" ? BigInt(v.bigint) : v
  );

export class EventStore {
  private sql: SqlStorage;
  constructor(
    private storage: DurableObjectStorage,
    private vaultByAsset: Record<string, string>
  ) {
    this.sql = storage.sql;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS index_signatures (seq INTEGER PRIMARY KEY AUTOINCREMENT, signature TEXT NOT NULL UNIQUE)"
    );
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS index_covers (address TEXT PRIMARY KEY, owner TEXT NOT NULL, payload TEXT NOT NULL)"
    );
    this.sql.exec("CREATE INDEX IF NOT EXISTS index_cover_owner ON index_covers(owner)");
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS index_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, signature TEXT NOT NULL, event_index INTEGER NOT NULL, vault TEXT, payload TEXT NOT NULL, UNIQUE(signature, event_index))"
    );
    this.sql.exec("CREATE INDEX IF NOT EXISTS index_event_vault ON index_events(vault, seq)");
  }

  cursor(): string | undefined {
    return this.sql
      .exec<{ signature: string }>(
        "SELECT signature FROM index_signatures ORDER BY seq DESC LIMIT 1"
      )
      .toArray()[0]?.signature;
  }

  private coverState() {
    return Object.fromEntries(
      this.sql
        .exec<{ address: string; payload: string }>("SELECT address, payload FROM index_covers")
        .toArray()
        .map((row) => [row.address, decode(row.payload) as IndexedCover])
    );
  }

  apply(signature: string, events: readonly KeeperEvent[]) {
    this.storage.transactionSync(() => {
      if (
        this.sql
          .exec("SELECT signature FROM index_signatures WHERE signature = ?", signature)
          .toArray().length
      )
        return;
      const state = applyEvents(
        { ...emptyIndexState(), covers: events.length ? this.coverState() : {} },
        signature,
        events
      );
      for (const [eventIndex, event] of events.entries()) {
        const cover = "cover" in event ? state.covers[event.cover] : undefined;
        if (cover)
          this.sql.exec(
            "INSERT OR REPLACE INTO index_covers VALUES (?, ?, ?)",
            cover.address,
            cover.owner,
            encode(cover)
          );
        const vault =
          "vault" in event
            ? event.vault
            : cover && ["coverBought", "coverTriggered", "coverExpired"].includes(event.type)
              ? this.vaultByAsset[cover.asset]
              : undefined;
        this.sql.exec(
          "INSERT INTO index_events (signature, event_index, vault, payload) VALUES (?, ?, ?, ?)",
          signature,
          eventIndex,
          vault ?? null,
          encode(event)
        );
      }
      this.sql.exec("INSERT INTO index_signatures (signature) VALUES (?)", signature);
    });
  }

  covers(owner: string) {
    const covers = this.sql
      .exec<{ address: string; payload: string }>(
        "SELECT address, payload FROM index_covers WHERE owner = ? ORDER BY rowid",
        owner
      )
      .toArray();
    return getCoversByOwner(
      {
        ...emptyIndexState(),
        covers: Object.fromEntries(
          covers.map((row) => [row.address, decode(row.payload) as IndexedCover])
        ),
      },
      owner
    );
  }

  activity(vault: string, limit: number) {
    const events = this.sql
      .exec<{ signature: string; event_index: number; payload: string }>(
        "SELECT signature, event_index, payload FROM index_events WHERE vault = ? ORDER BY seq DESC LIMIT ?",
        vault,
        limit
      )
      .toArray()
      .reverse()
      .map((row) => ({
        signature: row.signature,
        eventIndex: row.event_index,
        event: decode(row.payload) as KeeperEvent,
      }));
    return getVaultActivity({ ...emptyIndexState(), events }, limit);
  }

  stats() {
    // shortcut: aggregate retained events in memory for MVP traffic; use SQL rollups as history grows.
    const events: IndexedEvent[] = this.sql
      .exec<{ signature: string; event_index: number; payload: string }>(
        "SELECT signature, event_index, payload FROM index_events ORDER BY seq"
      )
      .toArray()
      .map((row) => ({
        signature: row.signature,
        eventIndex: row.event_index,
        event: decode(row.payload) as KeeperEvent,
      }));
    return getStats({ ...emptyIndexState(), covers: this.coverState(), events });
  }
}
