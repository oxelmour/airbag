import { createHash, randomUUID } from "node:crypto";

import type { RedisEvalClient } from "./rpc-rate-limit.js";

const CLAIM_BOTH = `
local ttl = tonumber(ARGV[2])
local retry = 0
for _, key in ipairs(KEYS) do
  if redis.call("EXISTS", key) == 1 then
    local remaining = redis.call("PTTL", key)
    if remaining <= 0 then remaining = ttl end
    retry = math.max(retry, remaining)
  end
end
if retry > 0 then return { 0, retry } end
for _, key in ipairs(KEYS) do
  redis.call("SET", key, ARGV[1], "PX", ttl)
end
return { 1, 0 }
`;

const RELEASE_BOTH = `
for _, key in ipairs(KEYS) do
  if redis.call("GET", key) == ARGV[1] then redis.call("DEL", key) end
end
return 1
`;

export interface FaucetRateLimitDecision {
  allowed: boolean;
  retryAfterSeconds?: number;
  release?: () => Promise<void>;
}

export interface FaucetRateLimiter {
  limit(ip: string, wallet: string): Promise<FaucetRateLimitDecision>;
}

export function createFaucetRateLimiter(redis: RedisEvalClient): FaucetRateLimiter {
  return {
    async limit(ip, wallet) {
      const ipHash = createHash("sha256").update(ip).digest("hex");
      const walletHash = createHash("sha256").update(wallet).digest("hex");
      const keys = [`airbag:faucet:ip:${ipHash}`, `airbag:faucet:wallet:${walletHash}`];
      const token = randomUUID();
      const result = await redis.eval(CLAIM_BOTH, keys, [token, 3_600_000]);
      if (!Array.isArray(result) || result.length !== 2) {
        throw new Error("Unexpected faucet rate-limit response");
      }

      const allowed = Number(result[0]);
      const ttlMs = Number(result[1]);
      if ((allowed !== 0 && allowed !== 1) || !Number.isFinite(ttlMs)) {
        throw new Error("Invalid faucet rate-limit response");
      }
      if (allowed === 0) {
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)) };
      }
      return {
        allowed: true,
        release: async () => {
          const released = await redis.eval(RELEASE_BOTH, keys, [token]);
          if (released !== 1) throw new Error("Unexpected faucet reservation release response");
        },
      };
    },
  };
}
