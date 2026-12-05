import {
  AIRBAG_ERROR__NO_TOUCH,
  AIRBAG_ERROR__NOT_ACTIVE,
  AIRBAG_PROGRAM_ADDRESS,
  TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  findCoverPda,
  getTriggerInstruction,
  localnetDeployment,
} from "@airbag/sdk";
import { address, type TransactionSigner } from "@solana/kit";

const U64_MAX = (1n << 64n) - 1n;

export type ClaimNonceCheck =
  { kind: "ok"; nonce: bigint } | { kind: "missing" } | { kind: "mismatch" };

/**
 * The program takes the purchase nonce to validate the cover PDA, but a cover does not
 * store it. A saved nonce is trusted only if it derives exactly this cover's address.
 */
export async function checkClaimNonce(
  owner: string,
  cover: string,
  savedNonce: string | undefined
): Promise<ClaimNonceCheck> {
  if (savedNonce === undefined) return { kind: "missing" };
  if (!/^\d{1,20}$/.test(savedNonce)) return { kind: "mismatch" };
  const nonce = BigInt(savedNonce);
  if (nonce > U64_MAX) return { kind: "mismatch" };
  try {
    const [expected] = await findCoverPda({ owner: address(owner), nonce });
    return expected === cover ? { kind: "ok", nonce } : { kind: "mismatch" };
  } catch {
    return { kind: "mismatch" };
  }
}

/**
 * Tries each source of a nonce in order (this browser's purchase record first, then the
 * keeper's verified index) and accepts the first one that derives this cover.
 */
export async function resolveClaimNonce(
  owner: string,
  cover: string,
  candidates: (string | null | undefined)[]
): Promise<ClaimNonceCheck> {
  let result: ClaimNonceCheck = { kind: "missing" };
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null) continue;
    const check = await checkClaimNonce(owner, cover, candidate);
    if (check.kind === "ok") return check;
    result = check;
  }
  return result;
}

export async function buildTriggerInstruction(input: {
  caller: TransactionSigner;
  owner: string;
  cover: string;
  vault: string;
  assetId: number;
  nonce: bigint;
}) {
  const vault = localnetDeployment.vaults.find((entry) => entry.vault === input.vault);
  const asset = localnetDeployment.assets.find((entry) => entry.assetId === input.assetId);
  if (!vault || !asset) throw new Error("This cover uses a vault or market the app does not know.");
  const [ownerTokenAccount] = await findAssociatedTokenPda({
    owner: address(input.owner),
    mint: address(localnetDeployment.mint),
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  return getTriggerInstruction({
    caller: input.caller,
    cover: address(input.cover),
    vault: address(vault.vault),
    owner: address(input.owner),
    ownerTokenAccount,
    vaultTokenAccount: address(vault.tokenAccount),
    priceTape: address(asset.tape),
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    eventAuthority: address(localnetDeployment.eventAuthority),
    airbagProgram: AIRBAG_PROGRAM_ADDRESS,
    nonce: input.nonce,
  });
}

/**
 * Fail-closed record of a sent cover transaction. It is written before the transaction is
 * sent and removed only once the outcome is known, so a reload, a retry or a second tab
 * cannot send twice. `action` is absent for a claim (the `trigger` My Airbags sends) and
 * "wick" for the Simulate screen's `simulate_wick`; each action has its own record per cover.
 */
export type PendingAction = "claim" | "wick";

export type PendingClaim = {
  version: 1;
  owner: string;
  cover: string;
  nonce: string;
  signature: string;
  lastValidBlockHeight: string;
  action?: PendingAction;
};

type ClaimStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

type SignatureStatus = {
  err: unknown;
  confirmationStatus?: string | null;
} | null;

function claimKey(owner: string, cover: string, action: PendingAction = "claim") {
  return `airbag:pending-${action}:${owner}:${cover}`;
}

function isDigits(value: unknown): value is string {
  return typeof value === "string" && value.length <= 20 && /^\d+$/.test(value);
}

export function readPendingClaim(
  storage: ClaimStorage,
  owner: string,
  cover: string,
  action: PendingAction = "claim"
): PendingClaim | undefined {
  const serialized = storage.getItem(claimKey(owner, cover, action));
  if (serialized === null) return undefined;
  const label = action === "wick" ? "wick" : "claim";
  let value: unknown;
  try {
    value = JSON.parse(serialized);
  } catch {
    throw new Error(`A pending ${label} could not be read; clear browser storage to continue.`);
  }
  const claim = value as Record<string, unknown> | null;
  if (
    typeof claim !== "object" ||
    claim === null ||
    claim.version !== 1 ||
    claim.owner !== owner ||
    claim.cover !== cover ||
    (claim.action ?? "claim") !== action ||
    !isDigits(claim.nonce) ||
    typeof claim.signature !== "string" ||
    claim.signature.length > 100 ||
    !isDigits(claim.lastValidBlockHeight)
  ) {
    throw new Error(`A pending ${label} is invalid; clear browser storage to continue.`);
  }
  return claim as PendingClaim;
}

/** Returns false, without sending, when an earlier send of this action for the cover is unresolved. */
export async function submitClaimOnce(
  storage: ClaimStorage,
  owner: string,
  cover: string,
  prepare: () => Promise<PendingClaim>,
  submit: (claim: PendingClaim) => Promise<void>,
  action: PendingAction = "claim"
) {
  if (readPendingClaim(storage, owner, cover, action)) return false;
  const claim = await prepare();
  if (claim.owner !== owner || claim.cover !== cover || (claim.action ?? "claim") !== action) {
    throw new Error("Prepared claim does not match this cover.");
  }
  if (readPendingClaim(storage, owner, cover, action)) return false;
  storage.setItem(claimKey(owner, cover, action), JSON.stringify(claim));
  await submit(claim);
  return true;
}

/**
 * Compare-and-delete: removes the record only if it still holds the signature `claim` started
 * from. Use it when chain state (not a signature status) shows the action's effect.
 */
export function clearPendingClaim(storage: ClaimStorage, claim: PendingClaim) {
  const action = claim.action ?? "claim";
  const stored = readPendingClaim(storage, claim.owner, claim.cover, action);
  if (!stored || stored.signature !== claim.signature) return false;
  storage.removeItem(claimKey(claim.owner, claim.cover, action));
  return true;
}

export type ClaimOutcome =
  { kind: "paid" } | { kind: "failed"; error: unknown } | { kind: "expired" } | { kind: "pending" };

function isFinal(status: SignatureStatus): status is NonNullable<SignatureStatus> {
  return status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized";
}

/** Decides the outcome of a sent claim, and clears the record only when it is known. */
export async function reconcilePendingClaim(
  storage: ClaimStorage,
  claim: PendingClaim,
  readers: {
    readStatus: (signature: string) => Promise<SignatureStatus>;
    getBlockHeight: () => Promise<bigint>;
  }
): Promise<ClaimOutcome> {
  // Compare-and-delete: only the exact record this reconciliation started from may be
  // cleared. A newer attempt for the same cover keeps its guard and the outcome stays unknown.
  const action = claim.action ?? "claim";
  const settle = (outcome: ClaimOutcome): ClaimOutcome => {
    const stored = readPendingClaim(storage, claim.owner, claim.cover, action);
    if (stored && stored.signature !== claim.signature) return { kind: "pending" };
    if (stored) storage.removeItem(claimKey(claim.owner, claim.cover, action));
    return outcome;
  };
  const decide = (status: SignatureStatus): ClaimOutcome | undefined => {
    if (!isFinal(status)) return undefined;
    return settle(status.err ? { kind: "failed", error: status.err } : { kind: "paid" });
  };

  try {
    const status = await readers.readStatus(claim.signature);
    const decided = decide(status);
    if (decided) return decided;
    // Seen but not confirmed yet: it may still land, so the outcome is not known.
    if (status !== null) return { kind: "pending" };
    if ((await readers.getBlockHeight()) <= BigInt(claim.lastValidBlockHeight)) {
      return { kind: "pending" };
    }
    // The blockhash is dead. Look once more in case the transaction landed meanwhile.
    const last = await readers.readStatus(claim.signature);
    return decide(last) ?? (last === null ? settle({ kind: "expired" }) : { kind: "pending" });
  } catch {
    return { kind: "pending" };
  }
}

/** Plain-language reason for a trigger the program refused when simulated. */
export function mapClaimRejection(error: unknown): string {
  const instructionError =
    typeof error === "object" && error !== null && "InstructionError" in error
      ? (error as { InstructionError: unknown }).InstructionError
      : undefined;
  const detail = Array.isArray(instructionError) ? instructionError[1] : undefined;
  const code =
    typeof detail === "object" && detail !== null && "Custom" in detail
      ? Number((detail as { Custom: unknown }).Custom)
      : undefined;
  if (code === AIRBAG_ERROR__NO_TOUCH) {
    return "The price tape has no qualifying price for this cover yet. The keeper will settle it if one appears.";
  }
  if (code === AIRBAG_ERROR__NOT_ACTIVE)
    return "This cover is no longer active. Refresh to see its result.";
  return "The program did not accept this claim. The keeper will settle the cover if it qualifies.";
}
