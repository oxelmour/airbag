import { DurableObject } from "cloudflare:workers";
import { address, createKeyPairSignerFromBytes } from "@solana/kit";
import { VolatilityStore } from "./volatility-store.js";
import { deploymentFor, runTick, type FeedHealth } from "./loop.js";
import { EventStore } from "./event-store.js";
import { pollEvents } from "./poll-events.js";

export interface Env {
  KEEPER: DurableObjectNamespace<KeeperLoop>;
  SOLANA_RPC_URL: string;
  /** Optional RPC for getSignaturesForAddress/getTransaction when SOLANA_RPC_URL serves no history. */
  HISTORY_RPC_URL?: string;
  KEEPER_SECRET_KEY: string;
  DEMO_AUTHORITY_SECRET_KEY?: string;
  START_SECRET: string;
  CLUSTER?: string;
  LOCAL_VOLATILITY_INTERVAL_SECONDS?: string;
}

export class KeeperLoop extends DurableObject<Env> {
  private volatility: VolatilityStore;
  private index: EventStore;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const interval = env.LOCAL_VOLATILITY_INTERVAL_SECONDS;
    if (
      interval &&
      (!Number.isInteger(Number(interval)) ||
        Number(interval) < 1 ||
        (env.CLUSTER && env.CLUSTER !== "localnet") ||
        !["127.0.0.1", "localhost", "[::1]"].includes(new URL(env.SOLANA_RPC_URL).hostname))
    )
      throw new Error("Invalid local volatility interval");
    this.volatility = new VolatilityStore(ctx.storage.sql, interval ? Number(interval) : 3600);
    const deployment = deploymentFor(env.CLUSTER);
    this.index = new EventStore(
      ctx.storage,
      Object.fromEntries(
        deployment.assets.map((asset) => [
          asset.asset,
          deployment.vaults.find((vault) => vault.vaultId === (asset.assetId === 3 ? 1 : 0))!.vault,
        ])
      )
    );
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS nonces (cover TEXT PRIMARY KEY, nonce TEXT NOT NULL)"
    );
  }

  async start() {
    if ((await this.ctx.storage.getAlarm()) === null)
      await this.ctx.storage.setAlarm(Date.now() + 3000);
    if (!this.env.DEMO_AUTHORITY_SECRET_KEY)
      console.warn(
        JSON.stringify({ event: "demo_disabled", reason: "missing_demo_authority_secret" })
      );
    return { started: true };
  }

  async covers(owner: string) {
    return this.index.covers(owner);
  }
  async activity(vaultId: number, limit: number) {
    const vault = deploymentFor(this.env.CLUSTER).vaults.find(
      (vault) => vault.vaultId === vaultId
    )!;
    return this.index.activity(vault.vault, limit);
  }
  async stats() {
    return this.index.stats();
  }

  async health() {
    const snapshot = await this.ctx.storage.get<{
      feeds: FeedHealth[];
      chainTime: number;
      readTime: number;
    }>("health");
    const now = snapshot
      ? snapshot.chainTime + Math.floor((Date.now() - snapshot.readTime) / 1000)
      : 0;
    return {
      lastTickTime: (await this.ctx.storage.get<number>("lastTickTime")) ?? null,
      demo: this.env.DEMO_AUTHORITY_SECRET_KEY ? "enabled" : "disabled",
      volatility: this.volatility.health(),
      feeds: (snapshot?.feeds ?? []).map((feed) => ({
        ...feed,
        ageSeconds:
          feed.lastObservedTimestamp === null
            ? null
            : Math.max(0, now - feed.lastObservedTimestamp),
      })),
    };
  }

  async alarm() {
    await this.ctx.storage.setAlarm(Date.now() + 3000);
    await this.ctx.storage.put("lastTickTime", Date.now());
    try {
      await pollEvents(
        this.env.HISTORY_RPC_URL || this.env.SOLANA_RPC_URL,
        deploymentFor(this.env.CLUSTER).program,
        this.index
      );
    } catch {
      console.warn(JSON.stringify({ event: "index_failed" }));
    }
    try {
      const bytes: unknown = JSON.parse(this.env.KEEPER_SECRET_KEY);
      if (
        !Array.isArray(bytes) ||
        bytes.length !== 64 ||
        !bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)
      )
        throw new Error("Invalid keeper key");
      const signer = await createKeyPairSignerFromBytes(new Uint8Array(bytes));
      const demoAuthority = this.env.DEMO_AUTHORITY_SECRET_KEY
        ? await createKeyPairSignerFromBytes(
            parseSecretKey(this.env.DEMO_AUTHORITY_SECRET_KEY, "Invalid demo authority key")
          )
        : undefined;
      let snapshot: { feeds: FeedHealth[]; chainTime: number; readTime: number } | undefined;
      await runTick(
        this.env.SOLANA_RPC_URL,
        signer,
        demoAuthority,
        deploymentFor(this.env.CLUSTER),
        {
          get: (key) =>
            this.ctx.storage.sql
              .exec<{ nonce: string }>("SELECT nonce FROM nonces WHERE cover = ?", key)
              .toArray()[0]?.nonce,
          put: (key, nonce) => {
            this.ctx.storage.sql.exec("INSERT OR REPLACE INTO nonces VALUES (?, ?)", key, nonce);
          },
        },
        (feeds, chainTime) => {
          snapshot = { feeds, chainTime, readTime: Date.now() };
        },
        this.volatility,
        this.env.HISTORY_RPC_URL || this.env.SOLANA_RPC_URL
      );
      if (snapshot) await this.ctx.storage.put("health", snapshot);
    } catch {
      console.warn(JSON.stringify({ event: "tick_failed" }));
    }
  }
}

function parseSecretKey(secret: string, errorMessage: string): Uint8Array {
  const bytes: unknown = JSON.parse(secret);
  if (
    !Array.isArray(bytes) ||
    bytes.length !== 64 ||
    !bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)
  )
    throw new Error(errorMessage);
  return new Uint8Array(bytes);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const activity = /^\/vault\/([^/]+)\/activity$/.exec(path);
    if (path === "/covers" || path === "/stats" || path === "/health" || activity) {
      const headers = {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Cache-Control": "public, max-age=5",
        "Content-Type": "application/json",
      };
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
      if (request.method !== "GET") return new Response(null, { status: 405, headers });
      const owner = url.searchParams.get("owner");
      const limit = url.searchParams.get("limit") ?? "50";
      try {
        if (path === "/covers") address(owner ?? "");
        if (
          activity &&
          (!/^[01]$/.test(activity[1]!) || !/^\d+$/.test(limit) || Number(limit) > 100)
        )
          throw new Error("Invalid query");
      } catch {
        return new Response('{"error":"Invalid owner, vault or limit (0–100)"}', {
          status: 400,
          headers,
        });
      }
      const stub = env.KEEPER.getByName(env.CLUSTER ?? "localnet");
      const result =
        path === "/covers"
          ? await stub.covers(owner!)
          : activity
            ? await stub.activity(Number(activity[1]), Number(limit))
            : path === "/health"
              ? await stub.health()
              : await stub.stats();
      return new Response(
        JSON.stringify(result, (_, value) => (typeof value === "bigint" ? String(value) : value)),
        { headers }
      );
    }
    if (request.method === "POST" && path === "/start") {
      if (!env.START_SECRET || request.headers.get("x-start-secret") !== env.START_SECRET)
        return new Response("Unauthorized", { status: 401 });
      return Response.json(await env.KEEPER.getByName(env.CLUSTER ?? "localnet").start());
    }
    return new Response("Not found", { status: 404 });
  },
};
