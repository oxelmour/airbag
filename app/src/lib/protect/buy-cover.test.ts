import { describe, expect, it } from "vitest";
import {
  AIRBAG_ERROR__EXPOSURE_CAP_EXCEEDED,
  AIRBAG_ERROR__LIMIT_TOO_CLOSE,
  AIRBAG_ERROR__LIMIT_WRONG_SIDE,
  AIRBAG_ERROR__PAUSED,
  AIRBAG_ERROR__PURCHASES_PAUSED,
  AIRBAG_ERROR__SLIPPAGE_EXCEEDED,
  AIRBAG_ERROR__STALE_ORACLE,
  AIRBAG_ERROR__STALE_PRICE,
  AIRBAG_ERROR__WINDOW_OUT_OF_BOUNDS,
  AIRBAG_ERROR__WINDOW_OUT_OF_RANGE,
} from "@airbag/sdk";
import { mapBuyCoverRejection } from "./buy-cover.js";
import * as sdk from "@airbag/sdk";

describe("mapBuyCoverRejection", () => {
  const airbagErrors = Object.entries(sdk).filter(([name]) => name.startsWith("AIRBAG_ERROR__"));
  it.each(airbagErrors)("maps %s from both JSON and Kit simulation responses", (_name, code) => {
    if (typeof code !== "number") throw new Error("Expected an error code");
    const message = mapBuyCoverRejection({ InstructionError: [1, { Custom: code }] }, 1);
    expect(message).toEqual(expect.any(String));
    expect(mapBuyCoverRejection({ InstructionError: [1n, { Custom: BigInt(code) }] }, 1)).toBe(
      message
    );
  });

  it("keeps bigint errors from other instructions and unknown codes unmapped", () => {
    expect(mapBuyCoverRejection({ InstructionError: [0n, { Custom: 25n }] }, 1)).toBeUndefined();
    expect(mapBuyCoverRejection({ InstructionError: [1n, { Custom: 999n }] }, 1)).toBeUndefined();
    expect(mapBuyCoverRejection({ InstructionError: [1, { Custom: "25" }] }, 1)).toBeUndefined();
  });
  it.each([
    [AIRBAG_ERROR__STALE_PRICE, "Oracle price is stale, future-dated, or unavailable. Try again."],
    [AIRBAG_ERROR__STALE_ORACLE, "Oracle price is stale, future-dated, or unavailable. Try again."],
    [AIRBAG_ERROR__EXPOSURE_CAP_EXCEEDED, "The vault is full for this asset and side."],
    [AIRBAG_ERROR__SLIPPAGE_EXCEEDED, "The premium changed; review the new quote."],
    [AIRBAG_ERROR__PURCHASES_PAUSED, "Cover purchases are paused."],
    [AIRBAG_ERROR__PAUSED, "Cover purchases are paused."],
    [AIRBAG_ERROR__WINDOW_OUT_OF_BOUNDS, "This cover window is not allowed for the asset."],
    [AIRBAG_ERROR__WINDOW_OUT_OF_RANGE, "This cover window is not allowed for the asset."],
    [AIRBAG_ERROR__LIMIT_TOO_CLOSE, "The limit must be at least 1% from the current price."],
  ])("maps program error %i", (code, message) => {
    expect(mapBuyCoverRejection({ InstructionError: [1, { Custom: code }] }, 1)).toBe(message);
  });

  it("explains which side of the price each cover's limit belongs on", () => {
    for (const error of [
      { InstructionError: [1, { Custom: AIRBAG_ERROR__LIMIT_WRONG_SIDE }] },
      { InstructionError: [1n, { Custom: BigInt(AIRBAG_ERROR__LIMIT_WRONG_SIDE) }] },
    ]) {
      const message = mapBuyCoverRejection(error, 1);
      expect(message).toMatch(/long cover's limit must be below the current price/);
      expect(message).toMatch(/short cover's limit above it/);
    }
  });

  it("does not interpret errors from another instruction as Airbag rejections", () => {
    expect(
      mapBuyCoverRejection({ InstructionError: [0, { Custom: AIRBAG_ERROR__STALE_PRICE }] }, 1)
    ).toBeUndefined();
  });

  it("does not map unknown or malformed RPC errors", () => {
    expect(mapBuyCoverRejection({ InstructionError: [1, { Custom: 999 }] }, 1)).toBeUndefined();
    expect(mapBuyCoverRejection({ code: AIRBAG_ERROR__STALE_PRICE }, 1)).toBeUndefined();
  });
});
