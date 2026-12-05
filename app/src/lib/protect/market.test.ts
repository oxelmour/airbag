import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AIRBAG_PROGRAM_ADDRESS,
  findAssetPda,
  findConfigPda,
  findPriceTapePda,
  findVaultPda,
  getAssetEncoder,
  getConfigEncoder,
  getPriceTapeEncoder,
  getVaultEncoder,
  localnetDeployment,
} from "@airbag/sdk";
import { address, getAddressEncoder } from "@solana/kit";
import pythSol from "../../../../programs/airbag/tests/fixtures/pyth-sol.json";
import pythBtc from "../../../../programs/airbag/tests/fixtures/pyth-btc.json";
import pythEth from "../../../../programs/airbag/tests/fixtures/pyth-eth.json";
import chainlinkSol from "../../../../programs/airbag/tests/fixtures/chainlink-sol.json";
import chainlinkBtc from "../../../../programs/airbag/tests/fixtures/chainlink-btc.json";
import chainlinkEth from "../../../../programs/airbag/tests/fixtures/chainlink-eth.json";
import { DEFAULT_PARAMETERS, previewProtection } from "./quote";
import {
  MARKETS,
  freshPrice,
  pollMarket,
  readMarket,
  readLandingMarkets,
  type Market,
} from "./market";

const NOW = 1_796_313_600;
const key = address("11111111111111111111111111111111");
function account(data: ArrayLike<number>, owner: string = AIRBAG_PROGRAM_ADDRESS) {
  return { owner, data: [Buffer.from(data).toString("base64"), "base64"], executable: false };
}
function oracle(
  fixture: typeof pythSol | typeof chainlinkSol,
  timestamp: number,
  price: bigint = 15_000_000_000n
) {
  const data = Buffer.from(fixture.data_base64, "base64");
  data.writeBigInt64LE(BigInt(timestamp), fixture.oracle === "pyth" ? 93 : 208);
  if (fixture.oracle === "pyth") data.writeBigInt64LE(price, 73);
  else {
    data.writeBigUInt64LE(price, 216);
    data.writeBigInt64LE(0n, 224);
  }
  return account(data, fixture.owner);
}

async function mockMarket(market: Market = "SOL") {
  const definition = MARKETS[market];
  const [[configPda, configBump], [assetPda, assetBump], [vaultPda, vaultBump], [tapePda]] =
    await Promise.all([
      findConfigPda(),
      findAssetPda({ assetId: definition.id }),
      findVaultPda({ vaultId: market === "DEMO-SOL" ? 1 : 0 }),
      findPriceTapePda({ assetId: definition.id }),
    ]);
  const fixtures =
    market === "BTC"
      ? [pythBtc, chainlinkBtc]
      : market === "ETH"
        ? [pythEth, chainlinkEth]
        : [pythSol, chainlinkSol];
  const map = new Map<string, ReturnType<typeof account> | null>();
  map.set(
    configPda,
    account(
      getConfigEncoder().encode({
        admin: key,
        keeper: key,
        demoAuthority: key,
        paused: false,
        premiumMarginBps: 3_000,
        exposureCapBps: 2_500,
        volMinBps: 4_000,
        volMaxBps: 20_000,
        maxStalenessSecs: 120n,
        activationDelaySecs: 120n,
        minDistanceBps: 100,
        minPremium: 100_000n,
        maxPayout: 1_000_000_000n,
        minWindowSecs: 900n,
        maxWindowSecs: 604_800n,
        demoWindowSecs: 300n,
        bump: configBump,
      })
    )
  );
  map.set(
    assetPda,
    account(
      getAssetEncoder().encode({
        assetId: definition.id,
        kind: market === "DEMO-SOL" ? 1 : 0,
        vault: vaultPda,
        pythAccount: address(fixtures[0].address),
        pythOwner: address(fixtures[0].owner),
        pythFeedId: Array.from(Buffer.from(pythSol.reference.feed_id.slice(2), "hex")),
        chainlinkAccount: address(fixtures[1].address),
        chainlinkOwner: address(fixtures[1].owner),
        tape: tapePda,
        volatilityBps: 12_000,
        bump: assetBump,
      })
    )
  );
  // Override the feed ID for BTC / ETH with the real captured fixture identity.
  if (market === "BTC" || market === "ETH") {
    const asset = Buffer.from(map.get(assetPda)!.data[0], "base64");
    asset.set(
      Buffer.from((market === "BTC" ? pythBtc : pythEth).reference.feed_id.slice(2), "hex"),
      99
    );
    map.set(assetPda, account(asset));
  }
  map.set(
    vaultPda,
    account(
      getVaultEncoder().encode({
        vaultId: market === "DEMO-SOL" ? 1 : 0,
        mint: address(localnetDeployment.mint),
        tokenAccount: address(pythSol.address),
        totalShares: 100_000n,
        locked: 100_000_000n,
        lockedByAssetSide: Array.from({ length: 4 }, () => [50_000_000n, 0n]),
        bump: vaultBump,
      })
    )
  );
  const custody = new Uint8Array(165);
  custody.set(getAddressEncoder().encode(address(localnetDeployment.mint)), 0);
  custody.set(getAddressEncoder().encode(vaultPda), 32);
  new DataView(custody.buffer).setBigUint64(64, 100_000_000_000n, true);
  // Custody needs a unique address, not one of the oracle accounts.
  const vaultData = Buffer.from(map.get(vaultPda)!.data[0], "base64");
  vaultData.set(getAddressEncoder().encode(key), 34);
  map.set(vaultPda, account(vaultData));
  map.set(key, account(custody, "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"));
  map.set(fixtures[0].address, oracle(fixtures[0], NOW - 3));
  map.set(fixtures[1].address, oracle(fixtures[1], NOW - 2));
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    expect(body.method).toBe("getMultipleAccounts");
    return Response.json({
      jsonrpc: "2.0",
      id: 1,
      result: { value: body.params[0].map((a: string) => map.get(a) ?? null) },
    });
  });
  return { fetcher, map, configPda, assetPda, vaultPda, tapePda };
}

afterEach(() => vi.useRealTimers());

describe("Protect RPC reads", () => {
  it("reads six landing feeds, four assets, config and the demo tape in one RPC request", async () => {
    const mocks = await Promise.all((["SOL", "BTC", "ETH", "DEMO-SOL"] as const).map(mockMarket));
    const map = new Map(mocks.flatMap((mock) => [...mock.map]));
    const tape = new Uint8Array(18 + 2048 * 16);
    tape.set(
      getPriceTapeEncoder().encode({
        assetId: 3,
        head: 1,
        count: 1,
        lastTsPyth: 0,
        lastTsChainlink: 0,
        lastTsDemo: NOW - 1,
      })
    );
    const view = new DataView(tape.buffer);
    view.setBigUint64(18, 5700000000n, true);
    view.setUint32(26, NOW - 1, true);
    tape[30] = 2;
    map.set(mocks[3].tapePda, account(tape));
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      expect(url).toBe("/api/rpc");
      const body = JSON.parse(String(init?.body));
      expect(body.method).toBe("getMultipleAccounts");
      expect(body.params[0]).toHaveLength(12);
      return Response.json({
        result: { value: body.params[0].map((a: string) => map.get(a) ?? null) },
      });
    });
    const result = await readLandingMarkets(fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    for (const market of ["SOL", "BTC", "ETH"] as const) {
      expect(result[market].prices.some((p) => p.source === "Chainlink")).toBe(true);
      expect(result[market].parameters.volBps).toBe(12000);
      expect(result[market].volatilityOnChain).toBe(true);
    }
    expect(result["DEMO-SOL"].prices).toEqual([
      { source: "Demo tape", value: 5700000000n, publishTime: NOW - 1 },
    ]);
  });
  it.each(["SOL", "BTC", "ETH"] as const)(
    "reads %s oracle fixtures and generated Asset/Config data through the proxy",
    async (market) => {
      const { fetcher } = await mockMarket(market);
      const result = await readMarket(market, fetcher);
      expect(result.prices).toHaveLength(2);
      expect(result.prices.map((p) => p.value)).toEqual([15_000_000_000n, 15_000_000_000n]);
      expect(result.parameters).toMatchObject({ volBps: 12_000, marginBps: 3_000 });
      expect(result.volatilityOnChain && result.configOnChain).toBe(true);
      expect(result.capacity?.vaultValue).toBe(100_000_000_000n);
      expect(result.purchase?.asset.assetId).toBe(MARKETS[market].id);
      expect(result.purchase?.vault.vaultId).toBe(0);
      expect(fetcher.mock.calls.every(([url]) => url === "/api/rpc")).toBe(true);
      const price = freshPrice(result.prices, NOW)!;
      const preview = previewProtection({
        spot: price.value,
        limit: 145,
        side: "long",
        windowSecs: 86_400,
        payout: 60,
        margin: 100,
        isDemo: false,
        parameters: result.parameters,
      });
      expect(preview.errors).toEqual([]);
      expect(preview.quote!.premium).toBeGreaterThan(100_000n);
    }
  );

  it("falls back to documented defaults and verified feeds if Asset and Config are absent", async () => {
    const { fetcher, map, configPda, assetPda } = await mockMarket();
    map.set(configPda, null);
    map.set(assetPda, null);
    const result = await readMarket("SOL", fetcher);
    expect(result.parameters).toEqual(DEFAULT_PARAMETERS);
    expect(result.configOnChain || result.volatilityOnChain).toBe(false);
    expect(result.prices).toHaveLength(2);
    expect(result.purchase).toBeUndefined();
  });

  it("rejects wrong owners, discriminators, feed identities and truncated oracle bytes independently", async () => {
    const { fetcher, map } = await mockMarket();
    for (const corrupt of [
      { ...oracle(pythSol, NOW), owner: key },
      account(new Uint8Array(134), pythSol.owner),
      account(Buffer.from(pythBtc.data_base64, "base64"), pythSol.owner),
      account(Buffer.from(pythSol.data_base64, "base64").subarray(0, 100), pythSol.owner),
    ]) {
      map.set(pythSol.address, corrupt);
      const result = await readMarket("SOL", fetcher);
      expect(result.prices.map((p) => p.source)).toEqual(["Chainlink"]);
    }
  });

  it("uses defaults when program accounts have an invalid owner or discriminator", async () => {
    const { fetcher, map, configPda, assetPda } = await mockMarket();
    map.set(configPda, { ...map.get(configPda)!, owner: key });
    const asset = Buffer.from(map.get(assetPda)!.data[0], "base64");
    asset[0] = 99;
    map.set(assetPda, account(asset));
    const result = await readMarket("SOL", fetcher);
    expect(result.parameters).toEqual(DEFAULT_PARAMETERS);
    expect(result.prices).toHaveLength(2);
  });

  it("reads the latest DEMO entry across a wrapped ring buffer", async () => {
    const { fetcher, map, tapePda } = await mockMarket("DEMO-SOL");
    const tape = new Uint8Array(18 + 2_048 * 16);
    tape.set(
      getPriceTapeEncoder().encode({
        assetId: 3,
        head: 0,
        count: 2_048,
        lastTsPyth: 0,
        lastTsChainlink: 0,
        lastTsDemo: NOW,
      })
    );
    const offset = 18 + 2_047 * 16;
    const view = new DataView(tape.buffer);
    view.setBigUint64(offset, 15_000_000_000n, true);
    view.setUint32(offset + 8, NOW, true);
    tape[offset + 12] = 2;
    map.set(tapePda, account(tape));
    const result = await readMarket("DEMO-SOL", fetcher);
    expect(result.prices).toEqual([
      { source: "Demo tape", value: 15_000_000_000n, publishTime: NOW },
    ]);
    tape[offset + 12] = 0;
    map.set(tapePda, account(tape));
    expect((await readMarket("DEMO-SOL", fetcher)).prices).toEqual([]);
  });

  it("selects the freshest valid feed, prefers Pyth on ties, and rejects stale / future prices", () => {
    const pyth = { source: "Pyth" as const, value: 15_000_000_000n, publishTime: NOW - 120 };
    const chainlink = {
      source: "Chainlink" as const,
      value: 14_000_000_000n,
      publishTime: NOW - 1,
    };
    expect(freshPrice([pyth, chainlink], NOW)).toEqual(chainlink);
    expect(freshPrice([pyth, { ...chainlink, publishTime: pyth.publishTime }], NOW)).toEqual(pyth);
    expect(freshPrice([pyth], NOW)).toEqual(pyth);
    expect(freshPrice([pyth], NOW + 1)).toBeUndefined();
    expect(freshPrice([{ ...pyth, publishTime: NOW + 1 }], NOW)).toBeUndefined();
  });

  it("rejects failed, malformed and JSON-RPC error responses", async () => {
    for (const response of [
      new Response("", { status: 503 }),
      Response.json({ error: { code: -1 } }),
      Response.json({ result: { value: [] } }),
    ]) {
      await expect(
        readMarket("SOL", vi.fn<typeof fetch>().mockResolvedValue(response))
      ).rejects.toThrow();
    }
  });
});

describe("Protect 5-second polling", () => {
  it("polls, pauses when hidden, resumes immediately, and stops on cleanup", async () => {
    const { fetcher } = await mockMarket();
    vi.useFakeTimers();
    const visibility = Object.assign(new EventTarget(), { hidden: false });
    const onUpdate = vi.fn();
    const onError = vi.fn();
    const stop = pollMarket({ market: "SOL", fetcher, visibility, onUpdate, onError });
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(5_000);
    await vi.waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(2));
    visibility.hidden = true;
    visibility.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(onUpdate).toHaveBeenCalledTimes(2);
    visibility.hidden = false;
    visibility.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(3));
    stop();
    await vi.advanceTimersByTimeAsync(10_000);
    visibility.dispatchEvent(new Event("visibilitychange"));
    expect(onUpdate).toHaveBeenCalledTimes(3);
    expect(onError).not.toHaveBeenCalled();
  });

  it("recovers from a fetch failure on the next tick", async () => {
    const { fetcher } = await mockMarket();
    fetcher.mockRejectedValueOnce(new Error("offline"));
    vi.useFakeTimers();
    const onUpdate = vi.fn();
    const onError = vi.fn();
    const stop = pollMarket({
      market: "SOL",
      fetcher,
      visibility: Object.assign(new EventTarget(), { hidden: false }),
      onUpdate,
      onError,
    });
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(5_000);
    await vi.waitFor(() => expect(onUpdate).toHaveBeenCalledOnce());
    stop();
  });

  it("aborts an old asset request without publishing its result", async () => {
    let resolve!: (value: Response) => void;
    const pending = new Promise<Response>((r) => (resolve = r));
    const fetcher = vi.fn<typeof fetch>().mockReturnValue(pending);
    vi.useFakeTimers();
    const onUpdate = vi.fn();
    const onError = vi.fn();
    const stop = pollMarket({
      market: "SOL",
      fetcher,
      visibility: Object.assign(new EventTarget(), { hidden: false }),
      onUpdate,
      onError,
    });
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    stop();
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
    resolve(Response.json({ result: { value: [null, null, null] } }));
    await vi.advanceTimersByTimeAsync(0);
    expect(onUpdate).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });
});
