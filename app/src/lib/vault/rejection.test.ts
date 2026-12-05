import { expect, it } from "vitest";
import {
  AIRBAG_ERROR__INSUFFICIENT_UNLOCKED,
  AIRBAG_ERROR__INVALID_EVENT_AUTHORITY,
} from "@airbag/sdk";
import { mapVaultRejection } from "./rejection";
it.each([
  [
    AIRBAG_ERROR__INSUFFICIENT_UNLOCKED,
    "InsufficientUnlocked: withdrawal exceeds unlocked vault funds.",
  ],
  [
    AIRBAG_ERROR__INVALID_EVENT_AUTHORITY,
    "InvalidEventAuthority: the event authority PDA is invalid.",
  ],
])("maps Vault custom rejection %i for number and bigint RPC payloads", (code, message) => {
  expect(mapVaultRejection({ InstructionError: [1, { Custom: code }] }, 1)).toBe(message);
  expect(mapVaultRejection({ InstructionError: [1n, { Custom: BigInt(code) }] }, 1)).toBe(message);
});
it("does not misattribute ATA failures or unknown/malformed codes to Airbag", () => {
  for (const error of [
    { InstructionError: [0n, { Custom: 6n }] },
    { InstructionError: [1n, { Custom: 999n }] },
    { InstructionError: [1n, { Custom: "6" }] },
    {},
  ])
    expect(mapVaultRejection(error, 1)).toBeUndefined();
});
