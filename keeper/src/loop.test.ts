import { afterEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  generateKeyPairSigner,
  getTransactionDecoder,
  getCompiledTransactionMessageDecoder,
  address,
} from "@solana/kit";
import {
  getAssetEncoder,
  getCoverEncoder,
  getPriceTapeEncoder,
  localnetDeployment,
} from "@airbag/sdk";
import { runTick } from "./loop.js";

afterEach(() => vi.unstubAllGlobals());

it("observes a covered asset from an RPC snapshot and retries on a later tick after NothingNew", async () => {
  const keeper = await generateKeyPairSigner();
  const deployment = {
    ...localnetDeployment,
    keeper: keeper.address,
    assets: localnetDeployment.assets.slice(0, 1),
  };
  const fixture = (source: string) =>
    JSON.parse(
      readFileSync(
        new URL(`../../programs/airbag/tests/fixtures/${source}-sol.json`, import.meta.url),
        "utf8"
      )
    );
  const pyth = fixture("pyth");
  const chainlink = fixture("chainlink");
  const raw = (bytes: ArrayLike<number>, owner = deployment.program) => ({
    data: [Buffer.from(bytes).toString("base64"), "base64"],
    owner,
    lamports: 1000000,
    executable: false,
    rentEpoch: 0,
    space: bytes.length,
  });
  const asset = raw(
    getAssetEncoder().encode({
      assetId: 0,
      kind: 0,
      vault: address(deployment.vaults[0].vault),
      pythAccount: address(pyth.address),
      pythOwner: address(pyth.owner),
      pythFeedId: [...Buffer.from(pyth.reference.feed_id.slice(2), "hex")],
      chainlinkAccount: address(chainlink.address),
      chainlinkOwner: address(chainlink.owner),
      tape: address(deployment.assets[0].tape),
      volatilityBps: 8000,
      bump: 255,
    })
  );
  const tape = Buffer.alloc(32786);
  tape.set(
    getPriceTapeEncoder().encode({
      assetId: 0,
      head: 0,
      count: 0,
      lastTsPyth: 0,
      lastTsChainlink: 0,
      lastTsDemo: 0,
    })
  );
  const clock = Buffer.alloc(40);
  clock.writeBigInt64LE(1796259400n, 32);
  const cover = raw(
    getCoverEncoder().encode({
      owner: keeper.address,
      assetId: 0,
      vault: address(deployment.vaults[0].vault),
      side: 0,
      limit: 6000000000n,
      payout: 10000000n,
      premium: 100000n,
      startTs: 1796259500n,
      expiryTs: 1796260000n,
      state: 0,
      demoWickSimulated: false,
      bump: 255,
    })
  );
  const wires: string[] = [];
  const sample = vi.fn(() => 4000);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url, init) => {
      const request = JSON.parse(init.body);
      let result: unknown;
      switch (request.method) {
        case "getMultipleAccounts":
          result = {
            context: { slot: 1 },
            value:
              request.params[0].length === 1
                ? [asset]
                : [
                    raw(tape),
                    raw(Buffer.from(pyth.data_base64, "base64"), pyth.owner),
                    raw(Buffer.from(chainlink.data_base64, "base64"), chainlink.owner),
                    raw(clock),
                  ],
          };
          break;
        case "getProgramAccounts":
          expect(request.params[1].filters).toEqual([
            { memcmp: { offset: 0, bytes: "Bg==", encoding: "base64" } },
          ]);
          result = [{ pubkey: keeper.address, account: cover }];
          break;
        case "getLatestBlockhash":
          result = {
            context: { slot: 1 },
            value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1000 },
          };
          break;
        case "getSignatureStatuses":
          result = {
            context: { slot: 1 },
            value: [
              {
                err: null,
                confirmationStatus: "confirmed",
                confirmations: 1,
                slot: 1,
                status: { Ok: null },
              },
            ],
          };
          break;
        case "sendTransaction":
          wires.push(request.params[0]);
          if (wires.length === 1)
            return Response.json({
              jsonrpc: "2.0",
              id: request.id,
              error: { code: -32002, message: "NothingNew" },
            });
          result = "1".repeat(64);
          break;
        default:
          throw new Error(`Unexpected RPC ${request.method}`);
      }
      return Response.json({ jsonrpc: "2.0", id: request.id, result });
    })
  );
  const cache = { get: () => undefined, put: () => {} };
  for (let i = 0; i < 2; i++)
    await runTick("http://localhost:8899", keeper, deployment, cache, () => {}, {
      record: sample,
      submitted: () => {},
    });
  expect(sample).toHaveBeenCalledWith(
    expect.objectContaining({ assetId: 0 }),
    expect.any(Number),
    1796259400
  );
  expect(wires).toHaveLength(4);
  const transaction = getTransactionDecoder().decode(Buffer.from(wires[2], "base64"));
  const message = getCompiledTransactionMessageDecoder().decode(transaction.messageBytes);
  if (message.version !== 0) throw new Error("Expected Surfpool v0 transaction");
  expect(Array.from(message.instructions[0].data!)).toEqual([12]);
  expect(message.staticAccounts[0]).toBe(keeper.address);
  const update = getCompiledTransactionMessageDecoder().decode(
    getTransactionDecoder().decode(Buffer.from(wires[3], "base64")).messageBytes
  );
  if (update.version !== 0) throw new Error("Expected Surfpool v0 transaction");
  expect(Array.from(update.instructions[0].data!)).toEqual([7, 160, 15]);
  expect(update.staticAccounts).toContain(deployment.assets[0].asset);
  expect(update.staticAccounts).toContain(deployment.config);
});
