import type { Position, Venue } from "@airbag/sdk";

function isPosition(value: unknown): value is Position {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return (
    (item.venue === "jupiter" || item.venue === "pacifica" || item.venue === "phoenix") &&
    typeof item.asset === "string" &&
    (item.side === "long" || item.side === "short") &&
    typeof item.size === "number" &&
    Number.isFinite(item.size) &&
    typeof item.entry === "number" &&
    Number.isFinite(item.entry) &&
    (item.margin === null || (typeof item.margin === "number" && Number.isFinite(item.margin))) &&
    typeof item.liqPrice === "number" &&
    Number.isFinite(item.liqPrice) &&
    (item.marginMode === "cross" || item.marginMode === "isolated") &&
    typeof item.liqPriceSource === "string" &&
    typeof item.covered === "boolean"
  );
}

function isVenueError(value: unknown): value is { venue: Venue; error: string } {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return (
    (item.venue === "jupiter" || item.venue === "pacifica" || item.venue === "phoenix") &&
    typeof item.error === "string"
  );
}

export function isPositionsResponse(
  value: unknown
): value is { positions: Position[]; errors: { venue: Venue; error: string }[] } {
  if (typeof value !== "object" || value === null) return false;
  const result = value as Record<string, unknown>;
  return (
    Array.isArray(result.positions) &&
    result.positions.every(isPosition) &&
    Array.isArray(result.errors) &&
    result.errors.every(isVenueError)
  );
}
