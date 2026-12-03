import { describe, expect, it } from "vitest";

import accountFixture from "./fixtures/pacifica-account.json";
import fixture from "./fixtures/pacifica-positions.json";
import {
  PACIFICA_ACCOUNT_URL,
  PACIFICA_LIQ_PRICE_SOURCE,
  PACIFICA_POSITIONS_URL,
  PACIFICA_WALLET_HINT,
  fetchPacificaPositions,
} from "./index.js";

// Offline shapes built from the documented fields, not live API captures.
// Provenance and assumptions are recorded in each JSON fixture's _fixture.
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
    if (url.startsWith(`${PACIFICA_POSITIONS_URL}?`)) return jsonResponse(fixture);
    if (url.startsWith(`${PACIFICA_ACCOUNT_URL}?`)) return jsonResponse(accountFixture);
    throw new Error(`Unexpected URL: ${url}`);
  };
}

describe("fetchPacificaPositions with documented response fixtures", () => {
  it("maps isolated and cross positions to the shared shape with USD notional", async () => {
    const requests: string[] = [];
    const result = await fetchPacificaPositions(WALLET, { fetch: recordedFetch(requests) });
    expect(requests).toEqual([
      `${PACIFICA_POSITIONS_URL}?account=${WALLET}`,
      `${PACIFICA_ACCOUNT_URL}?account=${WALLET}`,
    ]);
    expect(PACIFICA_LIQ_PRICE_SOURCE).toBe("Pacifica mark price (CEX spot index)");
    expect(result).toEqual({
      venue: "pacifica",
      positions: [
        {
          venue: "pacifica",
          asset: "SOL",
          side: "long",
          size: 1500,
          entry: 150,
          margin: 300,
          liqPrice: 121.5,
          marginMode: "isolated",
          liqPriceSource: PACIFICA_LIQ_PRICE_SOURCE,
          covered: true,
        },
        {
          venue: "pacifica",
          asset: "BTC",
          side: "short",
          size: 1900,
          entry: 95000,
          margin: 400,
          liqPrice: 113500.25,
          marginMode: "cross",
          liqPriceSource: PACIFICA_LIQ_PRICE_SOURCE,
          covered: true,
        },
        {
          venue: "pacifica",
          asset: "ETH",
          side: "long",
          size: 4800,
          entry: 3200,
          margin: 600,
          liqPrice: 2700.5,
          marginMode: "cross",
          liqPriceSource: PACIFICA_LIQ_PRICE_SOURCE,
          covered: true,
        },
        {
          venue: "pacifica",
          asset: "DOGE",
          side: "short",
          size: 400,
          entry: 0.4,
          margin: 80,
          liqPrice: 0.475,
          marginMode: "isolated",
          liqPriceSource: PACIFICA_LIQ_PRICE_SOURCE,
          covered: false,
        },
      ],
    });
  });

  it("exposes the main-account visibility hint through the SDK entrypoint", () => {
    expect(PACIFICA_WALLET_HINT).toBe(
      "Only the main Pacifica account is visible without a signature."
    );
  });

  it("does not request account data for isolated positions", async () => {
    const requests: string[] = [];
    const result = await fetchPacificaPositions(WALLET, {
      fetch: async (input) => {
        requests.push(input.toString());
        return jsonResponse({ ...fixture, data: fixture.data.filter((p) => p.isolated) });
      },
    });
    expect(requests).toEqual([`${PACIFICA_POSITIONS_URL}?account=${WALLET}`]);
    expect(result).toEqual({
      venue: "pacifica",
      positions: [
        expect.objectContaining({ asset: "SOL", marginMode: "isolated" }),
        expect.objectContaining({ asset: "DOGE", marginMode: "isolated", covered: false }),
      ],
    });
  });

  it.each([
    ["empty", []],
    ["closed cross", [{ ...fixture.data[1], amount: "0" }]],
  ])("returns no positions for %s responses without requesting account data", async (_, data) => {
    const requests: string[] = [];
    const result = await fetchPacificaPositions(WALLET, {
      fetch: async (input) => {
        requests.push(input.toString());
        return jsonResponse({ success: true, data });
      },
    });
    expect(result).toEqual({ venue: "pacifica", positions: [] });
    expect(requests).toHaveLength(1);
  });

  it("accepts numeric decimals without applying Jupiter's micro-USD scaling", async () => {
    const result = await fetchPacificaPositions(WALLET, {
      fetch: async () =>
        jsonResponse({
          success: true,
          data: [
            {
              ...fixture.data[0],
              amount: 0.5,
              entry_price: 150.25,
              margin: 12.5,
              liquidation_price: 125.75,
            },
          ],
        }),
    });
    expect(result).toEqual({
      venue: "pacifica",
      positions: [
        expect.objectContaining({ size: 75.125, entry: 150.25, margin: 12.5, liqPrice: 125.75 }),
      ],
    });
  });

  it("encodes the wallet as one account query parameter on both endpoints", async () => {
    const requests: string[] = [];
    const wallet = "wallet+/?=& value";
    await fetchPacificaPositions(wallet, { fetch: recordedFetch(requests) });
    expect(requests).toHaveLength(2);
    for (const request of requests) {
      expect([...new URL(request).searchParams]).toEqual([["account", wallet]]);
    }
  });

  it("ignores unknown position and opaque account risk fields", async () => {
    const result = await fetchPacificaPositions(WALLET, {
      fetch: async (input) =>
        jsonResponse(
          input.toString().startsWith(PACIFICA_POSITIONS_URL)
            ? {
                ...fixture,
                data: [{ ...fixture.data[1], futureField: { nested: true } }],
              }
            : { ...accountFixture, data: { futureRiskField: "1000" } }
        ),
    });
    expect(result).toEqual({
      venue: "pacifica",
      positions: [expect.objectContaining({ asset: "BTC", liqPrice: 113500.25 })],
    });
  });

  it.each(["positions", "account"])(
    "returns an error entry for an HTTP failure on %s",
    async (endpoint) => {
      const result = await fetchPacificaPositions(WALLET, {
        fetch: async (input) =>
          input.toString().includes(`/v1/${endpoint}?`)
            ? jsonResponse({ error: "unavailable" }, 503)
            : jsonResponse(fixture),
      });
      expect(result).toEqual({ venue: "pacifica", error: expect.stringContaining("HTTP 503") });
    }
  );

  it.each([
    ["positions", { success: false, data: [] }],
    ["positions", { success: true, data: {} }],
    ["positions", { success: true }],
    ["account", { success: false, data: {} }],
    ["account", { success: true, data: [] }],
    ["account", { success: true, data: null }],
    ["account", { success: true }],
  ])("returns an error entry for an invalid %s envelope: %j", async (endpoint, body) => {
    const result = await fetchPacificaPositions(WALLET, {
      fetch: async (input) =>
        jsonResponse(input.toString().includes(`/v1/${endpoint}?`) ? body : fixture),
    });
    expect(result).toEqual({
      venue: "pacifica",
      error: expect.stringContaining(`${endpoint} response failed validation`),
    });
  });

  it.each([
    { symbol: " " },
    { side: "long" },
    { isolated: "false" },
    { amount: "" },
    { amount: "NaN" },
    { amount: "-1" },
    { amount: null },
    { amount: true },
    { amount: 1e308, entry_price: 1e308 },
    { entry_price: 0 },
    { margin: "Infinity" },
    { liquidation_price: -1 },
    { liquidation_price: undefined },
  ])(
    "rejects malformed position fields instead of returning misleading prices: %j",
    async (fields) => {
      const result = await fetchPacificaPositions(WALLET, {
        fetch: async () => jsonResponse({ ...fixture, data: [{ ...fixture.data[0], ...fields }] }),
      });
      expect(result).toEqual({
        venue: "pacifica",
        error: expect.stringContaining("positions response failed validation"),
      });
    }
  );

  it.each(["positions", "account"])(
    "returns an error entry for a network failure on %s",
    async (endpoint) => {
      const result = await fetchPacificaPositions(WALLET, {
        fetch: async (input) => {
          if (input.toString().includes(`/v1/${endpoint}?`)) throw new Error("network down");
          return jsonResponse(fixture);
        },
      });
      expect(result).toEqual({ venue: "pacifica", error: "Pacifica request failed: network down" });
    }
  );

  it.each(["positions", "account"])(
    "returns an error entry for invalid JSON on %s",
    async (endpoint) => {
      const result = await fetchPacificaPositions(WALLET, {
        fetch: async (input) =>
          input.toString().includes(`/v1/${endpoint}?`)
            ? new Response("not JSON")
            : jsonResponse(fixture),
      });
      expect(result).toEqual({
        venue: "pacifica",
        error: expect.stringContaining("Pacifica request failed:"),
      });
    }
  );

  it.each([
    ["positions", "request"],
    ["account", "request"],
    ["positions", "body"],
    ["account", "body"],
  ])(
    "times out a hanging %s %s and aborts even when fetch ignores the signal",
    async (endpoint, stage) => {
      const signals: AbortSignal[] = [];
      const result = await fetchPacificaPositions(WALLET, {
        timeoutMs: 10,
        fetch: async (input, init) => {
          if (init?.signal) signals.push(init.signal);
          if (!input.toString().includes(`/v1/${endpoint}?`)) return jsonResponse(fixture);
          if (stage === "request") return new Promise<Response>(() => {});
          const response = jsonResponse(fixture);
          response.json = () => new Promise(() => {});
          return response;
        },
      });
      expect(result).toEqual({
        venue: "pacifica",
        error: "Pacifica request failed: timed out after 10ms",
      });
      expect(signals.length).toBeGreaterThan(0);
      expect(signals.every((signal) => signal.aborted)).toBe(true);
    }
  );

  it("returns an error entry for an empty wallet without making requests", async () => {
    const requests: string[] = [];
    const result = await fetchPacificaPositions("  ", { fetch: recordedFetch(requests) });
    expect(result).toEqual({ venue: "pacifica", error: "wallet address is empty" });
    expect(requests).toEqual([]);
  });
});
