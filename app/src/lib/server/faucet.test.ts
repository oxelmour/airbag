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
