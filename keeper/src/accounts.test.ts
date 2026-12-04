import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { address } from "@solana/kit";
import { localnetDeployment, getPriceTapeEncoder } from "@airbag/sdk";
import { decodeTape, decodeFeed, samplePrice } from "./accounts.js";

const program = address(localnetDeployment.program);
describe("keeper account decoding", () => {
  it("reads only populated ring slots, including a wrapped tape", () => {
    const data = Buffer.alloc(32786);
    data.set(
      getPriceTapeEncoder().encode({
        assetId: 3,
        head: 1,
        count: 2048,
        lastTsPyth: 0,
        lastTsChainlink: 0,
        lastTsDemo: 123,
      })
    );
    for (let i = 0; i < 2048; i++) {
      data.writeBigUInt64LE(15000000000n, 18 + i * 16);
      data.writeUInt32LE(123, 26 + i * 16);
      data[30 + i * 16] = 2;
    }
    expect(decodeTape({ owner: program, data }, program).entries).toHaveLength(2048);
    expect(() => decodeTape({ owner: program, data: data.subarray(0, 18) }, program)).toThrow();
    expect(() =>
      decodeTape({ owner: address("11111111111111111111111111111111"), data }, program)
    ).toThrow();
  });
  it("reads real Pyth and Chainlink fixture publication times and rejects foreign feeds", () => {
    for (const source of ["pyth", "chainlink"] as const) {
      const fixture = JSON.parse(
        readFileSync(
          new URL(`../../programs/airbag/tests/fixtures/${source}-sol.json`, import.meta.url),
          "utf8"
        )
      );
      const data = Buffer.from(fixture.data_base64, "base64");
      const asset = {
        assetId: 0,
        pythOwner: fixture.owner,
        chainlinkOwner: fixture.owner,
        pythFeedId: [
          ...Buffer.from("ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d", "hex"),
        ],
      };
      expect(decodeFeed({ owner: fixture.owner, data }, asset, source).publishTime).toBe(
        1796259362n + (source === "chainlink" ? 4n : 0n)
      );
      expect(
        samplePrice(
          { owner: fixture.owner, data },
          asset as Parameters<typeof samplePrice>[1],
          source,
          1796259400
        )
      ).toBeGreaterThan(0);
      expect(
        samplePrice(
          { owner: fixture.owner, data },
          asset as Parameters<typeof samplePrice>[1],
          source,
          1796260000
        )
      ).toBeNull();
      expect(() => decodeFeed({ owner: program, data }, asset, source)).toThrow();
    }
  });
});
