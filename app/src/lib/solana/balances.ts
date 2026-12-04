function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseUsdcBalance(response: unknown, mint: string): bigint {
  if (!isRecord(response) || !Array.isArray(response.value)) {
    throw new Error("Invalid token balance response");
  }

  return response.value.reduce((sum, account) => {
    if (!isRecord(account) || !isRecord(account.account) || !isRecord(account.account.data)) {
      throw new Error("Invalid token balance response");
    }
    const { program, parsed } = account.account.data;
    if (
      program !== "spl-token" ||
      !isRecord(parsed) ||
      !isRecord(parsed.info) ||
      parsed.info.mint !== mint
    ) {
      return sum;
    }
    const tokenAmount = parsed.info.tokenAmount;
    if (
      !isRecord(tokenAmount) ||
      tokenAmount.decimals !== 6 ||
      typeof tokenAmount.amount !== "string" ||
      !/^\d{1,20}$/.test(tokenAmount.amount)
    ) {
      throw new Error("Invalid token balance response");
    }
    return sum + BigInt(tokenAmount.amount);
  }, 0n);
}

export function formatBaseUnits(amount: bigint, decimals: number, precision: number): string {
  const scale = 10n ** BigInt(decimals);
  const whole = (amount / scale).toLocaleString("en-US");
  const fraction = (amount % scale).toString().padStart(decimals, "0").slice(0, precision);
  return `${whole}.${fraction.padEnd(precision, "0")}`;
}
