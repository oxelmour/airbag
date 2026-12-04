import { DurableObject } from "cloudflare:workers";
import { createKeyPairSignerFromBytes } from "@solana/kit";
import { deploymentFor, runTick, type FeedHealth } from "./loop.js";

export interface Env {
  KEEPER: DurableObjectNamespace<KeeperLoop>;
  SOLANA_RPC_URL: string;
  KEEPER_SECRET_KEY: string;
  START_SECRET: string;
  CLUSTER?: string;
}

export class KeeperLoop extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS nonces (cover TEXT PRIMARY KEY, nonce TEXT NOT NULL)"
    );
  }

  async start() {
    if ((await this.ctx.storage.getAlarm()) === null)
      await this.ctx.storage.setAlarm(Date.now() + 3000);
    return { started: true };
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
      const bytes: unknown = JSON.parse(this.env.KEEPER_SECRET_KEY);
      if (
        !Array.isArray(bytes) ||
        bytes.length !== 64 ||
        !bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)
      )
        throw new Error("Invalid keeper key");
      const signer = await createKeyPairSignerFromBytes(new Uint8Array(bytes));
      let snapshot: { feeds: FeedHealth[]; chainTime: number; readTime: number } | undefined;
      await runTick(
        this.env.SOLANA_RPC_URL,
        signer,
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
        }
      );
      if (snapshot) await this.ctx.storage.put("health", snapshot);
    } catch {
      console.warn(JSON.stringify({ event: "tick_failed" }));
    }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (request.method === "GET" && path === "/health")
      return Response.json(await env.KEEPER.getByName(env.CLUSTER ?? "localnet").health());
    if (request.method === "POST" && path === "/start") {
      if (!env.START_SECRET || request.headers.get("x-start-secret") !== env.START_SECRET)
        return new Response("Unauthorized", { status: 401 });
      return Response.json(await env.KEEPER.getByName(env.CLUSTER ?? "localnet").start());
    }
    return new Response("Not found", { status: 404 });
  },
};
