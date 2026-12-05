import {
  clearPendingClaim,
  reconcilePendingClaim,
  submitClaimOnce,
  type PendingAction,
  type PendingClaim,
} from "../components/airbags/claim";

type ActionStorage = Parameters<typeof submitClaimOnce>[0];
export type ActionReaders = Parameters<typeof reconcilePendingClaim>[2];

/**
 * Sending `simulate_wick` or `trigger` (Claim) from the Simulate screen, fail closed.
 *
 * This is the My Airbags claim guard (components/airbags/claim.ts) applied to both actions:
 * the signed transaction's signature is saved before anything is sent, a send or status error
 * leaves the record in place, and the record is removed only once the outcome is known. While
 * a record exists no second transaction can be prepared, in this tab, after a reload or in
 * another tab. Claims share My Airbags' own record, so the two screens cannot both send.
 */
export type SendResult =
  /** The transaction confirmed without error. */
  | "landed"
  /** Sent, but the result could not be determined yet. The record stays and blocks resends. */
  | "unknown"
  /** An earlier send for this cover is unresolved; nothing was prepared or sent. */
  | "blocked";

export async function sendCoverAction(input: {
  storage: ActionStorage;
  owner: string;
  cover: string;
  /** Purchase nonce, as saved with the cover. */
  nonce: string;
  action: PendingAction;
  /** Build, simulate and sign. Throws before anything is stored or sent. */
  prepare: () => Promise<{ signature: string; lastValidBlockHeight: string }>;
  /** Send the signed transaction. An error here leaves the saved record in place. */
  broadcast: (record: PendingClaim) => Promise<void>;
  readers: ActionReaders;
  sleep?: (ms: number) => Promise<void>;
  maxPolls?: number;
}): Promise<SendResult> {
  const { storage, owner, cover, nonce, action, readers } = input;
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const label = action === "wick" ? "wick" : "claim";
  let result: SendResult = "unknown";
  const sent = await submitClaimOnce(
    storage,
    owner,
    cover,
    async () => {
      const prepared = await input.prepare();
      return {
        version: 1,
        owner,
        cover,
        nonce,
        signature: prepared.signature,
        lastValidBlockHeight: prepared.lastValidBlockHeight,
        action,
      } satisfies PendingClaim;
    },
    async (record) => {
      await input.broadcast(record);
      for (let attempt = 0; attempt < (input.maxPolls ?? 30); attempt++) {
        const outcome = await reconcilePendingClaim(storage, record, readers);
        if (outcome.kind === "paid") {
          result = "landed";
          return;
        }
        if (outcome.kind === "failed") throw new Error(`The ${label} failed on chain.`);
        if (outcome.kind === "expired") {
          throw new Error(`The ${label} was not included in a block. You can try again.`);
        }
        await sleep(1_000);
      }
    },
    action
  );
  return sent ? result : "blocked";
}

export type ReconcileResult = "landed" | "failed" | "expired" | "pending";

/**
 * Decides a saved wick or claim record, e.g. after a reload or on a poll. `effectVisible` is
 * the cover account's own evidence (a recorded wick, or the cover closed): it settles the
 * record even when the signature status cannot be read. Only the exact record passed in is
 * ever cleared, so a stale reconciliation cannot discard a newer one.
 */
export async function reconcileCoverAction(
  storage: ActionStorage,
  record: PendingClaim,
  readers: ActionReaders,
  effectVisible: boolean
): Promise<ReconcileResult> {
  if (effectVisible) return clearPendingClaim(storage, record) ? "landed" : "pending";
  const outcome = await reconcilePendingClaim(storage, record, readers);
  return outcome.kind === "paid" ? "landed" : outcome.kind;
}
