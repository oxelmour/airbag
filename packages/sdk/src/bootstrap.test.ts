import { describe, expect, it } from "vitest";
import {
  deriveBootstrapAddresses,
  seedDepositNeeded,
  tapeGrowthRemaining,
  validateCluster,
} from "./bootstrap.js";

describe("bootstrap decisions", () => {
  it("derives the deployed program's Config, main vault and SOL tape", async () => {
    const result = await deriveBootstrapAddresses();
    expect(result.config).toBe("79VKugWAG82jYktiHL54fcJrWqCd5mpTA2HzYjR8eXcW");
    expect(result.vaults[0].vault).toBe("BLyhdHR59a8pe2jrqsn9aWgS9k4pukvzB94AwrA8eKuV");
    expect(result.assets[0].tape).toBe("Ft4JHUUroWTBpBu99tyweaBZDV4yixGBXUGZQencgRTG");
    expect(new Set(result.assets.flatMap((a) => [a.asset, a.tape])).size).toBe(8);
  });
  it("seeds only a missing LP position, even after liquidity changes", () => {
    expect(seedDepositNeeded(false)).toBe(true);
    expect(seedDepositNeeded(true)).toBe(false);
  });
  it("resumes partial tape allocation without touching a complete tape", () => {
    expect(tapeGrowthRemaining(10240)).toBe(3);
    expect(tapeGrowthRemaining(30720)).toBe(1);
    expect(tapeGrowthRemaining(32786)).toBe(0);
    expect(() => tapeGrowthRemaining(40000)).toThrow();
  });
  it("rejects mainnet even behind a custom RPC endpoint", () => {
    expect(() => validateCluster("localnet", "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp")).toThrow();
    expect(() => validateCluster("../outside", "local")).toThrow();
    expect(() => validateCluster("localnet", "local")).not.toThrow();
  });
});
