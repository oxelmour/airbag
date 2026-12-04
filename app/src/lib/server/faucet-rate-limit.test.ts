import { describe, expect, it } from "vitest";

import { createFaucetRateLimiter } from "./faucet-rate-limit.js";

describe("faucet rate limiter", () => {
  it("limits both the client IP and wallet for one hour", async () => {
    const counts = new Map<string, number>();
    const redis = {
      eval: async (_script: string, keys: string[]) => {
        const limited = keys.find((key) => (counts.get(key) ?? 0) >= 1);
        if (limited) return [0, 3_600_000];
        for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
        return [1, 0];
      },
    };
    const limiter = createFaucetRateLimiter(redis);

    expect(await limiter.limit("192.0.2.1", "wallet-a")).toMatchObject({ allowed: true });
    expect(await limiter.limit("192.0.2.1", "wallet-b")).toEqual({
      allowed: false,
      retryAfterSeconds: 3600,
    });
    expect(await limiter.limit("192.0.2.2", "wallet-a")).toEqual({
      allowed: false,
      retryAfterSeconds: 3600,
    });
  });
});
