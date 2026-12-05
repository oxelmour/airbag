import {
  AIRBAG_ERROR__INSUFFICIENT_UNLOCKED,
  AIRBAG_ERROR__INVALID_EVENT_AUTHORITY,
  isAirbagError,
} from "@airbag/sdk";
import type { Address } from "@solana/kit";
import { readInstructionCustomCode } from "../solana/instruction-error";

// These are the custom Airbag errors reachable from deposit/withdraw and validate_event_accounts.
const REJECTIONS = [
  {
    code: AIRBAG_ERROR__INSUFFICIENT_UNLOCKED,
    message: "InsufficientUnlocked: withdrawal exceeds unlocked vault funds.",
  },
  {
    code: AIRBAG_ERROR__INVALID_EVENT_AUTHORITY,
    message: "InvalidEventAuthority: the event authority PDA is invalid.",
  },
] as const;
export function mapVaultRejection(
  error: unknown,
  instructionIndex: number,
  transactionMessage?: { instructions: Record<number, { programAddress: Address }> }
) {
  if (transactionMessage) {
    const rejection = REJECTIONS.find(({ code }) => isAirbagError(error, transactionMessage, code));
    if (rejection) return rejection.message;
  }
  const code = readInstructionCustomCode(error, instructionIndex);
  return REJECTIONS.find((rejection) => rejection.code === code || BigInt(rejection.code) === code)
    ?.message;
}
