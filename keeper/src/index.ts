// Placeholder for the keeper (Cloudflare Worker + Durable Object).
// Implemented by later tickets; this file keeps the package typecheckable and testable.
import { AIRBAG_PROGRAM_ADDRESS } from "@airbag/sdk";

export { decideTick } from "./decide-tick.js";
export { nextVolatility, realizedVol } from "./volatility.js";
export { decodeEvents } from "./events.js";
export type { KeeperEvent } from "./events.js";
export {
  applyEvents,
  emptyIndexState,
  getCoversByOwner,
  getStats,
  getVaultActivity,
} from "./indexer.js";
export type {
  AssetStats,
  IndexedCover,
  IndexedEvent,
  KeeperIndexState,
  KeeperStats,
} from "./indexer.js";
export type {
  TickAction,
  TickDemo,
  TickFeed,
  TickInput,
  TickTape,
  TickTapeEntry,
} from "./decide-tick.js";

export const KEEPER_PACKAGE = "@airbag/keeper";

export function isAirbagProgramLog(log: string): boolean {
  return log.startsWith(`Program ${AIRBAG_PROGRAM_ADDRESS} `);
}
