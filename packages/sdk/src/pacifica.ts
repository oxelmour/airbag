// Server-side, read-only Pacifica adapter. Liquidation prices come directly
// from the venue, including cross positions: no local risk-model estimate.
import { z } from "zod";

import { COVERED_ASSETS } from "./positions.js";
import type { FetchPositionsOptions, FetchPositionsResult, Position } from "./positions.js";

export const PACIFICA_POSITIONS_URL = "https://api.pacifica.fi/api/v1/positions";
export const PACIFICA_ACCOUNT_URL = "https://api.pacifica.fi/api/v1/account";
export const PACIFICA_LIQ_PRICE_SOURCE = "Pacifica mark price (CEX spot index)";
export const PACIFICA_WALLET_HINT =
  "Only the main Pacifica account is visible without a signature.";

// Pacifica amounts are unscaled decimal values, unlike Jupiter's micro-USD.
const decimal = z
  .union([
    z
      .string()
      .trim()
      .regex(/^\d+(?:\.\d+)?$/)
      .transform(Number),
    z.number(),
  ])
  .pipe(z.number().finite().nonnegative());

const pacificaPositionSchema = z
  .object({
    symbol: z.string().trim().min(1),
    side: z.enum(["bid", "ask"]),
    amount: decimal,
    entry_price: decimal.pipe(z.number().positive()),
    margin: decimal,
    isolated: z.boolean(),
    liquidation_price: decimal,
  })
  .refine((position) => Number.isFinite(position.amount * position.entry_price), {
    message: "position size must be finite",
  });

const pacificaPositionsResponseSchema = z.object({
  success: z.literal(true),
  data: z.array(pacificaPositionSchema),
});

// Account risk fields are not specified in the documented adapter contract.
// Validate its success/object envelope for cross accounts; use the documented
// position liquidation_price rather than inventing a cross-margin formula.
const pacificaAccountResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({}),
});

function mapPacificaPosition(raw: z.infer<typeof pacificaPositionSchema>): Position {
  return {
    venue: "pacifica",
    asset: raw.symbol,
    side: raw.side === "bid" ? "long" : "short",
    // The shared shape uses USD notional; amount is base-asset quantity.
    // Value it at entry because no mark price is documented in this response.
    size: raw.amount * raw.entry_price,
    entry: raw.entry_price,
    margin: raw.margin,
    liqPrice: raw.liquidation_price,
    marginMode: raw.isolated ? "isolated" : "cross",
    liqPriceSource: PACIFICA_LIQ_PRICE_SOURCE,
    covered: (COVERED_ASSETS as readonly string[]).includes(raw.symbol),
  };
}

export async function fetchPacificaPositions(
  wallet: string,
  options: FetchPositionsOptions = {}
): Promise<FetchPositionsResult<"pacifica">> {
  if (typeof wallet !== "string" || wallet.trim() === "") {
    return { venue: "pacifica", error: "wallet address is empty" };
  }

  const timeoutMs = options.timeoutMs ?? 10_000;
  const fetchFn = options.fetch ?? globalThis.fetch;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs}ms`)), timeoutMs);
  });

  async function request(url: string): Promise<unknown> {
    const res = await fetchFn(`${url}?account=${encodeURIComponent(wallet)}`, {
      signal: controller.signal,
    });
    // A fetch/body reader may ignore abort. Do not start another request if
    // the overall deadline already elapsed while the previous one completed.
    controller.signal.throwIfAborted();
    if (!res.ok) throw new Error(`${url} responded with HTTP ${res.status}`);
    return res.json();
  }

  try {
    // One deadline covers both requests AND JSON bodies, even if an injected
    // fetch or body reader ignores AbortSignal.
    const positions = await Promise.race([
      (async () => {
        const parsed = pacificaPositionsResponseSchema.safeParse(
          await request(PACIFICA_POSITIONS_URL)
        );
        if (!parsed.success) {
          throw new Error(`positions response failed validation: ${parsed.error.message}`);
        }
        controller.signal.throwIfAborted();
        const openPositions = parsed.data.data.filter((position) => position.amount > 0);
        if (openPositions.some((position) => !position.isolated)) {
          const account = pacificaAccountResponseSchema.safeParse(
            await request(PACIFICA_ACCOUNT_URL)
          );
          if (!account.success) {
            throw new Error(`account response failed validation: ${account.error.message}`);
          }
        }
        return openPositions.map(mapPacificaPosition);
      })(),
      timeout,
    ]);
    return { venue: "pacifica", positions };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { venue: "pacifica", error: `Pacifica request failed: ${message}` };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    controller.abort();
  }
}
