import { dev } from "$app/environment";
import { env } from "$env/dynamic/private";

export async function load({ fetch, depends }) {
  depends("app:vault-activity");
  const endpoint = env.KEEPER_URL ?? (dev ? "http://127.0.0.1:8787" : undefined);
  if (!endpoint) return { activity: null };
  try {
    const response = await fetch(new URL("/vault/0/activity?limit=100", endpoint), {
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return { activity: null };
    const body: unknown = await response.json();
    if (!Array.isArray(body) || body.length > 100) return { activity: null };
    const activity: {
      signature: string;
      eventIndex: number;
      type: string;
      owner: string | null;
      amount: string | null;
    }[] = [];
    for (const row of body) {
      if (
        !row ||
        typeof row.signature !== "string" ||
        row.signature.length > 100 ||
        !Number.isInteger(row.eventIndex) ||
        !row.event ||
        typeof row.event.type !== "string"
      )
        return { activity: null };
      const event = row.event;
      if (
        !["deposit", "withdraw", "coverBought", "coverTriggered", "coverExpired"].includes(
          event.type
        )
      )
        return { activity: null };
      if (
        event.amount !== undefined &&
        (typeof event.amount !== "string" || !/^\d{1,20}$/.test(event.amount))
      )
        return { activity: null };
      activity.push({
        signature: row.signature,
        eventIndex: row.eventIndex,
        type: event.type,
        owner: typeof event.owner === "string" ? event.owner : null,
        amount: event.amount ?? null,
      });
    }
    return { activity };
  } catch {
    return { activity: null };
  }
}
