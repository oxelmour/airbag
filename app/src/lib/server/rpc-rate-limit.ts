import { createHash } from "node:crypto";

const INCREMENT_AND_TTL = `
local count = redis.call("INCRBY", KEYS[1], ARGV[2])
if count == tonumber(ARGV[2]) then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
return { count, redis.call("PTTL", KEYS[1]) }
`;

export interface RedisEvalClient {
  eval(script: string, keys: string[], args: (string | number)[]): Promise<unknown>;
}

/** Minimal Upstash REST adapter kept behind the small interface used by the limiter. */
export function createUpstashRedisClient(
  url: string,
  token: string,
  fetcher: typeof fetch = fetch
): RedisEvalClient {
  return {
    async eval(script: string, keys: string[], args: (string | number)[]) {
      const command = ["EVAL", script, String(keys.length), ...keys, ...args.map(String)];
      const response = await fetcher(url, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(command),
      });
      if (!response.ok) throw new Error(`Upstash Redis returned HTTP ${response.status}`);
      const body = (await response.json()) as { result?: unknown; error?: string };
      if (body.error) throw new Error(body.error);
      return body.result;
    },
  };
}

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds?: number;
}

export interface RpcRateLimiter {
  limit(ip: string, calls?: number): Promise<RateLimitDecision>;
}

export function createRpcRateLimiter(
  redis: RedisEvalClient,
  options: { limit?: number; windowMs?: number } = {}
): RpcRateLimiter {
  const limit = options.limit ?? 60;
  const windowMs = options.windowMs ?? 10_000;

  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError("Rate limit must be a positive integer");
  }
  if (!Number.isInteger(windowMs) || windowMs < 1) {
    throw new RangeError("Rate-limit window must be a positive integer");
  }

  return {
    async limit(ip, calls = 1) {
      if (!Number.isSafeInteger(calls) || calls < 1) {
        throw new RangeError("RPC call count must be a positive safe integer");
      }
      const ipHash = createHash("sha256").update(ip).digest("hex");
      const key = `airbag:rpc:${ipHash}`;
      const result = await redis.eval(INCREMENT_AND_TTL, [key], [windowMs, calls]);

      if (!Array.isArray(result) || result.length !== 2) {
        throw new Error("Unexpected Redis rate-limit response");
      }

      const count = Number(result[0]);
      const ttlMs = Number(result[1]);
      if (!Number.isInteger(count) || !Number.isFinite(ttlMs)) {
        throw new Error("Invalid Redis rate-limit response");
      }

      return count <= limit
        ? { allowed: true }
        : { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)) };
    },
  };
}
