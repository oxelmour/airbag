import { describe, expect, it } from "vitest";
import type { Position } from "@airbag/sdk";
import { checkPosition } from "./position-check";

const link = {
  wallet: "11111111111111111111111111111111",
  venue: "pacifica",
  asset: "SOL",
  side: "long",
} as const;
const position: Position = {
  ...link,
  size: 1000,
  entry: 150,
  margin: 100,
  liqPrice: 100,
  marginMode: "cross",
  liqPriceSource: "Pacifica",
  covered: true,
};

describe("imported position check", () => {
  it.each([
    ["long", 101, "warning"],
    ["long", 100, "ok"],
    ["long", 99, "ok"],
    ["short", 99, "warning"],
    ["short", 100, "ok"],
    ["short", 101, "ok"],
  ] as const)("%s at %s: %s", (side, liqPrice, kind) => {
    expect(
      checkPosition({ ...link, side }, 10000000000n, {
        positions: [{ ...position, side, liqPrice }],
        errors: [],
      }).kind
    ).toBe(kind);
  });
  it("does not warn for a missing position or another venue, asset or side", () => {
    for (const positions of [
      [],
      [{ ...position, venue: "phoenix" }],
      [{ ...position, asset: "BTC" }],
      [{ ...position, side: "short" }],
    ]) {
      expect(checkPosition(link, 1n, { positions, errors: [] }).kind).toBe("missing");
    }
  });
  it("prioritizes the linked venue error over position data", () => {
    expect(
      checkPosition(link, 1n, {
        positions: [position],
        errors: [{ venue: "pacifica", error: "timeout" }],
      }).kind
    ).toBe("unavailable");
  });
  it("ignores errors from other venues", () => {
    expect(
      checkPosition(link, 1n, {
        positions: [position],
        errors: [{ venue: "phoenix", error: "timeout" }],
      }).kind
    ).toBe("warning");
  });
  it("treats failed or malformed responses as unavailable", () => {
    for (const response of [
      null,
      {},
      { positions: [position] },
      { positions: [{ ...position, liqPrice: NaN }], errors: [] },
    ]) {
      expect(checkPosition(link, 1n, response).kind).toBe("unavailable");
    }
  });
  it("does not compare a zero liquidation price", () => {
    expect(
      checkPosition(link, 10000000000n, { positions: [{ ...position, liqPrice: 0 }], errors: [] })
        .kind
    ).toBe("unavailable");
  });
});
