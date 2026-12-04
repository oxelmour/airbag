import { describe, expect, it, vi } from "vitest";

import fixture from "./fixtures/jupiter-positions.json";
import { JUPITER_LIQ_PRICE_SOURCE, fetchJupiterPositions } from "./positions.js";

// The fixture is the sample response published in Jupiter's official
// Perps API specification (https://perps-api.jup.ag/v1/docs, /positions),
// recorded 2026-12-03. The empty response below was recorded live from
// GET https://perps-api.jup.ag/v2/positions?walletAddress=11111111111111111111111111111111
// on the same day: {"dataList":[],"count":0}.
const WALLET = "11111111111111111111111111111111";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("fetchJupiterPositions with the recorded fixture", () => {
  it.each([
    ["sizeUsd", "0"],
    ["sizeUsd", "-1"],
    ["entryPriceUsd", "0"],
    ["entryPriceUsd", "-1"],
    ["liquidationPriceUsd", "0"],
    ["liquidationPriceUsd", "-1"],
    ["collateralUsd", "-1"],
  ])("returns an error entry for %s=%s", async (field, value) => {
    const result = await fetchJupiterPositions(WALLET, {
      fetch: async () => jsonResponse({ dataList: [{ ...fixture.dataList[0], [field]: value }] }),
    });
    expect(result).toEqual({
      venue: "jupiter",
      error: expect.stringContaining("failed validation"),
    });
  });
  it("times out a stalled body and aborts the request", async () => {
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | null | undefined;
      const pending = fetchJupiterPositions(WALLET, {
        timeoutMs: 10,
        fetch: async (_input, init) => {
          signal = init?.signal;
          return new Response(new ReadableStream({ start() {} }));
        },
      });
      await vi.advanceTimersByTimeAsync(10);
      expect(await Promise.race([pending, Promise.resolve("body still pending")])).toEqual({
        venue: "jupiter",
        error: expect.stringContaining("timed out after 10ms"),
      });
      expect(signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
  it("maps the recorded real response to the shared position shape", async () => {
    let requestedUrl = "";
    const fetchFn = async (input: string | URL | Request) => {
      requestedUrl = input.toString();
      return jsonResponse(fixture);
    };
    const result = await fetchJupiterPositions(WALLET, { fetch: fetchFn });
    expect(new URL(requestedUrl).searchParams.get("walletAddress")).toBe(WALLET);
    expect(result).toEqual({
      venue: "jupiter",
      positions: [
        {
          venue: "jupiter",
          asset: "SOL",
          side: "long",
          size: 1234.5678,
          entry: 123.45,
          margin: 250,
          liqPrice: 113.45,
          marginMode: "isolated",
          liqPriceSource: JUPITER_LIQ_PRICE_SOURCE,
          covered: true,
        },
      ],
    });
  });

  it("maps a live-recorded empty response to no positions", async () => {
    const result = await fetchJupiterPositions(WALLET, {
      fetch: async () => jsonResponse({ dataList: [], count: 0 }),
    });
    expect(result).toEqual({ venue: "jupiter", positions: [] });
  });

  it("maps a short BTC position and marks it covered", async () => {
    const body = {
      dataList: [{ ...fixture.dataList[0], asset: "BTC", side: "short" }],
      count: 1,
    };
    const result = await fetchJupiterPositions(WALLET, {
      fetch: async () => jsonResponse(body),
    });
    expect(result).toEqual({
      venue: "jupiter",
      positions: [expect.objectContaining({ asset: "BTC", side: "short", covered: true })],
    });
  });

  it("keeps an uncovered asset with covered=false", async () => {
    const body = {
      dataList: [{ ...fixture.dataList[0], asset: "BONK" }],
      count: 1,
    };
    const result = await fetchJupiterPositions(WALLET, {
      fetch: async () => jsonResponse(body),
    });
    expect(result).toEqual({
      venue: "jupiter",
      positions: [expect.objectContaining({ asset: "BONK", covered: false })],
    });
  });

  it("ignores unknown fields in the response", async () => {
    const body = {
      dataList: [{ ...fixture.dataList[0], someFutureField: { nested: true } }],
      count: 1,
    };
    const result = await fetchJupiterPositions(WALLET, {
      fetch: async () => jsonResponse(body),
    });
    expect(result).toEqual({
      venue: "jupiter",
      positions: [expect.objectContaining({ asset: "SOL" })],
    });
  });

  it("returns an error entry on timeout and never throws", async () => {
    const hanging = () => new Promise<Response>(() => {});
    const result = await fetchJupiterPositions(WALLET, {
      fetch: hanging,
      timeoutMs: 10,
    });
    expect(result).toEqual({
      venue: "jupiter",
      error: expect.stringContaining("timed out"),
    });
  });

  it("returns an error entry on a malformed response and never throws", async () => {
    const result = await fetchJupiterPositions(WALLET, {
      fetch: async () => jsonResponse({ dataList: "not-an-array" }),
    });
    expect(result).toEqual({
      venue: "jupiter",
      error: expect.stringContaining("failed validation"),
    });
  });

  it("returns an error entry on a non-200 response and never throws", async () => {
    const result = await fetchJupiterPositions(WALLET, {
      fetch: async () => jsonResponse({ error: "boom" }, 500),
    });
    expect(result).toEqual({
      venue: "jupiter",
      error: "Jupiter responded with HTTP 500",
    });
  });

  it("returns an error entry on a network failure and never throws", async () => {
    const result = await fetchJupiterPositions(WALLET, {
      fetch: async () => {
        throw new Error("network down");
      },
    });
    expect(result).toEqual({
      venue: "jupiter",
      error: "Jupiter request failed: network down",
    });
  });

  it("returns an error entry for an empty wallet and never throws", async () => {
    const result = await fetchJupiterPositions("  ", {
      fetch: async () => jsonResponse(fixture),
    });
    expect(result).toEqual({
      venue: "jupiter",
      error: "wallet address is empty",
    });
  });
});
