import { describe, expect, it } from "vitest";
import { CLAIM_AFTER_SECS, deriveSteps, type StepsInput } from "./steps";

const PAYOUT = 60_000_000n;
const START = 1_000;
const EXPIRY = START + 300;

function input(overrides: Partial<StepsInput> = {}): StepsInput {
  return {
    now: START + 10,
    purchasePending: false,
    tracked: true,
    cover: { state: 0, startTs: START, expiryTs: EXPIRY, wickSimulated: false },
    payout: PAYOUT,
    ...overrides,
  };
}

describe("deriveSteps", () => {
  it("offers a purchase when nothing is tracked", () => {
    const view = deriveSteps(input({ tracked: false, cover: undefined }));
    expect(view.phase).toBe("idle");
    expect(view.steps).toEqual({ buy: "current", active: "todo", wick: "todo", paid: "todo" });
    expect(view).toMatchObject({
      canBuy: true,
      canSimulateWick: false,
      canClaim: false,
      canReset: false,
    });
  });

  it("blocks a second purchase while the first is pending (fail closed)", () => {
    const view = deriveSteps(input({ purchasePending: true, tracked: false, cover: undefined }));
    expect(view.phase).toBe("buying");
    expect(view.steps.buy).toBe("current");
    expect(view.canBuy).toBe(false);
    expect(view.canReset).toBe(false);
  });

  it("waits for the cover account before showing a state", () => {
    const view = deriveSteps(input({ cover: undefined }));
    expect(view.phase).toBe("loading");
    expect(view.canSimulateWick).toBe(false);
    expect(view.canBuy).toBe(false);
  });

  it("counts down the 2-minute activation and keeps the wick button off", () => {
    const view = deriveSteps(input({ now: START - 95 }));
    expect(view.phase).toBe("activating");
    expect(view.steps).toEqual({ buy: "done", active: "current", wick: "todo", paid: "todo" });
    expect(view.activationRemaining).toBe(95);
    expect(view.canSimulateWick).toBe(false);
    expect(view.canReset).toBe(true);
  });

  it("enables the wick the second activation ends", () => {
    const view = deriveSteps(input({ now: START }));
    expect(view.phase).toBe("ready");
    expect(view.steps).toEqual({ buy: "done", active: "done", wick: "current", paid: "todo" });
    expect(view.activationRemaining).toBe(0);
    expect(view.windowRemaining).toBe(300);
    expect(view.canSimulateWick).toBe(true);
  });

  it("does not offer a wick at or after expiry", () => {
    const view = deriveSteps(input({ now: EXPIRY }));
    expect(view.phase).toBe("expired");
    expect(view.canSimulateWick).toBe(false);
    expect(view.steps).toEqual({ buy: "done", active: "done", wick: "failed", paid: "todo" });
  });

  it("waits for the keeper after a wick and offers Claim after 15 s", () => {
    const cover = { state: 0, startTs: START, expiryTs: EXPIRY, wickSimulated: true };
    const early = deriveSteps(input({ cover, now: START + 100, wickSentAt: START + 95 }));
    expect(early.phase).toBe("waiting-keeper");
    expect(early.steps).toEqual({ buy: "done", active: "done", wick: "done", paid: "current" });
    expect(early.canSimulateWick).toBe(false);
    expect(early.canClaim).toBe(false);
    expect(early.claimIn).toBe(CLAIM_AFTER_SECS - 5);

    const late = deriveSteps(
      input({ cover, now: START + 95 + CLAIM_AFTER_SECS, wickSentAt: START + 95 })
    );
    expect(late.canClaim).toBe(true);
    expect(late.claimIn).toBe(0);
  });

  it("allows Claim right away when a reload lost the wick time", () => {
    const cover = { state: 0, startTs: START, expiryTs: EXPIRY, wickSimulated: true };
    expect(deriveSteps(input({ cover })).canClaim).toBe(true);
  });

  it("keeps Claim available after expiry when a wick was recorded", () => {
    const cover = { state: 0, startTs: START, expiryTs: EXPIRY, wickSimulated: true };
    const view = deriveSteps(input({ cover, now: EXPIRY + 50, wickSentAt: START + 100 }));
    expect(view.phase).toBe("waiting-keeper");
    expect(view.canClaim).toBe(true);
  });

  it("reports paid once the cover is closed and the payout arrived", () => {
    const view = deriveSteps(input({ cover: "gone", wickSentAt: START + 100, received: PAYOUT }));
    expect(view.phase).toBe("paid");
    expect(view.steps).toEqual({ buy: "done", active: "done", wick: "done", paid: "done" });
    expect(view).toMatchObject({ canReset: true, canClaim: false, canSimulateWick: false });
  });

  it("checks the balance before calling a closed cover paid or expired", () => {
    const view = deriveSteps(input({ cover: "gone", wickSentAt: START + 100 }));
    expect(view.phase).toBe("settling");
    expect(view.steps.paid).toBe("current");
    expect(view.canReset).toBe(false);
  });

  it("reports an expired cover that closed without a payout", () => {
    const view = deriveSteps(input({ cover: "gone", received: 0n }));
    expect(view.phase).toBe("expired");
    expect(view.steps).toEqual({ buy: "done", active: "done", wick: "failed", paid: "todo" });
    expect(view.canReset).toBe(true);
  });

  it("treats a partial payment as not paid", () => {
    expect(deriveSteps(input({ cover: "gone", received: PAYOUT - 1n })).phase).toBe("expired");
  });

  it("maps on-chain triggered and expired states without waiting for a balance", () => {
    expect(
      deriveSteps(
        input({ cover: { state: 1, startTs: START, expiryTs: EXPIRY, wickSimulated: true } })
      ).phase
    ).toBe("paid");
    expect(
      deriveSteps(
        input({ cover: { state: 2, startTs: START, expiryTs: EXPIRY, wickSimulated: false } })
      ).phase
    ).toBe("expired");
  });
});
