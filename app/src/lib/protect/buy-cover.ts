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
  AIRBAG_ERROR__ASSET_VAULT_MISMATCH,
  AIRBAG_ERROR__CONFIG_ALREADY_INITIALIZED,
  AIRBAG_ERROR__COVER_ALREADY_INITIALIZED,
  AIRBAG_ERROR__DEMO_WICK_ALREADY_SIMULATED,
  AIRBAG_ERROR__INSUFFICIENT_UNLOCKED,
  AIRBAG_ERROR__INVALID_EVENT_AUTHORITY,
  AIRBAG_ERROR__INVALID_ORACLE_ACCOUNT,
  AIRBAG_ERROR__INVALID_ORACLE_DISCRIMINATOR,
  AIRBAG_ERROR__INVALID_ORACLE_FEED_ID,
  AIRBAG_ERROR__INVALID_ORACLE_OWNER,
  AIRBAG_ERROR__INVALID_ORACLE_PRICE,
  AIRBAG_ERROR__NOT_ACTIVE,
  AIRBAG_ERROR__NOT_DEMO_ASSET,
  AIRBAG_ERROR__NOT_EXPIRED,
  AIRBAG_ERROR__NOTHING_NEW,
  AIRBAG_ERROR__NO_TOUCH,
  AIRBAG_ERROR__ORACLE_CONFIDENCE_TOO_WIDE,
  AIRBAG_ERROR__ORACLE_NOT_FULLY_VERIFIED,
  AIRBAG_ERROR__ORACLE_PRICE_OVERFLOW,
  AIRBAG_ERROR__PARAM_OUT_OF_BOUNDS,
  AIRBAG_ERROR__TAPE_ALREADY_INITIALIZED,
  AIRBAG_ERROR__TOUCH_EXISTS,
  AIRBAG_ERROR__TRUNCATED_ORACLE_DATA,
  AIRBAG_ERROR__UNAUTHORIZED_ADMIN,
  AIRBAG_ERROR__UNAUTHORIZED_DEMO_AUTHORITY,
  AIRBAG_ERROR__UNAUTHORIZED_KEEPER,
  AIRBAG_ERROR__VAULT_ALREADY_INITIALIZED,
  isAirbagError,
} from "@airbag/sdk";
import type { Address } from "@solana/kit";

const REJECTIONS = [
  {
    code: AIRBAG_ERROR__STALE_PRICE,
    message: "Oracle price is stale, future-dated, or unavailable. Try again.",
  },
  {
    code: AIRBAG_ERROR__STALE_ORACLE,
    message: "Oracle price is stale, future-dated, or unavailable. Try again.",
  },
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
    message:
      "The limit is on the wrong side of the current price: a long cover's limit must be below the current price, a short cover's limit above it.",
  },
  {
    code: AIRBAG_ERROR__PAYOUT_TOO_LARGE,
    message: "Payout exceeds the configured maximum.",
  },
  { code: AIRBAG_ERROR__PAYOUT_ZERO, message: "Choose a payout greater than zero." },
  {
    code: AIRBAG_ERROR__VAULT_INSOLVENT,
    message: "The vault does not have enough unlocked funds.",
  },
  { code: AIRBAG_ERROR__ASSET_VAULT_MISMATCH, message: "Asset and vault do not match" },
  {
    code: AIRBAG_ERROR__CONFIG_ALREADY_INITIALIZED,
    message: "Config account is already initialized",
  },
  {
    code: AIRBAG_ERROR__COVER_ALREADY_INITIALIZED,
    message: "Cover account is already initialized",
  },
  {
    code: AIRBAG_ERROR__DEMO_WICK_ALREADY_SIMULATED,
    message: "A wick has already been simulated for this cover",
  },
  { code: AIRBAG_ERROR__INSUFFICIENT_UNLOCKED, message: "Withdrawal exceeds unlocked vault funds" },
  { code: AIRBAG_ERROR__INVALID_EVENT_AUTHORITY, message: "Event authority PDA is invalid" },
  {
    code: AIRBAG_ERROR__INVALID_ORACLE_ACCOUNT,
    message: "Oracle account does not match the asset",
  },
  {
    code: AIRBAG_ERROR__INVALID_ORACLE_DISCRIMINATOR,
    message: "Oracle account discriminator is invalid",
  },
  {
    code: AIRBAG_ERROR__INVALID_ORACLE_FEED_ID,
    message: "Oracle feed ID does not match the asset",
  },
  {
    code: AIRBAG_ERROR__INVALID_ORACLE_OWNER,
    message: "Oracle account owner does not match the asset",
  },
  {
    code: AIRBAG_ERROR__INVALID_ORACLE_PRICE,
    message: "Oracle price is not positive in USD x 1e8",
  },
  { code: AIRBAG_ERROR__NOT_ACTIVE, message: "Cover is not active" },
  {
    code: AIRBAG_ERROR__NOT_DEMO_ASSET,
    message: "Instruction requires DEMO-SOL in the demo vault",
  },
  { code: AIRBAG_ERROR__NOT_EXPIRED, message: "Cover has not expired yet" },
  { code: AIRBAG_ERROR__NOTHING_NEW, message: "No newer oracle prices were appended" },
  {
    code: AIRBAG_ERROR__NO_TOUCH,
    message: "No recorded price touched the limit during the active window",
  },
  {
    code: AIRBAG_ERROR__ORACLE_CONFIDENCE_TOO_WIDE,
    message: "Pyth confidence exceeds two percent of price",
  },
  { code: AIRBAG_ERROR__ORACLE_NOT_FULLY_VERIFIED, message: "Oracle update is not fully verified" },
  { code: AIRBAG_ERROR__ORACLE_PRICE_OVERFLOW, message: "Oracle price overflows USD x 1e8" },
  { code: AIRBAG_ERROR__PARAM_OUT_OF_BOUNDS, message: "Parameter is outside its allowed bounds" },
  {
    code: AIRBAG_ERROR__TAPE_ALREADY_INITIALIZED,
    message: "Price tape account is already initialized",
  },
  {
    code: AIRBAG_ERROR__TOUCH_EXISTS,
    message: "A recorded touch exists; trigger the cover instead",
  },
  { code: AIRBAG_ERROR__TRUNCATED_ORACLE_DATA, message: "Oracle account data is truncated" },
  { code: AIRBAG_ERROR__UNAUTHORIZED_ADMIN, message: "Signer is not the Config admin" },
  {
    code: AIRBAG_ERROR__UNAUTHORIZED_DEMO_AUTHORITY,
    message: "Signer is not the Config demo authority",
  },
  { code: AIRBAG_ERROR__UNAUTHORIZED_KEEPER, message: "Signer is not the Config keeper" },
  {
    code: AIRBAG_ERROR__VAULT_ALREADY_INITIALIZED,
    message: "Vault account is already initialized",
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
    (instructionIndex !== buyInstructionIndex &&
      instructionIndex !== BigInt(buyInstructionIndex)) ||
    !isRecord(instructionError) ||
    (typeof instructionError.Custom !== "number" && typeof instructionError.Custom !== "bigint")
  ) {
    return undefined;
  }
  return REJECTIONS.find(
    ({ code }) => code === instructionError.Custom || BigInt(code) === instructionError.Custom
  )?.message;
}
