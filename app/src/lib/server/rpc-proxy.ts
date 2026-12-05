import { AIRBAG_PROGRAM_ADDRESS } from "@airbag/sdk";

import type { RpcRateLimiter } from "./rpc-rate-limit.js";

const ALLOWED_METHODS = new Set([
  "getAccountInfo",
  "getMultipleAccounts",
  "getProgramAccounts",
  "getBalance",
  "getTokenAccountBalance",
  "getTokenAccountsByOwner",
  "getLatestBlockhash",
  "getSignatureStatuses",
  "getBlockHeight",
  "simulateTransaction",
  "sendTransaction",
  "getSlot",
]);

type RpcCall = {
  jsonrpc: "2.0";
  method: string;
  params?: unknown;
  id?: string | number | null;
};

export class RpcProxyError extends Error {
  constructor(
    message: string,
    readonly status: number = 400
  ) {
    super(message);
    this.name = "RpcProxyError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateRpcRequest(payload: unknown): asserts payload is RpcCall | RpcCall[] {
  const calls = Array.isArray(payload) ? payload : [payload];

  if (calls.length === 0) {
    throw new RpcProxyError("JSON-RPC batch cannot be empty");
  }
  if (calls.length > 10) {
    throw new RpcProxyError("JSON-RPC batches may contain at most 10 calls", 413);
  }

  for (const call of calls) {
    if (
      !isRecord(call) ||
      call.jsonrpc !== "2.0" ||
      typeof call.method !== "string" ||
      (call.params !== undefined && !Array.isArray(call.params) && !isRecord(call.params))
    ) {
      throw new RpcProxyError("Invalid JSON-RPC request");
    }
    if (!ALLOWED_METHODS.has(call.method)) {
      throw new RpcProxyError("JSON-RPC method is not allowed");
    }
    if (
      call.method === "getProgramAccounts" &&
      (!Array.isArray(call.params) || call.params[0] !== AIRBAG_PROGRAM_ADDRESS)
    ) {
      throw new RpcProxyError("getProgramAccounts is limited to the Airbag program");
    }
  }
}

function jsonResponse(body: unknown, status: number, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  headers.set("content-type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { status, headers });
}

export async function handleRpcProxy(options: {
  request: Request;
  rpcUrl: string | undefined;
  clientIp: string;
  rateLimiter: RpcRateLimiter | null;
  development: boolean;
  fetcher?: typeof fetch;
  warn?: (message: string) => void;
}): Promise<Response> {
  const { request, rpcUrl, clientIp, rateLimiter, development, warn } = options;

  if (!rpcUrl) {
    return jsonResponse({ error: { code: -32000, message: "RPC proxy is not configured" } }, 503);
  }

  if (!rateLimiter && !development) {
    return jsonResponse(
      { error: { code: -32000, message: "RPC rate limiting is not configured" } },
      503
    );
  }
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: { code: -32700, message: "Invalid JSON" } }, 400);
  }

  try {
    validateRpcRequest(payload);
  } catch (error) {
    if (error instanceof RpcProxyError) {
      return jsonResponse({ error: { code: -32600, message: error.message } }, error.status);
    }
    throw error;
  }

  if (rateLimiter) {
    try {
      const decision = await rateLimiter.limit(
        clientIp,
        Array.isArray(payload) ? payload.length : 1
      );
      if (!decision.allowed) {
        const retryAfter = decision.retryAfterSeconds ?? 1;
        return jsonResponse({ error: { code: -32005, message: "Rate limit exceeded" } }, 429, {
          "retry-after": String(retryAfter),
        });
      }
    } catch {
      return jsonResponse(
        { error: { code: -32000, message: "RPC rate limiting is unavailable" } },
        503
      );
    }
  } else if (development) {
    warn?.("Upstash Redis is not configured; RPC rate limiting is disabled in development.");
  }

  try {
    const upstream = await (options.fetcher ?? fetch)(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: request.signal,
    });
    const headers = new Headers();
    headers.set("content-type", upstream.headers.get("content-type") ?? "application/json");
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return jsonResponse({ error: { code: -32000, message: "RPC upstream is unavailable" } }, 502);
  }
}
