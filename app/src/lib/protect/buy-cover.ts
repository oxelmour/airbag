import {
  AIRBAG_ERROR__EXPOSURE_CAP_EXCEEDED,
  AIRBAG_ERROR__LIMIT_TOO_CLOSE,
  AIRBAG_ERROR__LIMIT_WRONG_SIDE,
  AIRBAG_ERROR__PAUSED,
  AIRBAG_ERROR__PAYOUT_TOO_LARGE,
  AIRBAG_ERROR__PAYOUT_ZERO,
  AIRBAG_ERROR__PURCHASES_PAUSED,
  AIRBAG_ERROR__SLIPPAGE_EXCEEDED,
  AIRBAG_ERROR__STALE_ORACLE,
  AIRBAG_ERROR__STALE_PRICE,
  AIRBAG_ERROR__VAULT_INSOLVENT,
  AIRBAG_ERROR__WINDOW_OUT_OF_BOUNDS,
  AIRBAG_ERROR__WINDOW_OUT_OF_RANGE,
  isAirbagError,
} from "@airbag/sdk";
import type { Address } from "@solana/kit";

const REJECTIONS = [
  { code: AIRBAG_ERROR__STALE_PRICE, message: "Price is older than 2 minutes, try again." },
  { code: AIRBAG_ERROR__STALE_ORACLE, message: "Price is older than 2 minutes, try again." },
  {
    code: AIRBAG_ERROR__EXPOSURE_CAP_EXCEEDED,
    message: "The vault is full for this asset and side.",
  },
  { code: AIRBAG_ERROR__SLIPPAGE_EXCEEDED, message: "The premium changed; review the new quote." },
  { code: AIRBAG_ERROR__PURCHASES_PAUSED, message: "Cover purchases are paused." },
  { code: AIRBAG_ERROR__PAUSED, message: "Cover purchases are paused." },
  {
    code: AIRBAG_ERROR__WINDOW_OUT_OF_BOUNDS,
    message: "This cover window is not allowed for the asset.",
  },
  {
    code: AIRBAG_ERROR__WINDOW_OUT_OF_RANGE,
    message: "This cover window is not allowed for the asset.",
  },
  {
    code: AIRBAG_ERROR__LIMIT_TOO_CLOSE,
    message: "The limit must be at least 1% from the current price.",
  },
  {
    code: AIRBAG_ERROR__LIMIT_WRONG_SIDE,
    message: "The limit is on the wrong side of the current price.",
  },
  {
    code: AIRBAG_ERROR__PAYOUT_TOO_LARGE,
    message: "Payout cannot exceed your margin or 1,000 aUSDC.",
  },
  { code: AIRBAG_ERROR__PAYOUT_ZERO, message: "Choose a payout greater than zero." },
  {
    code: AIRBAG_ERROR__VAULT_INSOLVENT,
    message: "The vault does not have enough unlocked funds.",
  },
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function mapBuyCoverRejection(
  error: unknown,
  buyInstructionIndex: number,
  transactionMessage?: { instructions: Record<number, { programAddress: Address }> }
) {
  if (transactionMessage) {
    for (const rejection of REJECTIONS) {
      if (isAirbagError(error, transactionMessage, rejection.code)) return rejection.message;
    }
  }
  if (!isRecord(error) || !Array.isArray(error.InstructionError)) return undefined;
  const [instructionIndex, instructionError] = error.InstructionError;
  if (
    instructionIndex !== buyInstructionIndex ||
    !isRecord(instructionError) ||
    typeof instructionError.Custom !== "number"
  ) {
    return undefined;
  }
  return REJECTIONS.find(({ code }) => code === instructionError.Custom)?.message;
}
