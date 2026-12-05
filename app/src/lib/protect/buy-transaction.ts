import {
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createSolanaRpc,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  pipe,
  signature as solanaSignature,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type TransactionSigner,
} from "@solana/kit";
import {
  AIRBAG_PROGRAM_ADDRESS,
  COVER_DISCRIMINATOR,
  TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  findCoverPda,
  getBuyCoverInstruction,
  getCoverDecoder,
  getCreateAssociatedTokenIdempotentInstruction,
  localnetDeployment,
  type PositionSide,
} from "@airbag/sdk";
import { mapBuyCoverRejection } from "./buy-cover";
import { MARKETS, type Market, type MarketSnapshot } from "./market";
import { reconcilePendingPurchase, type PendingCoverPurchase } from "./pending-purchase";

export type BrowserRpc = ReturnType<typeof createSolanaRpc>;
export type SignedPurchase = Awaited<ReturnType<typeof signTransactionMessageWithSigners>>;
type PurchaseAccounts = NonNullable<MarketSnapshot["purchase"]>;
type PurchaseStorage = Parameters<typeof reconcilePendingPurchase>[0];

const SYSTEM_PROGRAM = address("11111111111111111111111111111111");

/** buy_cover is the second instruction, after the idempotent associated-token-account create. */
export const BUY_COVER_INSTRUCTION_INDEX = 1;

/** Throws when the on-chain accounts read for a market do not belong to it. */
export function assertPurchaseMatchesMarket(purchase: PurchaseAccounts, market: Market) {
  if (
    purchase.asset.assetId !== MARKETS[market].id ||
    purchase.vault.mint !== localnetDeployment.mint
  ) {
    throw new Error("The on-chain asset configuration does not match this market.");
  }
}

export function randomNonce() {
  const words = crypto.getRandomValues(new Uint32Array(2));
  return (BigInt(words[0]!) << 32n) | BigInt(words[1]!);
}

export type PrepareCoverPurchaseInput = {
  rpc: BrowserRpc;
  signer: TransactionSigner;
  purchase: PurchaseAccounts;
  market: Market;
  side: PositionSide;
  /** Price units (USD x 1e8). */
  limit: bigint;
  windowSecs: number;
  /** aUSDC base units. */
  payout: bigint;
  /** Quoted premium in aUSDC base units; the transaction allows 1% slippage. */
  premium: bigint;
};

/**
 * Build, simulate and sign a buy_cover transaction without sending it. The returned record is
 * what the fail-closed pending-purchase flow persists before the transaction is submitted.
 */
export async function prepareCoverPurchase(input: PrepareCoverPurchaseInput) {
  const { rpc, signer, purchase, market, side, limit, windowSecs, payout, premium } = input;
  const isDemo = market === "DEMO-SOL";
  assertPurchaseMatchesMarket(purchase, market);
  const nonce = randomNonce();
  const [cover] = await findCoverPda({ owner: signer.address, nonce });
  const mint = address(purchase.vault.mint);
  const [buyerTokenAccount] = await findAssociatedTokenPda({
    owner: signer.address,
    mint,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  const vault = localnetDeployment.vaults.find(
    (configured) => configured.vaultId === purchase.vault.vaultId
  );
  if (!vault || vault.vault !== purchase.vaultAddress) {
    throw new Error("The on-chain vault configuration is unavailable.");
  }

  const instructions = [
    getCreateAssociatedTokenIdempotentInstruction({
      payer: signer,
      ata: buyerTokenAccount,
      owner: signer.address,
      mint,
    }),
    getBuyCoverInstruction({
      buyer: signer,
      config: address(purchase.configAddress),
      asset: address(purchase.assetAddress),
      vault: address(purchase.vaultAddress),
      cover,
      buyerTokenAccount,
      vaultTokenAccount: address(purchase.vault.tokenAccount),
      pythAccount: isDemo ? SYSTEM_PROGRAM : address(purchase.asset.pythAccount),
      chainlinkAccount: isDemo ? SYSTEM_PROGRAM : address(purchase.asset.chainlinkAccount),
      priceTape: address(purchase.asset.tape),
      systemProgram: SYSTEM_PROGRAM,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      eventAuthority: address(localnetDeployment.eventAuthority),
      airbagProgram: address(AIRBAG_PROGRAM_ADDRESS),
      nonce,
      side: side === "long" ? 0 : 1,
      limit,
      windowSecs: BigInt(windowSecs),
      payout,
      maxPremium: (premium * 101n + 99n) / 100n,
    }),
  ];
  const { value: lifetime } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (transaction) => setTransactionMessageFeePayerSigner(signer, transaction),
    (transaction) => setTransactionMessageLifetimeUsingBlockhash(lifetime, transaction),
    (transaction) => appendTransactionMessageInstructions(instructions, transaction)
  );

  const simulation = await rpc
    .simulateTransaction(getBase64EncodedWireTransaction(compileTransaction(message)), {
      encoding: "base64",
      commitment: "confirmed",
      sigVerify: false,
      replaceRecentBlockhash: true,
    })
    .send();
  if (simulation.value.err) {
    throw new Error(
      mapBuyCoverRejection(simulation.value.err, BUY_COVER_INSTRUCTION_INDEX) ??
        "The program rejected this cover. Check the price, limit, payout, and window."
    );
  }

  const signed = await signTransactionMessageWithSigners(message);
  const pending: PendingCoverPurchase = {
    version: 1,
    owner: signer.address,
    cover,
    vault: purchase.vaultAddress,
    nonce: nonce.toString(),
    signature: getSignatureFromTransaction(signed),
    asset: market,
    side,
    limit: limit.toString(),
    windowSecs: String(windowSecs),
    payout: payout.toString(),
    premium: premium.toString(),
    lastValidBlockHeight: lifetime.lastValidBlockHeight.toString(),
  };
  return { pending, signed };
}

/** Read the cover a pending purchase should have created and check it matches the record. */
export async function readPurchasedCover(rpc: BrowserRpc, purchase: PendingCoverPurchase) {
  const [expectedCover] = await findCoverPda({
    owner: address(purchase.owner),
    nonce: BigInt(purchase.nonce),
  });
  if (expectedCover !== purchase.cover) {
    throw new Error("Pending cover address does not match the saved nonce.");
  }
  const account = (
    await rpc
      .getAccountInfo(address(purchase.cover), { encoding: "base64", commitment: "confirmed" })
      .send()
  ).value;
  if (!account) return undefined;
  if (account.owner !== localnetDeployment.program || account.executable) {
    throw new Error("Pending cover account has an unexpected owner.");
  }
  const coverState = getCoverDecoder().decode(
    Uint8Array.from(atob(account.data[0]), (character) => character.charCodeAt(0))
  );
  if (
    coverState.discriminator !== COVER_DISCRIMINATOR ||
    coverState.owner !== purchase.owner ||
    coverState.assetId !== MARKETS[purchase.asset].id ||
    coverState.vault !== purchase.vault ||
    coverState.side !== (purchase.side === "long" ? 0 : 1) ||
    coverState.limit !== BigInt(purchase.limit) ||
    coverState.payout !== BigInt(purchase.payout)
  ) {
    throw new Error("Pending cover account does not match the saved purchase.");
  }
  return coverState;
}

export async function reconcilePurchase(
  rpc: BrowserRpc,
  storage: PurchaseStorage,
  purchase: PendingCoverPurchase
) {
  return reconcilePendingPurchase(storage, purchase, {
    readCover: (pending) => readPurchasedCover(rpc, pending),
    readStatus: async (signature) => {
      const status = (await rpc.getSignatureStatuses([solanaSignature(signature)]).send()).value[0];
      return status
        ? {
            err: status.err,
            confirmationStatus: status.confirmationStatus,
          }
        : null;
    },
    getBlockHeight: () => rpc.getBlockHeight({ commitment: "confirmed" }).send(),
  });
}

/**
 * Send a signed purchase and poll until `resolve` reports the purchase settled (cover created,
 * failed or expired). Throws a "pending" error after 60 s so the caller keeps the saved record.
 */
export async function sendPurchase(
  rpc: BrowserRpc,
  signed: SignedPurchase,
  pending: PendingCoverPurchase,
  resolve: (pending: PendingCoverPurchase) => Promise<boolean>
) {
  await rpc
    .sendTransaction(getBase64EncodedWireTransaction(signed), {
      encoding: "base64",
      preflightCommitment: "confirmed",
    })
    .send();
  for (let attempt = 0; attempt < 120; attempt++) {
    const status = (await rpc.getSignatureStatuses([solanaSignature(pending.signature)]).send())
      .value[0];
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
      if (await resolve(pending)) return;
    }
    await new Promise((resolveTimer) => setTimeout(resolveTimer, 500));
  }
  throw new Error(`Purchase pending, checking… Signature ${pending.signature}`);
}
