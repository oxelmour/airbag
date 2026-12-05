import { afterEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  generateKeyPairSigner,
  getTransactionDecoder,
  getCompiledTransactionMessageDecoder,
  address,
  getBase58Decoder,
} from "@solana/kit";
import {
  getAssetEncoder,
  getCoverEncoder,
  getPriceTapeEncoder,
  getSetDemoPriceInstructionDataDecoder,
  localnetDeployment,
  findCoverPda,
  getBuyCoverInstructionDataEncoder,
} from "@airbag/sdk";
import { runTick } from "./loop.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function demoSnapshot(
  keeperAddress: string,
  extra: {
    covers?: { pubkey: string; data: ArrayLike<number> }[];
    rpc?: Record<string, (params: unknown[]) => unknown>;
  } = {}
) {
  const deployment = {
    ...localnetDeployment,
    keeper: keeperAddress,
    assets: [localnetDeployment.assets[3]],
  };
  const demoAsset = getAssetEncoder().encode({
    assetId: 3,
    kind: 1,
    vault: address(deployment.vaults[1].vault),
    pythAccount: address(deployment.program),
    pythOwner: address(deployment.program),
    pythFeedId: Array(32).fill(0),
    chainlinkAccount: address(deployment.program),
    chainlinkOwner: address(deployment.program),
    tape: address(deployment.assets[0].tape),
    volatilityBps: 8000,
    bump: 255,
  });
  const tape = Buffer.alloc(32786);
  tape.set(
    getPriceTapeEncoder().encode({
      assetId: 3,
      head: 1,
      count: 1,
      lastTsPyth: 0,
      lastTsChainlink: 0,
      lastTsDemo: 1796259380,
    })
  );
  tape.writeBigUInt64LE(15_000_000_000n, 18);
  tape.writeUInt32LE(1796259380, 26);
  tape.writeUInt8(2, 30);
  const clock = Buffer.alloc(40);
  clock.writeBigInt64LE(1796259400n, 32);
  const raw = (bytes: ArrayLike<number>, owner = deployment.program) => ({
    data: [Buffer.from(bytes).toString("base64"), "base64"],
    owner,
    lamports: 1000000,
    executable: false,
    rentEpoch: 0,
    space: bytes.length,
  });
  const wires: string[] = [];
  const calls: { url: string; method: string }[] = [];
  vi.spyOn(Math, "random").mockReturnValue(1);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, init) => {
      const request = JSON.parse(init.body);
      calls.push({ url: String(url), method: request.method });
      let result: unknown;
      const handler = extra.rpc?.[request.method];
      if (handler)
        return Response.json({ jsonrpc: "2.0", id: request.id, result: handler(request.params) });
      switch (request.method) {
        case "getMultipleAccounts":
          result = {
            context: { slot: 1 },
            value:
              request.params[0].length === 1
                ? [raw(demoAsset)]
                : [raw(tape), raw(clock, "SysvarC1ock11111111111111111111111111111111")],
          };
          break;
        case "getProgramAccounts":
          result = (extra.covers ?? []).map(({ pubkey, data }) => ({ pubkey, account: raw(data) }));
          break;
        case "getLatestBlockhash":
          result = {
            context: { slot: 1 },
            value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1000 },
          };
          break;
        case "sendTransaction":
          wires.push(request.params[0]);
          result = "1".repeat(64);
          break;
        default:
          throw new Error(`Unexpected RPC ${request.method}`);
      }
      return Response.json({ jsonrpc: "2.0", id: request.id, result });
    })
  );
  return { deployment, wires, calls };
}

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
            // base58 "7" is the Cover discriminator (6); the production RPC never answers base64 memcmp filters.
            { memcmp: { offset: 0, bytes: "7", encoding: "base58" } },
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
    await runTick("http://localhost:8899", keeper, undefined, deployment, cache, () => {}, {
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

it("signs DEMO price steps with the demo authority and keeps the keeper as fee payer", async () => {
  const keeper = await generateKeyPairSigner();
  const demoAuthority = await generateKeyPairSigner();
  const { deployment, wires } = demoSnapshot(keeper.address);
  await runTick(
    "http://localhost:8899",
    keeper,
    demoAuthority,
    deployment,
    { get: () => undefined, put: () => {} },
    () => {}
  );
  expect(wires).toHaveLength(1);
  const transaction = getTransactionDecoder().decode(Buffer.from(wires[0], "base64"));
  const message = getCompiledTransactionMessageDecoder().decode(transaction.messageBytes);
  if (message.version !== 0) throw new Error("Expected Surfpool v0 transaction");
  expect(message.staticAccounts.slice(0, 2)).toEqual([keeper.address, demoAuthority.address]);
  expect(message.instructions).toHaveLength(1);
  expect(getSetDemoPriceInstructionDataDecoder().decode(message.instructions[0].data!).price).toBe(
    15_022_500_000n
  );
});

it("skips DEMO price steps without an authority signer", async () => {
  const keeper = await generateKeyPairSigner();
  const { deployment, wires } = demoSnapshot(keeper.address);
  await expect(
    runTick(
      "http://localhost:8899",
      keeper,
      undefined,
      deployment,
      { get: () => undefined, put: () => {} },
      () => {}
    )
  ).resolves.toBeUndefined();
  expect(wires).toHaveLength(0);
});

it("recovers the purchase nonce from the history RPC and triggers on the main RPC", async () => {
  const keeper = await generateKeyPairSigner();
  const owner = (await generateKeyPairSigner()).address;
  const [cover] = await findCoverPda({ owner, nonce: 7n });
  const purchase = "5".repeat(88);
  const { deployment, wires, calls } = demoSnapshot(keeper.address, {
    covers: [
      {
        pubkey: cover,
        data: getCoverEncoder().encode({
          owner,
          assetId: 3,
          vault: address(localnetDeployment.vaults[1].vault),
          side: 0,
          limit: 15_100_000_000n,
          payout: 60_000_000n,
          premium: 100_000n,
          startTs: 1796259300n,
          expiryTs: 1796259500n,
          state: 0,
          demoWickSimulated: true,
          bump: 255,
        }),
      },
    ],
    rpc: {
      getSignaturesForAddress: ([key, { before }]: any) =>
        key === cover && !before
          ? [{ signature: purchase, slot: 1, err: null, memo: null, blockTime: 1 }]
          : [],
      getTransaction: () => ({
        slot: 1,
        blockTime: 1,
        transaction: {
          signatures: [purchase],
          message: {
            accountKeys: [deployment.program, owner, owner, owner, cover],
            header: {
              numRequiredSignatures: 1,
              numReadonlySignedAccounts: 0,
              numReadonlyUnsignedAccounts: 1,
            },
            instructions: [
              {
                programIdIndex: 0,
                accounts: [1, 2, 3, 3, 4],
                data: getBase58Decoder().decode(
                  getBuyCoverInstructionDataEncoder().encode({
                    nonce: 7n,
                    side: 0,
                    limit: 15_100_000_000n,
                    windowSecs: 200n,
                    payout: 60_000_000n,
                    maxPremium: 1_000_000n,
                  })
                ),
              },
            ],
            recentBlockhash: "1".repeat(32),
          },
        },
        meta: { err: null, fee: 0, preBalances: [], postBalances: [], innerInstructions: [] },
      }),
    },
  });
  const put = vi.fn();
  await runTick(
    "http://main.test",
    keeper,
    undefined,
    deployment,
    { get: () => undefined, put },
    () => {},
    undefined,
    "http://history.test"
  );
  const history = ["getSignaturesForAddress", "getTransaction"];
  expect(calls.filter((c) => history.includes(c.method)).map((c) => c.url)).toEqual([
    "http://history.test",
    "http://history.test",
  ]);
  expect(
    calls.filter((c) => !history.includes(c.method)).every((c) => c.url === "http://main.test")
  ).toBe(true);
  expect(put).toHaveBeenCalledWith(cover, "7");
  expect(wires).toHaveLength(1);
});
