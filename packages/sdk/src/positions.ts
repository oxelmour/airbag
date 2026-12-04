// Shared position shape and the Jupiter Perps adapter.
//
// The adapter runs server-side only (called from the app `/api/positions`
// route). It never throws: every failure is returned as an error entry, so
// one failing venue never fails the whole response.
//
// Jupiter API: GET https://perps-api.jup.ag/v2/positions?walletAddress=<wallet>
// USD values are integer strings scaled by 1e6. The liquidation-price source
// label is from docs/airbag-decisions.md.
import { z } from "zod";

export const JUPITER_POSITIONS_URL = "https://perps-api.jup.ag/v2/positions";

export const JUPITER_LIQ_PRICE_SOURCE = "Jupiter oracle (Pyth Lazer + Chainlink + RedStone)";

export type Venue = "jupiter" | "pacifica" | "phoenix";

export type PositionSide = "long" | "short";

export type MarginMode = "cross" | "isolated";

export type Asset = "SOL" | "BTC" | "ETH";

/** Assets Airbag can cover. Anything else is still returned, with covered=false. */
export const COVERED_ASSETS: readonly Asset[] = ["SOL", "BTC", "ETH"];

export interface Position {
  venue: Venue;
  asset: string;
  side: PositionSide;
  /** Notional size in USD. */
  size: number;
  /** Average entry price in USD. */
  entry: number;
  /** Collateral locked in the position, in USD; null when not attributable. */
  margin: number | null;
  /** Liquidation price in USD. */
  liqPrice: number;
  marginMode: MarginMode;
  liqPriceSource: string;
  /** True only for SOL, BTC, ETH. */
  covered: boolean;
}

export type FetchPositionsResult<V extends Venue = Venue> =
  { venue: V; positions: Position[] } | { venue: V; error: string };

export interface FetchPositionsOptions {
  /** Abort the request after this many ms. Default 10_000. */
  timeoutMs?: number;
  /** Injectable fetch, for tests. Defaults to the global fetch. */
  fetch?: typeof fetch;
}

const USD_MICRO = 1_000_000;

/** Numeric string, e.g. "1234567800" (USD values are integers x 1e6). */
const usdMicroString = z.string().refine((v) => v.trim() !== "" && Number.isFinite(Number(v)), {
  message: "expected a numeric string",
});

const jupiterPositionSchema = z.object({
  asset: z.string().min(1),
  side: z.enum(["long", "short"]),
  sizeUsd: usdMicroString.refine((value) => toUsd(value) > 0, "size must be positive"),
  collateralUsd: usdMicroString.refine(
    (value) => toUsd(value) >= 0,
    "collateral must be nonnegative"
  ),
  entryPriceUsd: usdMicroString.refine((value) => toUsd(value) > 0, "entry must be positive"),
  liquidationPriceUsd: usdMicroString.refine(
    (value) => toUsd(value) > 0,
    "liquidation price must be positive"
  ),
  // The mapping only needs the fields above. The rest are validated
  // loosely and unknown fields are ignored (zod strips them by default).
  assetMint: z.string().optional(),
  collateralToken: z.string().optional(),
  collateralMint: z.string().optional(),
  positionPubkey: z.string().optional(),
  leverage: z.string().optional(),
  sizeTokenAmount: z.string().optional(),
  valueUsd: usdMicroString.optional(),
  markPriceUsd: usdMicroString.optional(),
  openFeesUsd: usdMicroString.optional(),
  closeFeesUsd: usdMicroString.optional(),
  borrowFeesUsd: usdMicroString.optional(),
  totalFeesUsd: usdMicroString.optional(),
  pnlBeforeFeesUsd: usdMicroString.optional(),
  pnlBeforeFeesPct: z.string().optional(),
  pnlAfterFeesUsd: usdMicroString.optional(),
  pnlAfterFeesPct: z.string().optional(),
  createdTime: z.number().optional(),
  updatedTime: z.number().optional(),
  tpslRequests: z.array(z.unknown()).optional(),
});

const jupiterPositionsResponseSchema = z.object({
  dataList: z.array(jupiterPositionSchema),
  count: z.number().optional(),
});

function toUsd(micro: string): number {
  return Number(micro) / USD_MICRO;
}

function mapJupiterPosition(raw: z.infer<typeof jupiterPositionSchema>): Position {
  return {
    venue: "jupiter",
    asset: raw.asset,
    side: raw.side,
    size: toUsd(raw.sizeUsd),
    entry: toUsd(raw.entryPriceUsd),
    margin: toUsd(raw.collateralUsd),
    liqPrice: toUsd(raw.liquidationPriceUsd),
    // Jupiter locks collateral per position account, so each position is
    // isolated-margin: no collateral is shared across positions.
    marginMode: "isolated",
    liqPriceSource: JUPITER_LIQ_PRICE_SOURCE,
    covered: (COVERED_ASSETS as readonly string[]).includes(raw.asset),
  };
}

export async function fetchJupiterPositions(
  wallet: string,
  options: FetchPositionsOptions = {}
): Promise<FetchPositionsResult<"jupiter">> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const fetchFn = options.fetch ?? globalThis.fetch;
  if (typeof wallet !== "string" || wallet.trim() === "") {
    return { venue: "jupiter", error: "wallet address is empty" };
  }
  const url = `${JUPITER_POSITIONS_URL}?walletAddress=${encodeURIComponent(wallet)}`;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Race against a timeout instead of relying on the abort signal alone,
  // so a fetch implementation that ignores the signal still times out.
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      (async (): Promise<FetchPositionsResult<"jupiter">> => {
        const res = await fetchFn(url, { signal: controller.signal });
        controller.signal.throwIfAborted();
        if (!res.ok) {
          return {
            venue: "jupiter",
            error: `Jupiter responded with HTTP ${res.status}`,
          };
        }
        const parsed = jupiterPositionsResponseSchema.safeParse(await res.json());
        if (!parsed.success) {
          return {
            venue: "jupiter",
            error: `Jupiter response failed validation: ${parsed.error.message}`,
          };
        }
        const positions = parsed.data.dataList.map(mapJupiterPosition);
        return { venue: "jupiter", positions };
      })(),
      timeout,
    ]);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { venue: "jupiter", error: `Jupiter request failed: ${message}` };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    controller.abort();
  }
}

/** Generic entry point used by the app route; currently Jupiter only. */
export async function fetchPositions(
  wallet: string,
  options: FetchPositionsOptions = {}
): Promise<FetchPositionsResult<"jupiter">> {
  return fetchJupiterPositions(wallet, options);
}
