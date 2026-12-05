import { dev } from "$app/environment";
import { env } from "$env/dynamic/private";
import { env as publicEnv } from "$env/dynamic/public";
import { createUpstashRedisClient } from "$lib/server/rpc-rate-limit";
import { createFaucetRateLimiter } from "$lib/server/faucet-rate-limit";
import { handleFaucet, verifyTurnstile } from "$lib/server/faucet";
import { sendFaucetClaim } from "$lib/server/faucet-transfer";
import type { RequestHandler } from "./$types";

let rateLimiter: ReturnType<typeof createFaucetRateLimiter> | null | undefined;
let warnedMissingRedis = false;

function getRateLimiter() {
  if (rateLimiter !== undefined) return rateLimiter;
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  rateLimiter = url && token ? createFaucetRateLimiter(createUpstashRedisClient(url, token)) : null;
  return rateLimiter;
}

export const POST: RequestHandler = async ({ request, getClientAddress }) => {
  const rpcUrl = env.SOLANA_RPC_URL ?? (dev ? "http://127.0.0.1:8899" : undefined);
  const faucetSecretKey = env.FAUCET_SECRET_KEY;
  if (!rpcUrl || !faucetSecretKey) {
    return Response.json({ error: "Faucet is not configured." }, { status: 503 });
  }
  return handleFaucet({
    request,
    clientIp: getClientAddress(),
    development: dev,
    // Feature flag (owner, 5 Dec): Turnstile is off for the devnet demo unless set to "true".
    turnstileEnabled: publicEnv.PUBLIC_TURNSTILE_ENABLED === "true",
    turnstileSecret: dev ? undefined : env.TURNSTILE_SECRET_KEY,
    rateLimiter: getRateLimiter(),
    verifyTurnstile,
    warn: (message) => {
      if (!warnedMissingRedis) {
        warnedMissingRedis = true;
        console.warn(message);
      }
    },
    logUncertain: (signature) => console.error(signature),
    transfer: (wallet) => sendFaucetClaim(wallet, { rpcUrl, secretKey: faucetSecretKey }),
  });
};
