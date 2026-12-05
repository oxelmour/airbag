import { describe, expect, it, vi } from "vitest";

import { AIRBAG_PROGRAM_ADDRESS } from "@airbag/sdk";

import { handleRpcProxy, validateRpcRequest } from "./rpc-proxy.js";
import { createRpcRateLimiter } from "./rpc-rate-limit.js";

describe("RPC proxy request validation", () => {
  it("rejects non-whitelisted methods", () => {
    expect(() =>
      validateRpcRequest({ jsonrpc: "2.0", id: 1, method: "requestAirdrop", params: [] })
    ).toThrow("JSON-RPC method is not allowed");
  });

  it("rejects getProgramAccounts for any other program", () => {
    expect(() =>
      validateRpcRequest({
        jsonrpc: "2.0",
        id: 1,
        method: "getProgramAccounts",
        params: ["11111111111111111111111111111111"],
      })
    ).toThrow("getProgramAccounts is limited to the Airbag program");
  });

  it("allows getProgramAccounts for the Airbag program", () => {
    expect(() =>
      validateRpcRequest({
        jsonrpc: "2.0",
        id: 1,
        method: "getProgramAccounts",
        params: [AIRBAG_PROGRAM_ADDRESS],
      })
    ).not.toThrow();
  });

  it("rejects getTokenAccountsByOwner, which the app no longer uses and the production RPC refuses", () => {
    expect(() =>
      validateRpcRequest({
        jsonrpc: "2.0",
        id: 1,
        method: "getTokenAccountsByOwner",
        params: ["11111111111111111111111111111111", { mint: "11111111111111111111111111111111" }],
      })
    ).toThrow("JSON-RPC method is not allowed");
  });

  it("allows the balance reads the app uses", () => {
    for (const method of ["getBalance", "getTokenAccountBalance", "getAccountInfo"]) {
      expect(() => validateRpcRequest({ jsonrpc: "2.0", id: 1, method, params: [] })).not.toThrow();
    }
  });

  it("allows getBlockHeight", () => {
    expect(() =>
      validateRpcRequest({ jsonrpc: "2.0", id: 1, method: "getBlockHeight", params: [] })
    ).not.toThrow();
  });

  it("forwards getBlockHeight through the RPC proxy", async () => {
    const fetcher = vi.fn<typeof fetch>(
      async () => new Response('{"jsonrpc":"2.0","id":1,"result":501}')
    );
    const response = await handleRpcProxy({
      request: new Request("http://localhost/api/rpc", {
        method: "POST",
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getBlockHeight", params: [] }),
      }),
      rpcUrl: "https://rpc.invalid",
      clientIp: "192.0.2.1",
      rateLimiter: null,
      development: true,
      fetcher,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ jsonrpc: "2.0", id: 1, result: 501 });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("rejects batches over ten calls", () => {
    const batch = Array.from({ length: 11 }, (_, id) => ({
      jsonrpc: "2.0",
      id,
      method: "getSlot",
    }));

    expect(() => validateRpcRequest(batch)).toThrow("at most 10 calls");
  });
});

describe("RPC rate limiter", () => {
  it("keeps production fail-closed when Upstash is absent", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const response = await handleRpcProxy({
      request: new Request("http://localhost/api/rpc", { method: "POST", body: "invalid JSON" }),
      rpcUrl: "https://rpc.invalid",
      clientIp: "192.0.2.1",
      rateLimiter: null,
      development: false,
      fetcher,
    });
    expect(response.status).toBe(503);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("charges ten units for a batch, rejecting call 61 while a single call still works", async () => {
    const counts = new Map<string, number>();
    const redis = {
      eval: async (_script: string, keys: string[], args: (string | number)[]) => {
        const count = (counts.get(keys[0]) ?? 0) + Number(args[1] ?? 1);
        counts.set(keys[0], count);
        return [count, 10_000];
      },
    };
    const rateLimiter = createRpcRateLimiter(redis);
    const fetcher = vi.fn<typeof fetch>(async () => new Response('{"result":1}'));
    const send = (count: number, ip = "192.0.2.1") =>
      handleRpcProxy({
        request: new Request("http://localhost/api/rpc", {
          method: "POST",
          body: JSON.stringify(
            count === 1
              ? { jsonrpc: "2.0", id: 1, method: "getSlot" }
              : Array.from({ length: count }, (_, id) => ({
                  jsonrpc: "2.0",
                  id,
                  method: "getSlot",
                }))
          ),
        }),
        rpcUrl: "https://rpc.invalid",
        clientIp: ip,
        rateLimiter,
        development: false,
        fetcher,
      });
    for (let batch = 0; batch < 6; batch++) expect((await send(10)).status).toBe(200);
    const rejected = await send(1);
    expect(rejected.status).toBe(429);
    expect(rejected.headers.get("retry-after")).toBe("10");
    expect(fetcher).toHaveBeenCalledTimes(6);
    expect((await send(1, "192.0.2.2")).status).toBe(200);
  });
  it("counts requests per IP and reports the retry delay after the limit", async () => {
    const counts = new Map<string, number>();
    const redis = {
      eval: vi.fn(async (_script: string, keys: string[], _args: (string | number)[]) => {
        const count = (counts.get(keys[0]) ?? 0) + 1;
        counts.set(keys[0], count);
        return [count, 8_500];
      }),
    };
    const limiter = createRpcRateLimiter(redis, { limit: 2, windowMs: 10_000 });

    expect(await limiter.limit("192.0.2.1")).toEqual({ allowed: true });
    expect(await limiter.limit("192.0.2.1")).toEqual({ allowed: true });
    expect(await limiter.limit("192.0.2.1")).toEqual({
      allowed: false,
      retryAfterSeconds: 9,
    });
    expect(await limiter.limit("192.0.2.2")).toEqual({ allowed: true });
    expect(redis.eval).toHaveBeenCalledTimes(4);
  });

  it("returns HTTP 429 with Retry-After when the IP exceeds its limit", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const response = await handleRpcProxy({
      request: new Request("http://localhost/api/rpc", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSlot" }),
      }),
      rpcUrl: "https://rpc.invalid",
      clientIp: "192.0.2.1",
      rateLimiter: { limit: async () => ({ allowed: false, retryAfterSeconds: 7 }) },
      development: true,
      fetcher,
    });

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("7");
    expect(fetcher).not.toHaveBeenCalled();
  });
});
