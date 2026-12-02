import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Structural checks for the premium golden vectors (issue #17).
// The values themselves are produced by scripts/generate-golden-vectors.mjs;
// the Rust and TypeScript premium functions are checked against this file
// in their own tickets. This test only guards the file's shape.
const doc = JSON.parse(
  readFileSync(new URL("./golden-vectors.json", import.meta.url), "utf-8"),
);

describe("golden vectors", () => {
  it("has at least 60 entries", () => {
    expect(doc.vectors.length).toBeGreaterThanOrEqual(60);
  });

  it("has unique ids and complete inputs", () => {
    const ids = new Set<string>();
    for (const v of doc.vectors) {
      expect(v.id).toBeTruthy();
      expect(ids.has(v.id)).toBe(false);
      ids.add(v.id);
      for (const field of [
        "asset",
        "spot",
        "limit",
        "side",
        "window_secs",
        "payout",
        "vol_bps",
        "margin_bps",
        "premium",
        "probability",
      ]) {
        expect(v[field]).toBeDefined();
      }
      expect(["long", "short"]).toContain(v.side);
      expect(v.spot).toBeGreaterThan(0);
      expect(v.limit).toBeGreaterThan(0);
      expect(v.limit).not.toBe(v.spot);
      // Long covers sit below spot, short covers above it.
      if (v.side === "long") expect(v.limit).toBeLessThan(v.spot);
      if (v.side === "short") expect(v.limit).toBeGreaterThan(v.spot);
    }
  });

  it("premiums are integers at or above the minimum", () => {
    for (const v of doc.vectors) {
      expect(Number.isInteger(v.premium)).toBe(true);
      expect(v.premium).toBeGreaterThanOrEqual(doc.min_premium);
      expect(v.probability).toBeGreaterThanOrEqual(0);
      expect(v.probability).toBeLessThanOrEqual(1);
    }
  });

  it("covers the minimum-premium floor", () => {
    const floored = doc.vectors.filter((v) => v.premium === doc.min_premium);
    expect(floored.length).toBeGreaterThan(0);
  });
});
