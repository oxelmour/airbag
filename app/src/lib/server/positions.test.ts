import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Position } from "@airbag/sdk";
import { fetchJupiterPositions, fetchPacificaPositions, fetchPhoenixPositions } from "@airbag/sdk";
import { GET } from "../../routes/api/positions/+server.js";

vi.mock("@airbag/sdk", () => ({
  fetchJupiterPositions: vi.fn(),
  fetchPacificaPositions: vi.fn(),
  fetchPhoenixPositions: vi.fn(),
}));

const WALLET = "11111111111111111111111111111111";
const OTHER_WALLET = "11111111111111111111111111111112";
const jupiterPosition: Position = {
  venue: "jupiter",
  asset: "SOL",
  side: "long",
  size: 1_000,
  entry: 150,
  margin: 100,
  liqPrice: 140,
  marginMode: "isolated",
  liqPriceSource: "Jupiter oracle",
  covered: true,
};
const pacificaPosition: Position = { ...jupiterPosition, venue: "pacifica", side: "short" };

function request(wallet = WALLET) {
  const url = new URL(`http://localhost/api/positions?wallet=${encodeURIComponent(wallet)}`);
  return GET({ url, request: new Request(url) } as Parameters<typeof GET>[0]);
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GET /api/positions", () => {
  it("merges venue positions and reports one failed venue without losing the others", async () => {
    vi.mocked(fetchJupiterPositions).mockResolvedValue({
      venue: "jupiter",
      positions: [jupiterPosition],
    });
    vi.mocked(fetchPacificaPositions).mockResolvedValue({
      venue: "pacifica",
      positions: [pacificaPosition],
    });
    vi.mocked(fetchPhoenixPositions).mockResolvedValue({
      venue: "phoenix",
      error: "Phoenix request failed",
    });

    const response = await request();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      positions: [jupiterPosition, pacificaPosition],
      errors: [{ venue: "phoenix", error: "Phoenix request failed" }],
    });
    expect(fetchJupiterPositions).toHaveBeenCalledWith(WALLET, { timeoutMs: 4_000 });
    expect(fetchPacificaPositions).toHaveBeenCalledWith(WALLET, { timeoutMs: 4_000 });
    expect(fetchPhoenixPositions).toHaveBeenCalledWith(WALLET, { timeoutMs: 4_000 });
  });

  it("rejects invalid addresses before calling a venue", async () => {
    const response = await request("not-a-solana-address");

    expect(response.status).toBe(400);
    expect(fetchJupiterPositions).not.toHaveBeenCalled();
    expect(fetchPacificaPositions).not.toHaveBeenCalled();
    expect(fetchPhoenixPositions).not.toHaveBeenCalled();
  });

  it("caches a wallet's venue results for 15 seconds", async () => {
    vi.useFakeTimers();
    vi.mocked(fetchJupiterPositions).mockResolvedValue({
      venue: "jupiter",
      positions: [jupiterPosition],
    });
    vi.mocked(fetchPacificaPositions).mockResolvedValue({ venue: "pacifica", positions: [] });
    vi.mocked(fetchPhoenixPositions).mockResolvedValue({ venue: "phoenix", positions: [] });

    const first = await request(OTHER_WALLET);
    const second = await request(OTHER_WALLET);

    expect(await second.json()).toEqual(await first.json());
    expect(fetchJupiterPositions).toHaveBeenCalledOnce();
    expect(fetchPacificaPositions).toHaveBeenCalledOnce();
    expect(fetchPhoenixPositions).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(15_001);
    await request(OTHER_WALLET);
    expect(fetchJupiterPositions).toHaveBeenCalledTimes(2);
  });
});
