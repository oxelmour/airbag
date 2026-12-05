import {
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  pipe,
  signature as solanaSignature,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Instruction,
  type TransactionSigner,
} from "@solana/kit";
import {
  AIRBAG_PROGRAM_ADDRESS,
  COVER_DISCRIMINATOR,
  TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  findCoverPda,
  getCoverDecoder,
  getSimulateWickInstruction,
  getTriggerInstruction,
  localnetDeployment,
} from "@airbag/sdk";
import { mapBuyCoverRejection } from "../protect/buy-cover";
import type { BrowserRpc } from "../protect/buy-transaction";
import type { DemoRecord } from "./demo-record";
import type { CoverSnapshot } from "./steps";
import { parseDemoTape, type TapePoint } from "./tape";

const DEMO_ASSET_ID = 3;
const DEMO_VAULT_ID = 1;

/** Map a transaction error from simulate_wick or trigger (a single-instruction transaction). */
export function describeProgramError(error: unknown): string | undefined {
  return mapBuyCoverRejection(error, 0);
}

export function demoAccounts() {
  const asset = localnetDeployment.assets.find((a) => a.assetId === DEMO_ASSET_ID);
  const vault = localnetDeployment.vaults.find((v) => v.vaultId === DEMO_VAULT_ID);
  if (!asset || !vault) throw new Error("The DEMO-SOL deployment is unavailable.");
  return {
    asset: address(asset.asset),
    tape: address(asset.tape),
    vault,
    mint: address(localnetDeployment.mint),
  };
}

export async function ownerTokenAccount(owner: string) {
  const [ata] = await findAssociatedTokenPda({
    owner: address(owner),
    mint: address(localnetDeployment.mint),
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  return ata;
}

/** Permissionless simulate_wick: pushes the DEMO tape just past the cover's limit. */
export function buildWickInstruction(caller: TransactionSigner, record: DemoRecord) {
  const { asset, tape } = demoAccounts();
  return getSimulateWickInstruction({
    caller,
    cover: address(record.cover),
    asset,
    priceTape: tape,
    eventAuthority: address(localnetDeployment.eventAuthority),
    airbagProgram: address(AIRBAG_PROGRAM_ADDRESS),
    nonce: BigInt(record.nonce),
  });
}

/** Permissionless trigger with the saved purchase nonce; pays the cover owner. */
export async function buildClaimInstruction(caller: TransactionSigner, record: DemoRecord) {
  const { tape, vault } = demoAccounts();
  return getTriggerInstruction({
    caller,
    cover: address(record.cover),
    vault: address(vault.vault),
    owner: address(record.owner),
    ownerTokenAccount: await ownerTokenAccount(record.owner),
    vaultTokenAccount: address(vault.tokenAccount),
    priceTape: tape,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    eventAuthority: address(localnetDeployment.eventAuthority),
    airbagProgram: address(AIRBAG_PROGRAM_ADDRESS),
    nonce: BigInt(record.nonce),
  });
}

const CLOCK_SYSVAR = address("SysvarC1ock11111111111111111111111111111111");
const CLOCK_TIMESTAMP_OFFSET = 32;

/** unix_timestamp from the Clock sysvar layout (slot, epoch start, epoch, leader epoch, timestamp). */
export function parseClockTimestamp(data: Uint8Array): number {
  if (data.length < CLOCK_TIMESTAMP_OFFSET + 8) throw new Error("Invalid clock account.");
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return Number(view.getBigInt64(CLOCK_TIMESTAMP_OFFSET, true));
}

/** The program compares cover timestamps with this clock, which can drift from wall time. */
export async function readChainTime(rpc: BrowserRpc): Promise<number> {
  const account = (
    await rpc.getAccountInfo(CLOCK_SYSVAR, { encoding: "base64", commitment: "confirmed" }).send()
  ).value;
  if (!account) throw new Error("The chain clock is unavailable.");
  return parseClockTimestamp(decodeBase64(account.data[0]));
}

function decodeBase64(value: string) {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

/** Live cover state: a snapshot, or "gone" once trigger or expire closed the account. */
export async function readCoverSnapshot(
  rpc: BrowserRpc,
  record: DemoRecord
): Promise<CoverSnapshot | "gone"> {
  const [expected] = await findCoverPda({
    owner: address(record.owner),
    nonce: BigInt(record.nonce),
  });
  if (expected !== record.cover) throw new Error("The saved cover does not match its nonce.");
  const account = (
    await rpc
      .getAccountInfo(address(record.cover), { encoding: "base64", commitment: "confirmed" })
      .send()
  ).value;
  if (!account) return "gone";
  if (account.owner !== localnetDeployment.program || account.executable) {
    throw new Error("The cover account has an unexpected owner.");
  }
  const cover = getCoverDecoder().decode(decodeBase64(account.data[0]));
  if (
    cover.discriminator !== COVER_DISCRIMINATOR ||
    cover.owner !== record.owner ||
    cover.assetId !== DEMO_ASSET_ID
  ) {
    throw new Error("The cover account does not match the saved demo cover.");
  }
  return {
    state: cover.state,
    startTs: Number(cover.startTs),
    expiryTs: Number(cover.expiryTs),
    wickSimulated: cover.demoWickSimulated,
  };
}

/** aUSDC base units in the owner's associated token account; 0 when it does not exist yet. */
export async function readUsdc(rpc: BrowserRpc, owner: string): Promise<bigint> {
  try {
    const { value } = await rpc
      .getTokenAccountBalance(await ownerTokenAccount(owner), { commitment: "confirmed" })
      .send();
    return BigInt(value.amount);
  } catch {
    return 0n;
  }
}

export async function readDemoHistory(rpc: BrowserRpc): Promise<TapePoint[]> {
  const account = (
    await rpc
      .getAccountInfo(demoAccounts().tape, { encoding: "base64", commitment: "confirmed" })
      .send()
  ).value;
  if (!account || account.owner !== localnetDeployment.program) {
    throw new Error("The DEMO-SOL tape is unavailable.");
  }
  return parseDemoTape(decodeBase64(account.data[0]));
}

/** Simulate, sign, send and wait for one transaction. Throws a readable message on failure. */
export async function sendInstructions(
  rpc: BrowserRpc,
  signer: TransactionSigner,
  instructions: Instruction[],
  fallbackMessage: string
): Promise<string> {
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
    throw new Error(describeProgramError(simulation.value.err) ?? fallbackMessage);
  }
  const signed = await signTransactionMessageWithSigners(message);
  const signature = getSignatureFromTransaction(signed);
  await rpc
    .sendTransaction(getBase64EncodedWireTransaction(signed), {
      encoding: "base64",
      preflightCommitment: "confirmed",
    })
    .send();
  for (let attempt = 0; attempt < 60; attempt++) {
    const status = (await rpc.getSignatureStatuses([solanaSignature(signature)]).send()).value[0];
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
      if (status.err) throw new Error(describeProgramError(status.err) ?? fallbackMessage);
      return signature;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`The transaction was not confirmed yet. Signature ${signature}`);
}
