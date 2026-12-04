import {
  address,
  createKeyPairSignerFromBytes,
  createSolanaRpc,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  isSolanaError,
  pipe,
  signTransactionMessageWithSigners,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  appendTransactionMessageInstructions,
  type Address,
  type Instruction,
  type KeyPairSigner,
  type Signature,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
} from "@solana/kit";
import {
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getTransferCheckedInstruction,
  getTransferSolInstruction,
  localnetDeployment,
  TOKEN_PROGRAM_ADDRESS,
} from "@airbag/sdk";

export const FAUCET_TOKEN_AMOUNT = 1_000_000_000n;
export const FAUCET_TOKEN_AMOUNT_UI = 1_000;
export const FAUCET_SOL_AMOUNT = 10_000_000n;
export const FAUCET_SOL_AMOUNT_UI = 0.01;
export const FAUCET_SOL_THRESHOLD = 1_000_000_000n;
export const WALLET_SOL_THRESHOLD = 5_000_000n;

export type FaucetTransferFailure =
  "not-submitted" | "preflight-rejected" | "confirmed-failure" | "uncertain";

export class FaucetTransferError extends Error {
  constructor(
    readonly outcome: FaucetTransferFailure,
    readonly signature?: string
  ) {
    super("Faucet transfer failed");
    this.name = "FaucetTransferError";
  }
}

export function isFaucetPreflightRejection(error: unknown): boolean {
  return isSolanaError(
    error,
    SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE
  );
}

export function isFaucetStatusConfirmed(
  status: { confirmationStatus?: string | null } | null | undefined
): boolean {
  return status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized";
}

type FaucetRpc = ReturnType<typeof createSolanaRpc>;
type FaucetRpcFactory = (rpcUrl: string) => FaucetRpc;

export function faucetSolPolicy(faucetBalance: bigint, walletBalance: bigint) {
  const sponsoredFees = faucetBalance < FAUCET_SOL_THRESHOLD;
  return {
    sponsoredFees,
    sendSol: !sponsoredFees && walletBalance < WALLET_SOL_THRESHOLD,
  };
}

export function buildFaucetInstructions(options: {
  faucet: KeyPairSigner;
  wallet: Address;
  mint: Address;
  sourceTokenAccount: Address;
  destinationTokenAccount: Address;
  sendSol: boolean;
}): Instruction[] {
  return [
    getCreateAssociatedTokenIdempotentInstruction({
      payer: options.faucet,
      ata: options.destinationTokenAccount,
      owner: options.wallet,
      mint: options.mint,
    }),
    getTransferCheckedInstruction({
      source: options.sourceTokenAccount,
      mint: options.mint,
      destination: options.destinationTokenAccount,
      authority: options.faucet,
      amount: FAUCET_TOKEN_AMOUNT,
      decimals: 6,
    }),
    ...(options.sendSol
      ? [
          getTransferSolInstruction({
            source: options.faucet,
            destination: options.wallet,
            amount: FAUCET_SOL_AMOUNT,
          }),
        ]
      : []),
  ];
}

async function loadFaucetSigner(secret: string): Promise<KeyPairSigner> {
  let bytes: unknown;
  try {
    bytes = JSON.parse(secret);
  } catch {
    throw new Error("Invalid faucet secret");
  }
  if (
    !Array.isArray(bytes) ||
    bytes.length !== 64 ||
    !bytes.every((value) => Number.isInteger(value) && value >= 0 && value <= 255)
  ) {
    throw new Error("Invalid faucet secret");
  }
  return createKeyPairSignerFromBytes(new Uint8Array(bytes));
}

export async function sendFaucetClaim(
  wallet: string,
  options: { rpcUrl: string; secretKey: string },
  dependencies: {
    deployment?: typeof localnetDeployment & { faucet?: string };
    createRpc?: FaucetRpcFactory;
    wait?: (milliseconds: number) => Promise<void>;
  } = {}
) {
  const deployment = dependencies.deployment ?? localnetDeployment;
  const createRpc = dependencies.createRpc ?? createSolanaRpc;
  const wait =
    dependencies.wait ??
    ((milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  let submitted = false;
  let signature: Signature | undefined;
  try {
    const faucet = await loadFaucetSigner(options.secretKey);
    if (!deployment.faucet || faucet.address !== deployment.faucet) {
      throw new Error("Faucet key does not match local deployment");
    }
    const mint = address(deployment.mint);
    const recipient = address(wallet);
    const rpc = createRpc(options.rpcUrl);
    const [sourceTokenAccount] = await findAssociatedTokenPda({
      owner: faucet.address,
      mint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    });
    const [destinationTokenAccount] = await findAssociatedTokenPda({
      owner: recipient,
      mint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    });

    const sourceAccount = (
      await rpc
        .getAccountInfo(sourceTokenAccount, { encoding: "base64", commitment: "confirmed" })
        .send()
    ).value;
    if (!sourceAccount || sourceAccount.owner !== TOKEN_PROGRAM_ADDRESS) {
      throw new Error("Faucet token account is not initialized");
    }
    const [faucetLamports, walletLamports, lifetime] = await Promise.all([
      rpc.getBalance(faucet.address, { commitment: "confirmed" }).send(),
      rpc.getBalance(recipient, { commitment: "confirmed" }).send(),
      rpc.getLatestBlockhash({ commitment: "confirmed" }).send(),
    ]);
    const solPolicy = faucetSolPolicy(faucetLamports.value, walletLamports.value);
    const instructions = buildFaucetInstructions({
      faucet,
      wallet: recipient,
      mint,
      sourceTokenAccount,
      destinationTokenAccount,
      sendSol: solPolicy.sendSol,
    });
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (value) => setTransactionMessageFeePayerSigner(faucet, value),
      (value) => setTransactionMessageLifetimeUsingBlockhash(lifetime.value, value),
      (value) => appendTransactionMessageInstructions(instructions, value)
    );
    const signedTransaction = await signTransactionMessageWithSigners(message);
    signature = getSignatureFromTransaction(signedTransaction);
    const wire = getBase64EncodedWireTransaction(signedTransaction);
    const simulation = await rpc
      .simulateTransaction(wire, { encoding: "base64", commitment: "confirmed", sigVerify: true })
      .send();
    if (simulation.value.err) throw new FaucetTransferError("preflight-rejected");
    submitted = true;
    let submittedSignature: Signature;
    try {
      submittedSignature = await rpc
        .sendTransaction(wire, { encoding: "base64", preflightCommitment: "confirmed" })
        .send();
    } catch (error) {
      const preflightRejected = isFaucetPreflightRejection(error);
      throw new FaucetTransferError(
        preflightRejected ? "preflight-rejected" : "uncertain",
        preflightRejected ? undefined : signature
      );
    }
    signature = submittedSignature;
    for (let attempt = 0; attempt < 120; attempt++) {
      const status = (await rpc.getSignatureStatuses([signature]).send()).value[0];
      if (status && isFaucetStatusConfirmed(status)) {
        if (status.err) throw new FaucetTransferError("confirmed-failure", signature);
        return {
          signature,
          usdcAmount: FAUCET_TOKEN_AMOUNT_UI,
          solAmount: solPolicy.sendSol ? FAUCET_SOL_AMOUNT_UI : 0,
          sponsoredFees: solPolicy.sponsoredFees,
        };
      }
      await wait(250);
    }
    throw new FaucetTransferError("uncertain", signature);
  } catch (error) {
    if (error instanceof FaucetTransferError) throw error;
    throw new FaucetTransferError(submitted ? "uncertain" : "not-submitted", signature);
  }
}
