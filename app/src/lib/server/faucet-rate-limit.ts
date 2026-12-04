import { createHash } from "node:crypto";

import type { RedisEvalClient } from "./rpc-rate-limit.js";

const CLAIM_BOTH = `
local limit = tonumber(ARGV[2])
local ttl = tonumber(ARGV[1])
local retry = 0
for _, key in ipairs(KEYS) do
  local count = tonumber(redis.call("GET", key) or "0")
  if count >= limit then
    local remaining = redis.call("PTTL", key)
    if remaining <= 0 then remaining = ttl end
    retry = math.max(retry, remaining)
  end
end
if retry > 0 then return { 0, retry } end
for _, key in ipairs(KEYS) do
  local count = redis.call("INCR", key)
  if count == 1 then redis.call("PEXPIRE", key, ttl) end
end
return { 1, 0 }
`;

export interface FaucetRateLimiter {
  limit(ip: string, wallet: string): Promise<{ allowed: boolean; retryAfterSeconds?: number }>;
}

export function createFaucetRateLimiter(redis: RedisEvalClient): FaucetRateLimiter {
  return {
    async limit(ip, wallet) {
      const ipHash = createHash("sha256").update(ip).digest("hex");
      const walletHash = createHash("sha256").update(wallet).digest("hex");
      const result = await redis.eval(
        CLAIM_BOTH,
        [`airbag:faucet:ip:${ipHash}`, `airbag:faucet:wallet:${walletHash}`],
        [3_600_000, 1]
      );
      if (!Array.isArray(result) || result.length !== 2) {
        throw new Error("Unexpected faucet rate-limit response");
      }

      const allowed = Number(result[0]);
      const ttlMs = Number(result[1]);
      if ((allowed !== 0 && allowed !== 1) || !Number.isFinite(ttlMs)) {
        throw new Error("Invalid faucet rate-limit response");
      }
      return allowed === 1
        ? { allowed: true }
        : { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)) };
    },
  };
}
