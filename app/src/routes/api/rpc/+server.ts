import { dev } from "$app/environment";
import { env } from "node:process";
import type { RequestHandler } from "./$types";

import { createRpcRateLimiter, type RpcRateLimiter } from "$lib/server/rpc-rate-limit.js";
import { createUpstashRedisClient } from "$lib/server/rpc-rate-limit.js";
import { handleRpcProxy } from "$lib/server/rpc-proxy.js";

let rateLimiter: RpcRateLimiter | null | undefined;
let warnedMissingRedis = false;

function getRateLimiter(): RpcRateLimiter | null {
  if (rateLimiter !== undefined) return rateLimiter;

  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    rateLimiter = null;
    return rateLimiter;
  }

  rateLimiter = createRpcRateLimiter(createUpstashRedisClient(url, token));
  return rateLimiter;
}

export const POST: RequestHandler = async ({ request, getClientAddress }) => {
  return handleRpcProxy({
    request,
    rpcUrl: env.SOLANA_RPC_URL ?? (dev ? "http://127.0.0.1:8899" : undefined),
    clientIp: getClientAddress(),
    rateLimiter: getRateLimiter(),
    development: dev,
    warn: (message) => {
      if (!warnedMissingRedis) {
        warnedMissingRedis = true;
        console.warn(message);
      }
    },
  });
};
