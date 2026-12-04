import { isAddress } from "@solana/kit";
import {
  fetchJupiterPositions,
  fetchPacificaPositions,
  fetchPhoenixPositions,
  type FetchPositionsOptions,
  type FetchPositionsResult,
  type Position,
  type Venue,
} from "@airbag/sdk";
import type { RequestHandler } from "./$types";

const TIMEOUT_MS = 4_000;
const CACHE_TTL_MS = 15_000;
const MAX_CACHE_ENTRIES = 256;

type PositionsResponse = {
  positions: Position[];
  errors: { venue: Venue; error: string }[];
};

const cache = new Map<string, { expiresAt: number; response: PositionsResponse }>();

async function fetchVenue<V extends Venue>(
  venue: V,
  fetcher: (wallet: string, options: FetchPositionsOptions) => Promise<FetchPositionsResult<V>>,
  wallet: string
): Promise<FetchPositionsResult<V>> {
  try {
    return await fetcher(wallet, { timeoutMs: TIMEOUT_MS });
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown failure";
    return { venue, error: `${venue} adapter failed: ${message}` };
  }
}

function cachedResponse(wallet: string): PositionsResponse | undefined {
  const cached = cache.get(wallet);
  if (!cached) return undefined;
  if (cached.expiresAt <= Date.now()) {
    cache.delete(wallet);
    return undefined;
  }
  cache.delete(wallet);
  cache.set(wallet, cached);
  return cached.response;
}

function cacheResponse(wallet: string, response: PositionsResponse) {
  if (cache.size >= MAX_CACHE_ENTRIES && !cache.has(wallet)) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(wallet, { expiresAt: Date.now() + CACHE_TTL_MS, response });
}

export const GET: RequestHandler = async ({ url }) => {
  const wallet = url.searchParams.get("wallet");
  if (!wallet || !isAddress(wallet)) {
    return Response.json({ error: "Enter a valid Solana wallet address." }, { status: 400 });
  }

  const cached = cachedResponse(wallet);
  if (cached) return Response.json(cached);

  const results = await Promise.all([
    fetchVenue("jupiter", fetchJupiterPositions, wallet),
    fetchVenue("pacifica", fetchPacificaPositions, wallet),
    fetchVenue("phoenix", fetchPhoenixPositions, wallet),
  ]);
  const response: PositionsResponse = {
    positions: results.flatMap((result) => ("positions" in result ? result.positions : [])),
    errors: results.flatMap((result) =>
      "error" in result ? [{ venue: result.venue, error: result.error }] : []
    ),
  };
  cacheResponse(wallet, response);
  return Response.json(response);
};
