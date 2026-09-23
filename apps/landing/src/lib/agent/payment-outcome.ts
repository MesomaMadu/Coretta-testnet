/** Missing settlement evidence must never invite a fresh payment. */
export function isUnconfirmedPayment(value: { code?: string | null; state?: string } | null | undefined) {
  return value?.state === "unknown" || value?.state === "pending" ||
    ["SWAP_PENDING", "PAYMENT_OUTCOME_UNKNOWN", "PAYMENT_ALREADY_CLAIMED", "EXECUTION_OUTCOME_UNKNOWN"].includes(value?.code ?? "");
}
