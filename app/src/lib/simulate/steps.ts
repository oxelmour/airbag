/** Seconds after "Simulate wick" before the screen offers Claim if the keeper has not triggered. */
export const CLAIM_AFTER_SECS = 15;

export type StepId = "buy" | "active" | "wick" | "paid";
export type StepStatus = "todo" | "current" | "done" | "failed";
export type DemoPhase =
  | "idle"
  | "buying"
  | "loading"
  | "activating"
  | "ready"
  | "waiting-keeper"
  | "settling"
  | "paid"
  | "expired";

/** The fields of the on-chain Cover account this screen needs (timestamps in Unix seconds). */
export type CoverSnapshot = {
  /** 0 active, 1 triggered, 2 expired. */
  state: number;
  startTs: number;
  expiryTs: number;
  wickSimulated: boolean;
};

export type StepsInput = {
  /** Wall-clock Unix seconds. The shared chain clock is never moved. */
  now: number;
  /** A purchase is saved and not yet resolved (fail-closed rule from Protect). */
  purchasePending: boolean;
  /** A confirmed demo cover is saved for this wallet. */
  tracked: boolean;
  /** undefined: not read yet. "gone": the account no longer exists (closed by trigger or expire). */
  cover: CoverSnapshot | "gone" | undefined;
  /** When the wick was sent or touched the tape; absent after a reload that lost it. */
  wickSentAt?: number;
  payout: bigint;
  /** aUSDC gained by the owner since the cover was bought; read once the account is gone. */
  received?: bigint;
};

export type StepsView = {
  phase: DemoPhase;
  steps: Record<StepId, StepStatus>;
  activationRemaining: number;
  windowRemaining: number;
  claimIn: number;
  canBuy: boolean;
  canSimulateWick: boolean;
  canClaim: boolean;
  canReset: boolean;
};

function steps(buy: StepStatus, active: StepStatus, wick: StepStatus, paid: StepStatus) {
  return { buy, active, wick, paid };
}

function view(
  phase: DemoPhase,
  status: Record<StepId, StepStatus>,
  extra: Partial<Omit<StepsView, "phase" | "steps">> = {}
): StepsView {
  return {
    phase,
    steps: status,
    activationRemaining: 0,
    windowRemaining: 0,
    claimIn: 0,
    canBuy: false,
    canSimulateWick: false,
    canClaim: false,
    canReset: false,
    ...extra,
  };
}

/** Pure mapping from the saved cover, the cover account and the clock to the four steps. */
export function deriveSteps(input: StepsInput): StepsView {
  const { now, cover, payout } = input;
  if (input.purchasePending) return view("buying", steps("current", "todo", "todo", "todo"));
  if (!input.tracked) {
    return view("idle", steps("current", "todo", "todo", "todo"), { canBuy: true });
  }
  if (cover === undefined) {
    return view("loading", steps("current", "todo", "todo", "todo"));
  }
  const paid = () => view("paid", steps("done", "done", "done", "done"), { canReset: true });
  const expired = () =>
    view("expired", steps("done", "done", "failed", "todo"), { canReset: true });

  if (cover === "gone") {
    if (input.received === undefined) {
      return view(
        "settling",
        steps("done", "done", input.wickSentAt === undefined ? "todo" : "done", "current")
      );
    }
    return input.received >= payout ? paid() : expired();
  }
  if (cover.state === 1) return paid();
  if (cover.state === 2) return expired();

  if (cover.wickSimulated) {
    const claimIn =
      input.wickSentAt === undefined ? 0 : Math.max(0, input.wickSentAt + CLAIM_AFTER_SECS - now);
    return view("waiting-keeper", steps("done", "done", "done", "current"), {
      claimIn,
      canClaim: claimIn === 0,
      canReset: true,
    });
  }
  if (now < cover.startTs) {
    return view("activating", steps("done", "current", "todo", "todo"), {
      activationRemaining: cover.startTs - now,
      windowRemaining: cover.expiryTs - cover.startTs,
      canReset: true,
    });
  }
  if (now >= cover.expiryTs) return expired();
  return view("ready", steps("done", "done", "current", "todo"), {
    windowRemaining: cover.expiryTs - now,
    canSimulateWick: true,
    canReset: true,
  });
}
