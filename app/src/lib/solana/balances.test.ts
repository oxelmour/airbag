import { describe, expect, it } from "vitest";

import { parseUsdcBalance } from "./balances.js";

const mint = "AirbagMint";

describe("parseUsdcBalance", () => {
  it("sums only valid six-decimal accounts for the configured mint", () => {
    expect(
      parseUsdcBalance(
        {
          value: [
            {
              account: {
                data: {
                  program: "spl-token",
                  parsed: {
                    info: { mint, tokenAmount: { amount: "1000000000", decimals: 6 } },
                  },
                },
              },
            },
            {
              account: {
                data: {
                  program: "spl-token",
                  parsed: {
                    info: {
                      mint: "OtherMint",
                      tokenAmount: { amount: "2500000000", decimals: 6 },
                    },
                  },
                },
              },
            },
          ],
        },
        mint
      )
    ).toBe(1_000_000_000n);
  });

  it("treats a wallet with no aUSDC account as having zero", () => {
    expect(parseUsdcBalance({ value: [] }, mint)).toBe(0n);
  });

  it("rejects malformed amounts instead of displaying a false balance", () => {
    expect(() =>
      parseUsdcBalance(
        {
          value: [
            {
              account: {
                data: {
                  program: "spl-token",
                  parsed: {
                    info: { mint, tokenAmount: { amount: "NaN", decimals: 6 } },
                  },
                },
              },
            },
          ],
        },
        mint
      )
    ).toThrow("Invalid token balance response");
  });
});
