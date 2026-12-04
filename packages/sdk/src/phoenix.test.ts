import { describe, expect, it } from "vitest";

import markets from "./fixtures/phoenix-markets.json";
import provenance from "./fixtures/phoenix-provenance.json";
import fixture from "./fixtures/phoenix-trader-state.json";
import {
  PHOENIX_LIQ_PRICE_SOURCE,
  PHOENIX_MARKET_URL,
  PHOENIX_TRADER_STATE_URL,
  PHOENIX_WALLET_HINT,
  fetchPhoenixPositions,
} from "./index.js";

const WALLET = fixture.authority;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function recordedFetch(requests: string[] = []): typeof fetch {
  return async (input) => {
    const url = input.toString();
    requests.push(url);
    if (url === `${PHOENIX_TRADER_STATE_URL}/${WALLET}`) return jsonResponse(fixture);
    const market = markets.find((market) => url === `${PHOENIX_MARKET_URL}/${market.symbol}`);
    if (market) return jsonResponse(market);
    throw new Error(`Unexpected URL: ${url}`);
  };
}

describe("fetchPhoenixPositions with documented response fixtures", () => {
  it("maps positions across cross and isolated subaccounts, fetching lots metadata once per symbol", async () => {
    const requests: string[] = [];
    const result = await fetchPhoenixPositions(WALLET, { fetch: recordedFetch(requests) });

    expect(new Set(requests).size).toBe(requests.length);
    expect(requests[0]).toBe(`${PHOENIX_TRADER_STATE_URL}/${WALLET}`);
    expect(provenance).toHaveProperty("capturedAt");
    if (!("positions" in result)) throw new Error(result.error);
    expect(result.positions).toHaveLength(110);
    expect(result.positions).toContainEqual({
      venue: "phoenix",
      asset: "SOL",
      side: "short",
      size: expect.closeTo(0.6443, 8),
      entry: 64.43,
      margin: null,
      liqPrice: 7648.85,
      marginMode: "cross",
      liqPriceSource: PHOENIX_LIQ_PRICE_SOURCE,
      covered: true,
    });
    expect(result.positions).toContainEqual({
      venue: "phoenix",
      asset: "ORE",
      side: "long",
      size: expect.closeTo(1.41267, 8),
      entry: 67.27,
      margin: 1.263903,
      liqPrice: 8.5,
      marginMode: "isolated",
      liqPriceSource: PHOENIX_LIQ_PRICE_SOURCE,
      covered: false,
    });
    expect(
      result.positions
        .filter((position) => position.marginMode === "cross")
        .every((position) => position.margin === null)
    ).toBe(true);
  });
  it("exposes the email and Google wallet hint through the SDK entrypoint", () => {
    expect(PHOENIX_WALLET_HINT).toContain("wallet Phoenix created for them");
  });

  it("uses explicit subaccount indices and leaves absent collateral unknown", async () => {
    const isolated = { ...fixture.snapshot.subaccounts[1], collateral: undefined };
    const result = await fetchPhoenixPositions(WALLET, {
      fetch: async (input) =>
        input.toString().includes("/trader/state/")
          ? jsonResponse({ ...fixture, snapshot: { ...fixture.snapshot, subaccounts: [isolated] } })
          : recordedFetch()(input),
    });
    expect(result).toEqual({
      venue: "phoenix",
      positions: [
        expect.objectContaining({
          asset: "ORE",
          margin: null,
          marginMode: "isolated",
        }),
      ],
    });
  });

  it("does not report zero margin for isolated positions backed by native SOL", async () => {
    const isolated = {
      ...fixture.snapshot.subaccounts[1],
      collateral: "0",
      spotCollaterals: [
        {
          assetIndex: 4294901760,
          symbol: "SOL",
          balance: "1000000000",
          decimals: 9,
          maxBalance: "1000000000000",
        },
      ],
    };
    const result = await fetchPhoenixPositions(WALLET, {
      fetch: async (input) =>
        input.toString().includes("/trader/state/")
          ? jsonResponse({ ...fixture, snapshot: { ...fixture.snapshot, subaccounts: [isolated] } })
          : recordedFetch()(input),
    });

    expect(result).toEqual({
      venue: "phoenix",
      positions: [expect.objectContaining({ margin: null, marginMode: "isolated" })],
    });
  });

  it("does not understate mixed quote and native SOL collateral", async () => {
    const isolated = {
      ...fixture.snapshot.subaccounts[1],
      collateral: "2500000",
      spotCollaterals: [
        {
          assetIndex: 4294901760,
          symbol: "SOL",
          balance: "1000000000",
          decimals: 9,
          maxBalance: "1000000000000",
        },
      ],
    };
    const result = await fetchPhoenixPositions(WALLET, {
      fetch: async (input) =>
        input.toString().includes("/trader/state/")
          ? jsonResponse({ ...fixture, snapshot: { ...fixture.snapshot, subaccounts: [isolated] } })
          : recordedFetch()(input),
    });

    expect(result).toEqual({
      venue: "phoenix",
      positions: [expect.objectContaining({ margin: null, marginMode: "isolated" })],
    });
  });

  it("returns an error entry when the state request fails", async () => {
    const result = await fetchPhoenixPositions(WALLET, {
      fetch: async () => jsonResponse({ error: "unavailable" }, 503),
    });
    expect(result).toEqual({
      venue: "phoenix",
      error: expect.stringContaining("HTTP 503"),
    });
  });

  it("returns an error entry when market metadata is invalid", async () => {
    const result = await fetchPhoenixPositions(WALLET, {
      fetch: async (input) =>
        input.toString().includes("/trader/state/")
          ? jsonResponse(fixture)
          : jsonResponse({ baseLotsDecimals: "two" }),
    });
    expect(result).toEqual({
      venue: "phoenix",
      error: expect.stringContaining("market response failed validation"),
    });
  });

  it("returns an error entry for a malformed state response", async () => {
    const result = await fetchPhoenixPositions(WALLET, {
      fetch: async () => jsonResponse({ snapshot: { subaccounts: "invalid" } }),
    });
    expect(result).toEqual({
      venue: "phoenix",
      error: expect.stringContaining("state response failed validation"),
    });
  });

  it("times out and returns an error entry without throwing", async () => {
    const result = await fetchPhoenixPositions(WALLET, {
      fetch: async () => new Promise<Response>(() => {}),
      timeoutMs: 10,
    });
    expect(result).toEqual({
      venue: "phoenix",
      error: expect.stringContaining("timed out after 10ms"),
    });
  });

  it("returns an error entry for an empty wallet without requesting data", async () => {
    const requests: string[] = [];
    const result = await fetchPhoenixPositions("  ", { fetch: recordedFetch(requests) });
    expect(result).toEqual({ venue: "phoenix", error: "wallet address is empty" });
    expect(requests).toEqual([]);
  });
});
