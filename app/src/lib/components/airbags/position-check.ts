import { isPositionsResponse } from "$lib/protect/positions";
import { priceUnits } from "$lib/protect/quote";
import type { PositionLink } from "$lib/protect/position-link";

export function checkPosition(link: PositionLink, limit: bigint, response: unknown) {
  if (
    !isPositionsResponse(response) ||
    response.errors.some((error) => error.venue === link.venue)
  ) {
    return { kind: "unavailable" } as const;
  }
  const position = response.positions.find(
    (item) => item.venue === link.venue && item.asset === link.asset && item.side === link.side
  );
  if (!position) return { kind: "missing" } as const;
  try {
    const liquidation = priceUnits(position.liqPrice);
    const beyond = link.side === "long" ? liquidation > limit : liquidation < limit;
    return { kind: beyond ? "warning" : "ok" } as const;
  } catch {
    return { kind: "unavailable" } as const;
  }
}
