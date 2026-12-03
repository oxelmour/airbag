// Shared SDK entrypoint. Regenerate the Codama client with `pnpm gen` from the repo root.
export const SDK_PACKAGE = "@airbag/sdk";

export * from "./generated/client/index.js";

export {
  COVERED_ASSETS,
  JUPITER_LIQ_PRICE_SOURCE,
  JUPITER_POSITIONS_URL,
  fetchJupiterPositions,
  fetchPositions,
} from "./positions.js";
export type {
  Asset,
  FetchPositionsOptions,
  FetchPositionsResult,
  MarginMode,
  Position,
  PositionSide,
  Venue,
} from "./positions.js";
