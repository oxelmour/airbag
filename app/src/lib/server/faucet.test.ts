import { describe, expect, it, vi } from "vitest";
import { address, generateKeyPairSigner } from "@solana/kit";
import {
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  localnetDeployment,
  TOKEN_PROGRAM_ADDRESS,
} from "@airbag/sdk";

import { createFaucetRateLimiter } from "./faucet-rate-limit.js";
import { handleFaucet } from "./faucet.js";
import {
  buildFaucetInstructions,
  FAUCET_SOL_THRESHOLD,
  FaucetTransferError,
  faucetSolPolicy,
  WALLET_SOL_THRESHOLD,
} from "./faucet-transfer.js";
import { verifyTurnstile } from "./faucet.js";
const WALLET = "11111111111111111111111111111111";
const SECRET = "test-secret";

function request(wallet: unknown = WALLET, turnstileToken: unknown = "valid-token") {
  return new Request("http://localhost/api/faucet", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet, turnstileToken }),
  });
}

function options(overrides: Partial<Parameters<typeof handleFaucet>[0]> = {}) {
  return {
    request: request(),
    clientIp: "192.0.2.1",
    development: false,
    turnstileSecret: SECRET,
    rateLimiter: { limit: async () => ({ allowed: true }) },
    verifyTurnstile: async () => true,
    transfer: async () => ({
      signature: "signature",
      usdcAmount: 1_000,
      solAmount: 0.01,
      sponsoredFees: false,
    }),
    ...overrides,
  } satisfies Parameters<typeof handleFaucet>[0];
}

function makeFaucetRedis() {
  const reservations = new Map<string, string>();
  return {
    eval: async (script: string, keys: string[], args: (string | number)[]) => {
      if (script.includes('redis.call("SET"')) {
        if (keys.some((key) => reservations.has(key))) return [0, 3_600_000];
        for (const key of keys) reservations.set(key, String(args[0]));
        return [1, 0];
      }
      for (const key of keys) {
        if (reservations.get(key) === String(args[0])) reservations.delete(key);
      }
      return 1;
    },
  };
}

describe("POST /api/faucet", () => {
  it("rejects an invalid wallet before external services are called", async () => {
    const verifyTurnstile = vi.fn(async () => true);
    const limit = vi.fn(async () => ({ allowed: true }));
    const transfer = vi.fn();

    const response = await handleFaucet(
      options({
        request: request("not-a-wallet"),
        verifyTurnstile,
        rateLimiter: { limit },
        transfer,
      })
    );

    expect(response.status).toBe(400);
    expect(verifyTurnstile).not.toHaveBeenCalled();
    expect(limit).not.toHaveBeenCalled();
    expect(transfer).not.toHaveBeenCalled();
  });

  it("rejects a failed Turnstile verification", async () => {
    const transfer = vi.fn();
    const response = await handleFaucet(options({ verifyTurnstile: async () => false, transfer }));

    expect(response.status).toBe(403);
    expect(transfer).not.toHaveBeenCalled();
  });

  it("does not reserve a wallet for rejected Turnstile, so a later valid claim can pass", async () => {
    const rateLimiter = createFaucetRateLimiter(makeFaucetRedis());
    const transfer = vi.fn(async () => ({
      signature: "signature",
      usdcAmount: 1_000,
      solAmount: 0.01,
      sponsoredFees: false,
    }));
    const verifyTurnstile = async (token: string) => token === "valid-token";

    const rejected = await handleFaucet(
      options({ request: request(WALLET, "invalid-token"), rateLimiter, verifyTurnstile, transfer })
    );
    const accepted = await handleFaucet(
      options({
        request: request(WALLET, "valid-token"),
        clientIp: "192.0.2.2",
        rateLimiter,
        verifyTurnstile,
        transfer,
      })
    );

    expect(rejected.status).toBe(403);
    expect(accepted.status).toBe(200);
    expect(transfer).toHaveBeenCalledOnce();
  });

  it("allows only one parallel verified claim for a wallet", async () => {
    const rateLimiter = createFaucetRateLimiter(makeFaucetRedis());
    const transfer = vi.fn(async () => ({
      signature: "signature",
      usdcAmount: 1_000,
      solAmount: 0.01,
      sponsoredFees: false,
    }));

    const responses = await Promise.all([
      handleFaucet(options({ rateLimiter, transfer })),
      handleFaucet(options({ clientIp: "192.0.2.2", rateLimiter, transfer })),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([200, 429]);
    expect(transfer).toHaveBeenCalledOnce();
  });

  it("releases the reservation when failure is known to be pre-submit", async () => {
    const rateLimiter = createFaucetRateLimiter(makeFaucetRedis());
    const transfer = vi
      .fn()
      .mockRejectedValueOnce(new FaucetTransferError("not-submitted"))
      .mockResolvedValue({
        signature: "signature",
        usdcAmount: 1_000,
        solAmount: 0.01,
        sponsoredFees: false,
      });

    const failed = await handleFaucet(options({ rateLimiter, transfer }));
    const retried = await handleFaucet(options({ rateLimiter, transfer }));

    expect(failed.status).toBe(502);
    expect(retried.status).toBe(200);
    expect(transfer).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["confirmation timeout", "uncertain"],
    ["status RPC error after submit", "uncertain"],
  ] as const)("keeps the reservation after a submitted transfer %s", async (_label, kind) => {
    const rateLimiter = createFaucetRateLimiter(makeFaucetRedis());
    const transfer = vi.fn(async () => {
      throw new FaucetTransferError(kind, "signature-123");
    });
    const logUncertain = vi.fn();

    const failed = await handleFaucet(options({ rateLimiter, transfer, logUncertain }));
    const retry = await handleFaucet(options({ rateLimiter, transfer, logUncertain }));

    expect(failed.status).toBe(502);
    expect(await failed.json()).toMatchObject({
      error: "Claim outcome uncertain; wait before retrying.",
    });
    expect(retry.status).toBe(429);
    expect(transfer).toHaveBeenCalledOnce();
    expect(logUncertain).toHaveBeenCalledOnce();
    expect(logUncertain).toHaveBeenCalledWith("signature-123");
  });

  it.each([
    ["preflight rejection", "preflight-rejected"],
    ["pre-submit failure", "not-submitted"],
  ] as const)("releases the reservation after a definite %s", async (_label, kind) => {
    const rateLimiter = createFaucetRateLimiter(makeFaucetRedis());
    const transfer = vi
      .fn()
      .mockRejectedValueOnce(new FaucetTransferError(kind))
      .mockResolvedValue({
        signature: "signature-456",
        usdcAmount: 1_000,
        solAmount: 0.01,
        sponsoredFees: false,
      });

    const failed = await handleFaucet(options({ rateLimiter, transfer }));
    const retry = await handleFaucet(options({ rateLimiter, transfer }));

    expect(failed.status).toBe(502);
    expect(retry.status).toBe(200);
    expect(transfer).toHaveBeenCalledTimes(2);
  });

  it("verifies the token server-side with Cloudflare's siteverify endpoint", async () => {
    const fetcher = vi.fn<typeof fetch>(
      async () => new Response('{"success":true}', { status: 200 })
    );

    await expect(
      verifyTurnstile("XXXX.DUMMY.TOKEN.XXXX", SECRET, "192.0.2.1", fetcher)
    ).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledWith(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      expect.objectContaining({
        method: "POST",
        body: new URLSearchParams({
          secret: SECRET,
          response: "XXXX.DUMMY.TOKEN.XXXX",
          remoteip: "192.0.2.1",
        }),
      })
    );
  });

  it("fails closed in production when Turnstile or Upstash is missing", async () => {
    const noTurnstile = await handleFaucet(options({ turnstileSecret: undefined }));
    const noUpstash = await handleFaucet(options({ rateLimiter: null }));

    expect(noTurnstile.status).toBe(503);
    expect(noUpstash.status).toBe(503);
  });

  it("reports the remaining wait when either the IP or wallet rate limit is hit", async () => {
    const makeRedis = (limitedKey: "ip" | "wallet") => ({
      eval: async (_script: string, keys: string[]) =>
        keys.some((key) => key.includes(limitedKey)) ? [0, 3_600_000] : [1, 0],
    });

    for (const limitedKey of ["ip", "wallet"] as const) {
      const rateLimiter = createFaucetRateLimiter(makeRedis(limitedKey));
      const response = await handleFaucet(options({ rateLimiter }));

      expect(response.status).toBe(429);
      expect(response.headers.get("retry-after")).toBe("3600");
    }
  });

  it("allows development without Upstash and warns that rate limiting is bypassed", async () => {
    const warn = vi.fn();
    const response = await handleFaucet(options({ development: true, rateLimiter: null, warn }));

    expect(response.status).toBe(200);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("returns sponsored-fees state when SOL drips are unavailable", async () => {
    expect(faucetSolPolicy(FAUCET_SOL_THRESHOLD - 1n, 0n)).toEqual({
      sponsoredFees: true,
      sendSol: false,
    });
    const response = await handleFaucet(
      options({
        transfer: async () => ({
          signature: "signature",
          usdcAmount: 1_000,
          solAmount: 0,
          sponsoredFees: true,
        }),
      })
    );

    expect(await response.json()).toMatchObject({ solAmount: 0, sponsoredFees: true });
  });

  it("creates the wallet ATA idempotently before transferring aUSDC", async () => {
    const faucet = await generateKeyPairSigner();
    const wallet = address("11111111111111111111111111111111");
    const mint = address(localnetDeployment.mint);
    const [sourceTokenAccount] = await findAssociatedTokenPda({
      owner: faucet.address,
      mint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    });
    const [destinationTokenAccount] = await findAssociatedTokenPda({
      owner: wallet,
      mint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    });

    const instructions = buildFaucetInstructions({
      faucet,
      wallet,
      mint,
      sourceTokenAccount,
      destinationTokenAccount,
      sendSol: false,
    });

    expect(instructions).toHaveLength(2);
    expect(instructions[0].programAddress).toBe(ASSOCIATED_TOKEN_PROGRAM_ADDRESS);
    expect(instructions[0].data).toEqual(new Uint8Array([1]));
    expect(instructions[1].programAddress).toBe(TOKEN_PROGRAM_ADDRESS);
    expect(faucetSolPolicy(FAUCET_SOL_THRESHOLD, WALLET_SOL_THRESHOLD - 1n)).toEqual({
      sponsoredFees: false,
      sendSol: true,
    });
  });
});
