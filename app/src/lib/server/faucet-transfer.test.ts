import { describe, expect, it, vi } from "vitest";
import {
  createSolanaRpc,
  generateKeyPairSigner,
  getAddressEncoder,
  getSolanaErrorFromJsonRpcError,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  type Signature,
} from "@solana/kit";
import { localnetDeployment, TOKEN_PROGRAM_ADDRESS } from "@airbag/sdk";

import { FaucetTransferError, sendFaucetClaim } from "./faucet-transfer.js";

const response = <T>(value: T) => ({ send: async () => value });
const signature = "1111111111111111111111111111111111111111111111111111111111111111" as Signature;

async function signerSecret() {
  const signer = await generateKeyPairSigner(true);
  const privateBytes = new Uint8Array(
    await crypto.subtle.exportKey("pkcs8", signer.keyPair.privateKey)
  ).slice(-32);
  return {
    address: signer.address,
    secretKey: JSON.stringify([...privateBytes, ...getAddressEncoder().encode(signer.address)]),
  };
}

function createRpc(status: unknown = null) {
  const rpc = {
    getAccountInfo: vi.fn(() =>
      response({
        value: { owner: TOKEN_PROGRAM_ADDRESS, data: ["", "base64"] },
      })
    ),
    getBalance: vi
      .fn()
      .mockImplementationOnce(() => response({ value: 2_000_000_000n }))
      .mockImplementationOnce(() => response({ value: 0n })),
    getLatestBlockhash: vi.fn(() =>
      response({
        value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1n },
      })
    ),
    simulateTransaction: vi.fn(() =>
      response({
        value: {
          accounts: null,
          err: null,
          fee: null,
          loadedAccountsDataSize: null,
          loadedAddresses: null,
          logs: null,
          postBalances: null,
          postTokenBalances: null,
          preBalances: null,
          preTokenBalances: null,
          replacementBlockhash: null,
          returnData: null,
          unitsConsumed: null,
        },
      })
    ),
    sendTransaction: vi.fn(() => response(signature)),
    getSignatureStatuses: vi.fn(() => response({ value: [status] })),
  };
  return rpc;
}

async function senderFor(rpc: ReturnType<typeof createRpc>) {
  const signer = await signerSecret();
  const recipient = await generateKeyPairSigner(false);
  const sender = (wallet: string, options: { rpcUrl: string; secretKey: string }) =>
    sendFaucetClaim(wallet, options, {
      deployment: { ...localnetDeployment, faucet: signer.address },
      createRpc: () => rpc as unknown as ReturnType<typeof createSolanaRpc>,
      wait: async () => {},
    });
  return { sender, secretKey: signer.secretKey, wallet: recipient.address };
}

describe("sendFaucetClaim", () => {
  it("classifies an RPC failure before send as safe to retry", async () => {
    const rpc = createRpc();
    rpc.getLatestBlockhash.mockImplementation(() => ({
      send: async () => {
        throw new Error("RPC unavailable");
      },
    }));
    const { sender, secretKey, wallet } = await senderFor(rpc);

    await expect(sender(wallet, { rpcUrl: "local", secretKey })).rejects.toMatchObject({
      outcome: "not-submitted",
    });
    expect(rpc.sendTransaction).not.toHaveBeenCalled();
  });

  it("recognizes Kit's JSON-RPC preflight error as safe to retry", async () => {
    const rpc = createRpc();
    const error = getSolanaErrorFromJsonRpcError({
      code: SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
      message: "Transaction simulation failed",
      data: {},
    });
    rpc.sendTransaction.mockImplementation(() => ({
      send: async () => {
        throw error;
      },
    }));
    const { sender, secretKey, wallet } = await senderFor(rpc);

    await expect(sender(wallet, { rpcUrl: "local", secretKey })).rejects.toMatchObject({
      outcome: "preflight-rejected",
    });
  });

  it("does not treat a processed error as confirmed failure", async () => {
    const rpc = createRpc({
      err: { InstructionError: [0, "Custom"] },
      confirmationStatus: "processed",
    });
    const { sender, secretKey, wallet } = await senderFor(rpc);

    await expect(sender(wallet, { rpcUrl: "local", secretKey })).rejects.toMatchObject({
      outcome: "uncertain",
    });
    expect(rpc.getSignatureStatuses).toHaveBeenCalledTimes(120);
  });

  it.each(["confirmed", "finalized"] as const)(
    "classifies a %s transaction error as a confirmed failure",
    async (confirmationStatus) => {
      const rpc = createRpc({
        err: { InstructionError: [0, "Custom"] },
        confirmationStatus,
      });
      const { sender, secretKey, wallet } = await senderFor(rpc);

      await expect(sender(wallet, { rpcUrl: "local", secretKey })).rejects.toMatchObject({
        outcome: "confirmed-failure",
      });
      expect(rpc.getSignatureStatuses).toHaveBeenCalledOnce();
    }
  );

  it("keeps the hourly reservation after a confirmed on-chain failure", async () => {
    const rpc = createRpc({
      err: { InstructionError: [0, "Custom"] },
      confirmationStatus: "confirmed",
    });
    const { sender, secretKey, wallet } = await senderFor(rpc);
    const { handleFaucet } = await import("./faucet.js");
    const reservations = new Set<string>();
    const rateLimiter = {
      async limit(_ip: string, wallet: string) {
        if (reservations.has(wallet)) return { allowed: false, retryAfterSeconds: 3600 };
        reservations.add(wallet);
        return { allowed: true, release: async () => void reservations.delete(wallet) };
      },
    };
    const handle = (ip: string) =>
      handleFaucet({
        request: new Request("http://localhost/api/faucet", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            wallet,
            turnstileToken: "ok",
          }),
        }),
        clientIp: ip,
        development: false,
        turnstileSecret: "secret",
        rateLimiter,
        verifyTurnstile: async () => true,
        transfer: (claimedWallet) => sender(claimedWallet, { rpcUrl: "local", secretKey }),
      });

    const failed = await handle("192.0.2.1");
    const retry = await handle("192.0.2.2");

    expect(failed.status).toBe(502);
    expect(retry.status).toBe(429);
  });

  it("classifies a submitted transaction with no observed status as uncertain", async () => {
    const rpc = createRpc(null);
    const { sender, secretKey, wallet } = await senderFor(rpc);

    await expect(sender(wallet, { rpcUrl: "local", secretKey })).rejects.toMatchObject({
      outcome: "uncertain",
    });
    expect(rpc.sendTransaction).toHaveBeenCalledOnce();
    expect(rpc.getSignatureStatuses).toHaveBeenCalledTimes(120);
  });

  it("returns success only for a confirmed transaction with no error", async () => {
    const rpc = createRpc({ err: null, confirmationStatus: "confirmed" });
    const { sender, secretKey, wallet } = await senderFor(rpc);

    await expect(sender(wallet, { rpcUrl: "local", secretKey })).resolves.toMatchObject({
      usdcAmount: 1_000,
      solAmount: 0.01,
    });
    expect(rpc.sendTransaction).toHaveBeenCalledOnce();
  });
});
