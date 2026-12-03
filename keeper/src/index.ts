// Placeholder for the keeper (Cloudflare Worker + Durable Object).
// Implemented by later tickets; this file keeps the package typecheckable and testable.
import { AIRBAG_PROGRAM_ADDRESS } from "@airbag/sdk";

export { decideTick } from "./decide-tick.js";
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
