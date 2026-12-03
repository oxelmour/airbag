import { describe, expect, it } from "vitest";

import btcMarket from "./fixtures/phoenix-market-btc.json";
import dogeMarket from "./fixtures/phoenix-market-doge.json";
import solMarket from "./fixtures/phoenix-market-sol.json";
import fixture from "./fixtures/phoenix-trader-state.json";
import {
  PHOENIX_LIQ_PRICE_SOURCE,
  PHOENIX_MARKET_URL,
  PHOENIX_TRADER_STATE_URL,
  PHOENIX_WALLET_HINT,
  fetchPhoenixPositions,
} from "./index.js";

const WALLET = "11111111111111111111111111111111";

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
    if (url === `${PHOENIX_MARKET_URL}/SOL`) return jsonResponse(solMarket);
    if (url === `${PHOENIX_MARKET_URL}/BTC`) return jsonResponse(btcMarket);
    if (url === `${PHOENIX_MARKET_URL}/DOGE`) return jsonResponse(dogeMarket);
    throw new Error(`Unexpected URL: ${url}`);
  };
}

describe("fetchPhoenixPositions with documented response fixtures", () => {
  it("maps positions across cross and isolated subaccounts, fetching lots metadata once per symbol", async () => {
    const requests: string[] = [];
    const result = await fetchPhoenixPositions(WALLET, { fetch: recordedFetch(requests) });

    expect(requests).toEqual([
      `${PHOENIX_TRADER_STATE_URL}/${WALLET}`,
      `${PHOENIX_MARKET_URL}/SOL`,
      `${PHOENIX_MARKET_URL}/BTC`,
      `${PHOENIX_MARKET_URL}/DOGE`,
    ]);
    expect(PHOENIX_LIQ_PRICE_SOURCE).toBe("Phoenix mark price (median of three)");
    expect(result).toEqual({
      venue: "phoenix",
      positions: [
        {
          venue: "phoenix",
          asset: "SOL",
          side: "long",
          size: 2500,
          entry: 100,
          margin: 0,
          liqPrice: 75,
          marginMode: "cross",
          liqPriceSource: PHOENIX_LIQ_PRICE_SOURCE,
          covered: true,
        },
        {
          venue: "phoenix",
          asset: "SOL",
          side: "short",
          size: 330,
          entry: 110,
          margin: 0,
          liqPrice: 75,
          marginMode: "cross",
          liqPriceSource: PHOENIX_LIQ_PRICE_SOURCE,
          covered: true,
        },
        {
          venue: "phoenix",
          asset: "BTC",
          side: "short",
          size: 600,
          entry: 50000,
          margin: 0,
          liqPrice: 57000,
          marginMode: "isolated",
          liqPriceSource: PHOENIX_LIQ_PRICE_SOURCE,
          covered: true,
        },
        {
          venue: "phoenix",
          asset: "DOGE",
          side: "long",
          size: 800,
          entry: 0.4,
          margin: 0,
          liqPrice: 0,
          marginMode: "isolated",
          liqPriceSource: PHOENIX_LIQ_PRICE_SOURCE,
          covered: false,
        },
      ],
    });
  });

  it("exposes the email and Google wallet hint through the SDK entrypoint", () => {
    expect(PHOENIX_WALLET_HINT).toContain("wallet Phoenix created for them");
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
      fetch: async () => jsonResponse({ snapshot: { subaccounts: [] }, margin: { positions: [] } }),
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
