import { expect, it, vi } from "vitest";
vi.mock("cloudflare:workers", () => ({ DurableObject: class {} }));
import worker, { type Env } from "./worker.js";

it("opens CORS for health like cover reads while keeping start private", async () => {
  const env = {
    START_SECRET: "test-only",
    KEEPER: {
      getByName: () => ({
        covers: async () => [],
        health: async () => ({ lastTickTime: null }),
        start: async () => ({ started: true }),
      }),
    },
  } as unknown as Env;
  const fetch = (path: string, method = "GET", headers = {}) =>
    worker.fetch(new Request(`http://localhost${path}`, { method, headers }), env);
  const covers = await fetch("/covers?owner=11111111111111111111111111111111");
  const health = await fetch("/health");
  expect(health.status).toBe(200);
  expect(await health.json()).toEqual({ lastTickTime: null });
  expect(health.headers.get("access-control-allow-origin")).toBe("*");
  expect(health.headers.get("access-control-allow-origin")).toBe(
    covers.headers.get("access-control-allow-origin")
  );
  const options = await fetch("/health", "OPTIONS");
  expect(options.status).toBe(204);
  expect(options.headers.get("access-control-allow-origin")).toBe("*");
  for (const [response, status] of [
    [await fetch("/start", "POST", { "x-start-secret": "test-only" }), 200],
    [await fetch("/start", "POST"), 401],
    [await fetch("/start", "OPTIONS"), 404],
  ] as const) {
    expect(response.status).toBe(status);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  }
});

it("serves read routes with CORS, five-second caching and decimal token amounts", async () => {
  const query = vi.fn(async () => ({ payouts: 10000000n }));
  const env = {
    KEEPER: { getByName: () => ({ stats: query, covers: query, activity: query }) },
  } as unknown as Env;
  const get = (path: string, method = "GET") =>
    worker.fetch(new Request(`http://localhost${path}`, { method }), env);
  const stats = await get("/stats");
  expect(await stats.json()).toEqual({ payouts: "10000000" });
  expect(stats.headers.get("access-control-allow-origin")).toBe("*");
  expect(stats.headers.get("cache-control")).toBe("public, max-age=5");
  expect((await get("/covers?owner=11111111111111111111111111111111")).status).toBe(200);
  expect((await get("/vault/1/activity?limit=0")).status).toBe(200);
  for (const path of [
    "/covers",
    "/covers?owner=bad",
    "/vault/2/activity",
    "/vault/0/activity?limit=-1",
    "/vault/0/activity?limit=1.5",
    "/vault/0/activity?limit=101",
  ])
    expect((await get(path)).status).toBe(400);
  expect((await get("/stats", "OPTIONS")).status).toBe(204);
});

it("returns decimal purchase nonces and explicit nulls in cover history", async () => {
  const env = {
    KEEPER: {
      getByName: () => ({
        covers: async () => [{ nonce: "18446744073709551615" }, { nonce: null }],
      }),
    },
  } as unknown as Env;
  const response = await worker.fetch(
    new Request("http://localhost/covers?owner=11111111111111111111111111111111"),
    env
  );
  expect(await response.json()).toEqual([{ nonce: "18446744073709551615" }, { nonce: null }]);
});
