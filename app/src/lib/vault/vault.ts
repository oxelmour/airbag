export type Action = "deposit" | "withdraw";
export function parseAmount(text: string): bigint | null {
  if (!/^\d{1,14}(\.\d{0,6})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  const amount = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
  return amount <= (1n << 64n) - 1n ? amount : null;
}
export function amountInput(amount: bigint) {
  return `${amount / 1_000_000n}.${(amount % 1_000_000n).toString().padStart(6, "0")}`;
}
export function vaultMath(total: bigint, locked: bigint, supply: bigint, owned: bigint) {
  const unlocked = total > locked ? total - locked : 0n;
  const value = supply ? (owned * total) / supply : 0n;
  // Match the program's floor(shares * value / supply) at the unlocked boundary.
  const availableShares = supply && total ? ((unlocked + 1n) * supply - 1n) / total : 0n;
  const maxShares = owned < availableShares ? owned : availableShares;
  return {
    unlocked,
    value,
    price: supply ? (total * 1_000_000n) / supply : 1_000_000n,
    maxShares,
    maxWithdraw: supply ? (maxShares * total) / supply : 0n,
  };
}
export function previewAction(
  action: Action,
  amount: bigint,
  total: bigint,
  locked: bigint,
  supply: bigint,
  owned: bigint,
  balance: bigint
) {
  const math = vaultMath(total, locked, supply, owned);
  let shares = 0n;
  let error = "";
  let transfer = amount;
  if (amount <= 0n) error = "Enter an amount greater than zero.";
  else if (action === "deposit") {
    shares = supply && total ? (amount * supply) / total : supply ? 0n : amount;
    if (amount > balance) error = "Insufficient aUSDC balance.";
    else if (!shares) error = "Deposit is too small to mint a share, or the vault is insolvent.";
  } else {
    shares = total ? (amount * supply) / total : 0n;
    transfer = supply ? (shares * total) / supply : 0n;
    if (amount > math.maxWithdraw || !shares || !transfer || shares > owned)
      error = "InsufficientUnlocked: only your unlocked vault value can be withdrawn.";
  }
  return {
    shares,
    transfer,
    error,
    afterShares: action === "deposit" ? owned + shares : owned - shares,
  };
}
