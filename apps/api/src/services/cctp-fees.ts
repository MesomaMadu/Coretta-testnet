type Fee = { token: string; amount: string | null };

/** Round up to the next micro-USDC so a displayed cap never rounds below the quote. */
export function cctpUsdcFeeCeiling(fees: Fee[]) {
  let total = 0n;
  for (const fee of fees.filter((entry) => entry.token === "USDC")) {
    if (fee.amount === null || !/^\d+(?:\.\d+)?$/.test(fee.amount)) throw new Error("CCTP_USDC_FEE_UNAVAILABLE");
    const [whole, fraction = ""] = fee.amount.split(".");
    total += BigInt(whole) * 1_000_000n + BigInt(fraction.slice(0, 6).padEnd(6, "0"));
    if (/[1-9]/.test(fraction.slice(6))) total += 1n;
  }
  return total;
}

/** Sum only like-denominated fees with exact decimal arithmetic. Unknown gas stays visible. */
export function summarizeCctpFees(fees: Fee[]) {
  const tokens = [...new Set(fees.map((fee) => fee.token))];
  const totals = tokens.map((token) => {
    const amounts = fees.filter((fee) => fee.token === token).map((fee) => fee.amount);
    const known = amounts.filter((amount): amount is string => amount !== null && /^\d+(?:\.\d+)?$/.test(amount));
    const decimals = Math.max(0, ...known.map((amount) => amount.split(".")[1]?.length ?? 0));
    const scale = 10n ** BigInt(decimals);
    const total = known.reduce((sum, amount) => {
      const [whole, fraction = ""] = amount.split(".");
      return sum + BigInt(whole) * scale + BigInt(fraction.padEnd(decimals, "0") || "0");
    }, 0n);
    const fraction = (total % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
    return { token, amount: `${total / scale}${fraction ? `.${fraction}` : ""}`, unknown: known.length !== amounts.length };
  });
  return { feeDisplay: totals.map((fee) => `${fee.amount} ${fee.token}${fee.unknown ? " + unquoted fees" : ""}`).join(" + ") || "No fee quoted", feeTotals: totals };
}
