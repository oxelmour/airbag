// Shared SDK entrypoint. Regenerate the Codama client with `pnpm gen` from the repo root.
export const SDK_PACKAGE = "@airbag/sdk";
export { default as localnetDeployment } from "../../../deployments/localnet.json";
export { default as devnetDeployment } from "../../../deployments/devnet.json";
export {
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getTransferCheckedInstruction,
} from "@solana-program/token";
export { getTransferSolInstruction } from "@solana-program/system";
export { buildObserveInstruction } from "./observe.js";
export type { ObserveGroup } from "./observe.js";

export * from "./generated/client/index.js";

export { defaultLimit, distanceBps, quotePremium } from "./premium.js";
export type { PremiumQuote, QuotePremiumInput } from "./premium.js";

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

export {
  PACIFICA_ACCOUNT_URL,
  PACIFICA_LIQ_PRICE_SOURCE,
  PACIFICA_POSITIONS_URL,
  PACIFICA_WALLET_HINT,
  fetchPacificaPositions,
} from "./pacifica.js";

export {
  PHOENIX_LIQ_PRICE_SOURCE,
  PHOENIX_MARKET_URL,
  PHOENIX_TRADER_STATE_URL,
  PHOENIX_WALLET_HINT,
  fetchPhoenixPositions,
} from "./phoenix.js";
