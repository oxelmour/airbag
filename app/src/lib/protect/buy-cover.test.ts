import { describe, expect, it } from "vitest";
import {
  AIRBAG_ERROR__EXPOSURE_CAP_EXCEEDED,
  AIRBAG_ERROR__LIMIT_TOO_CLOSE,
  AIRBAG_ERROR__PAUSED,
  AIRBAG_ERROR__PURCHASES_PAUSED,
  AIRBAG_ERROR__SLIPPAGE_EXCEEDED,
  AIRBAG_ERROR__STALE_ORACLE,
  AIRBAG_ERROR__STALE_PRICE,
  AIRBAG_ERROR__WINDOW_OUT_OF_BOUNDS,
  AIRBAG_ERROR__WINDOW_OUT_OF_RANGE,
} from "@airbag/sdk";
import { mapBuyCoverRejection } from "./buy-cover.js";

describe("mapBuyCoverRejection", () => {
  it.each([
    [AIRBAG_ERROR__STALE_PRICE, "Price is older than 2 minutes, try again."],
    [AIRBAG_ERROR__STALE_ORACLE, "Price is older than 2 minutes, try again."],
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
