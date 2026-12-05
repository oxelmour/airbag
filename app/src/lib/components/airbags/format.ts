/** Oracle prices are USD with 8 decimals. */
export function formatPrice(value: bigint): string {
  const cents = value / 1_000_000n;
  const whole = (cents / 100n).toLocaleString("en-US");
  return `$${whole}.${(cents % 100n).toString().padStart(2, "0")}`;
}

/** Two largest units of a span in seconds: "2d 3h", "4h 5m", "7m 9s", "12s". */
export function duration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds % 60}s`;
  return `${seconds}s`;
}
