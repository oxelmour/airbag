// Server-side, read-only Phoenix Perps adapter.
// The API reports signed base lots; market metadata supplies their decimal scale.
import { z } from "zod";

import { COVERED_ASSETS } from "./positions.js";
import type { FetchPositionsOptions, FetchPositionsResult, Position } from "./positions.js";

export const PHOENIX_TRADER_STATE_URL = "https://perp-api.phoenix.trade/v1/trader/state";
export const PHOENIX_MARKET_URL = "https://perp-api.phoenix.trade/v1/view/exchange/market";
export const PHOENIX_LIQ_PRICE_SOURCE = "Phoenix mark price (median of three)";
export const PHOENIX_WALLET_HINT =
  "Users who sign in with email or Google must paste the wallet Phoenix created for them.";

const decimalValue = z
  .union([
    z
      .string()
      .trim()
      .regex(/^-?\d+(?:\.\d+)?$/)
      .transform(Number),
    z.number(),
  ])
  .pipe(z.number().finite());

const phoenixPositionSchema = z.object({
  symbol: z.string().trim().min(1),
  basePositionLots: decimalValue.pipe(z.number().int().safe()),
  entryPriceUsd: decimalValue.pipe(z.number().positive()),
});

// Live responses wrap risk values in { value, decimals, ui }; older API
// documentation describes the same human-readable field as a string.
const riskValue = z.union([
  decimalValue,
  z.object({ ui: decimalValue }).transform((value) => value.ui),
]);

const phoenixStateResponseSchema = z.object({
  snapshot: z.object({
    subaccounts: z.array(
      z.object({
        subaccountIndex: z.number().int().nonnegative().safe(),
        collateral: decimalValue.pipe(z.number().nonnegative()).optional(),
        spotCollaterals: z
          .array(
            z.object({
              symbol: z.string().trim().min(1),
              balance: decimalValue,
            })
          )
          .default([]),
        positions: z.array(phoenixPositionSchema).default([]),
        margin: z
          .object({
            positions: z.record(
              z.string(),
              z.object({
                liquidationPrice: riskValue.pipe(
                  z.number().refine((price) => price === -1 || price >= 0)
                ),
              })
            ),
          })
          .nullish(),
      })
    ),
  }),
});

const phoenixMarketResponseSchema = z.object({
  baseLotsDecimals: z.number().int().min(-30).max(30),
});

type PhoenixPosition = z.infer<typeof phoenixPositionSchema>;

// Market scales are stable metadata. Cache successful reads per fetch client
// and symbol so callers using an injected fetch (including tests) stay isolated.
const marketDecimalsCache = new WeakMap<typeof fetch, Map<string, number>>();

function assetForSymbol(symbol: string): string {
  return symbol.replace(/-PERP$/i, "");
}

function mapPhoenixPosition(
  raw: PhoenixPosition,
  subaccountIndex: number,
  baseLotsDecimals: number,
  liquidationPrice: number,
  margin: number | null
): Position | null {
  if (raw.basePositionLots === 0) return null;

  const baseSize = Math.abs(raw.basePositionLots) / 10 ** baseLotsDecimals;
  const size = baseSize * raw.entryPriceUsd;
  if (!Number.isFinite(size)) return null;

  const asset = assetForSymbol(raw.symbol);
  return {
    venue: "phoenix",
    asset,
    side: raw.basePositionLots > 0 ? "long" : "short",
    size,
    entry: raw.entryPriceUsd,
    margin,
    liqPrice: liquidationPrice === -1 ? 0 : liquidationPrice,
    // Use the explicit index: response array order is not an account identity.
    marginMode: subaccountIndex === 0 ? "cross" : "isolated",
    liqPriceSource: PHOENIX_LIQ_PRICE_SOURCE,
    covered: (COVERED_ASSETS as readonly string[]).includes(asset),
  };
}

export async function fetchPhoenixPositions(
  wallet: string,
  options: FetchPositionsOptions = {}
): Promise<FetchPositionsResult<"phoenix">> {
  if (typeof wallet !== "string" || wallet.trim() === "") {
    return { venue: "phoenix", error: "wallet address is empty" };
  }

  const timeoutMs = options.timeoutMs ?? 10_000;
  const fetchFn = options.fetch ?? globalThis.fetch;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  async function requestJson(url: string): Promise<unknown> {
    const response = await fetchFn(url, { signal: controller.signal });
    controller.signal.throwIfAborted();
    if (!response.ok) throw new Error(`${url} responded with HTTP ${response.status}`);
    return response.json();
  }

  const localDecimals = new Map<string, Promise<number>>();

  function getBaseLotsDecimals(symbol: string): Promise<number> {
    let cached = marketDecimalsCache.get(fetchFn);
    if (!cached) {
      cached = new Map();
      marketDecimalsCache.set(fetchFn, cached);
    }
    const known = cached.get(symbol);
    if (known !== undefined) return Promise.resolve(known);

    const pending = localDecimals.get(symbol);
    if (pending) return pending;

    const request = requestJson(`${PHOENIX_MARKET_URL}/${encodeURIComponent(symbol)}`).then(
      (body) => {
        const parsed = phoenixMarketResponseSchema.safeParse(body);
        if (!parsed.success) {
          throw new Error(`market response failed validation: ${parsed.error.message}`);
        }
        cached?.set(symbol, parsed.data.baseLotsDecimals);
        return parsed.data.baseLotsDecimals;
      }
    );
    localDecimals.set(symbol, request);
    return request;
  }

  try {
    const positions = await Promise.race([
      (async () => {
        const parsed = phoenixStateResponseSchema.safeParse(
          await requestJson(`${PHOENIX_TRADER_STATE_URL}/${encodeURIComponent(wallet)}`)
        );
        if (!parsed.success) {
          throw new Error(`state response failed validation: ${parsed.error.message}`);
        }

        const { subaccounts } = parsed.data.snapshot;
        const symbols = new Set(
          subaccounts
            .flatMap((subaccount) => subaccount.positions)
            .filter((position) => position.basePositionLots !== 0)
            .map((position) => position.symbol)
        );
        const decimalsEntries = await Promise.all(
          [...symbols].map(async (symbol) => [symbol, await getBaseLotsDecimals(symbol)] as const)
        );
        const decimalsBySymbol = new Map(decimalsEntries);

        return subaccounts.flatMap((subaccount) =>
          subaccount.positions
            .map((raw) => {
              if (raw.basePositionLots === 0) return null;
              const liquidationPrice = subaccount.margin?.positions[raw.symbol]?.liquidationPrice;
              const decimals = decimalsBySymbol.get(raw.symbol);
              if (liquidationPrice === undefined || decimals === undefined) {
                throw new Error(`missing margin or market data for ${raw.symbol}`);
              }
              // Quote collateral uses six decimals. Cross collateral is shared
              // across positions, so the importer must ask for their margin.
              // https://docs.phoenix.trade/sdk/native-sol-collateral
              const hasNonQuoteSpotCollateral = subaccount.spotCollaterals.some(
                ({ symbol, balance }) => symbol.toUpperCase() !== "USDC" && balance !== 0
              );
              const margin =
                subaccount.subaccountIndex > 0 &&
                subaccount.collateral !== undefined &&
                !hasNonQuoteSpotCollateral
                  ? subaccount.collateral / 1_000_000
                  : null;
              return mapPhoenixPosition(
                raw,
                subaccount.subaccountIndex,
                decimals,
                liquidationPrice,
                margin
              );
            })
            .filter((position): position is Position => position !== null)
        );
      })(),
      timeout,
    ]);
    return { venue: "phoenix", positions };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { venue: "phoenix", error: `Phoenix request failed: ${message}` };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    controller.abort();
  }
}
