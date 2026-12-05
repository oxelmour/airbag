import { isAddress } from "@solana/kit";

import { FaucetTransferError } from "./faucet-transfer.js";
import type { FaucetRateLimiter } from "./faucet-rate-limit.js";

const DEV_TURNSTILE_SECRET = "1x0000000000000000000000000000000AA";

export type FaucetClaim = {
  signature: string;
  usdcAmount: number;
  solAmount: number;
  sponsoredFees: boolean;
};

function jsonResponse(body: unknown, status: number, headers?: HeadersInit): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("content-type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
}

export async function verifyTurnstile(
  token: string,
  secret: string,
  clientIp: string,
  fetcher: typeof fetch = fetch
): Promise<boolean> {
  const body = new URLSearchParams({ secret, response: token });
  if (clientIp !== "unknown") body.set("remoteip", clientIp);
  const response = await fetcher("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!response.ok) throw new Error("Turnstile verification is unavailable");
  const result: unknown = await response.json();
  return (
    typeof result === "object" && result !== null && "success" in result && result.success === true
  );
}

export async function handleFaucet(options: {
  request: Request;
  clientIp: string;
  development: boolean;
  /** Feature flag; when false the faucet skips Turnstile entirely. Defaults to on. */
  turnstileEnabled?: boolean;
  turnstileSecret: string | undefined;
  rateLimiter: FaucetRateLimiter | null;
  verifyTurnstile: (token: string, secret: string, clientIp: string) => Promise<boolean>;
  transfer: (wallet: string) => Promise<FaucetClaim>;
  logUncertain?: (signature: string) => void;
  warn?: (message: string) => void;
}): Promise<Response> {
  let payload: unknown;
  try {
    payload = await options.request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON" }, 400);
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return jsonResponse({ error: "Invalid request" }, 400);
  }
  const body = payload as Record<string, unknown>;
  if (typeof body.wallet !== "string" || !isAddress(body.wallet)) {
    return jsonResponse({ error: "Enter a valid Solana wallet address." }, 400);
  }
  if (options.turnstileEnabled !== false) {
    if (
      typeof body.turnstileToken !== "string" ||
      body.turnstileToken.length === 0 ||
      body.turnstileToken.length > 2_048
    ) {
      return jsonResponse({ error: "Turnstile verification is required." }, 400);
    }
    const secret =
      options.turnstileSecret ?? (options.development ? DEV_TURNSTILE_SECRET : undefined);
    if (!secret) return jsonResponse({ error: "Faucet verification is not configured." }, 503);

    let verified: boolean;
    try {
      verified = await options.verifyTurnstile(body.turnstileToken, secret, options.clientIp);
    } catch {
      return jsonResponse({ error: "Turnstile verification is unavailable." }, 503);
    }
    if (!verified) return jsonResponse({ error: "Turnstile verification failed." }, 403);
  }

  if (!options.rateLimiter && !options.development) {
    return jsonResponse({ error: "Faucet rate limiting is not configured." }, 503);
  }

  let releaseReservation: (() => Promise<void>) | undefined;
  if (options.rateLimiter) {
    try {
      const decision = await options.rateLimiter.limit(options.clientIp, body.wallet);
      if (!decision.allowed) {
        const retryAfter = decision.retryAfterSeconds ?? 1;
        return jsonResponse(
          { error: "Faucet rate limit exceeded.", retryAfterSeconds: retryAfter },
          429,
          {
            "retry-after": String(retryAfter),
          }
        );
      }
      releaseReservation = decision.release;
    } catch {
      return jsonResponse({ error: "Faucet rate limiting is unavailable." }, 503);
    }
  } else {
    options.warn?.(
      "Upstash Redis is not configured; faucet rate limiting is disabled in development."
    );
  }

  try {
    return jsonResponse(await options.transfer(body.wallet), 200);
  } catch (error) {
    const outcome = error instanceof FaucetTransferError ? error.outcome : "uncertain";
    if (outcome === "confirmed-failure") {
      return jsonResponse({ error: "Faucet claim failed; wait before retrying." }, 502);
    }
    if (outcome === "uncertain") {
      if (error instanceof FaucetTransferError && error.signature) {
        options.logUncertain?.(error.signature);
      }
      return jsonResponse({ error: "Claim outcome uncertain; wait before retrying." }, 502);
    }
    if (releaseReservation) {
      try {
        await releaseReservation();
      } catch {
        return jsonResponse(
          { error: "Faucet transfer failed; retry reservation could not be released." },
          503
        );
      }
    }
    return jsonResponse({ error: "Faucet transfer failed." }, 502);
  }
}
