import test from "node:test";
import assert from "node:assert/strict";
import { isUnconfirmedPayment } from "../apps/landing/src/lib/agent/payment-outcome";
import { mapTransferStateToLifecycle } from "../apps/landing/src/lib/tx-errors";
import { cctpUsdcFeeCeiling } from "../apps/api/src/services/cctp-fees";

test("CCTP fee caps use exact upward rounding and reject missing USDC quotes", () => {
  assert.equal(cctpUsdcFeeCeiling([{ token: "USDC", amount: "0.0000001" }]), 1n);
  assert.equal(cctpUsdcFeeCeiling([{ token: "USDC", amount: "0.1" }, { token: "USDC", amount: "0.2" }]), 300000n);
  assert.equal(cctpUsdcFeeCeiling([{ token: "USDC", amount: "0.054145" }, { token: "ETH", amount: null }]), 54145n);
  assert.throws(() => cctpUsdcFeeCeiling([{ token: "USDC", amount: null }]), /UNAVAILABLE/);
});

test("uncertain and pending settlements don't become failures or successful receipts", () => {
  for (const code of ["SWAP_PENDING", "PAYMENT_OUTCOME_UNKNOWN", "PAYMENT_ALREADY_CLAIMED", "EXECUTION_OUTCOME_UNKNOWN"]) assert.equal(isUnconfirmedPayment({ code }), true);
  assert.equal(isUnconfirmedPayment({ state: "unknown" }), true);
  assert.equal(isUnconfirmedPayment({ state: "pending" }), true);
  assert.equal(isUnconfirmedPayment({ code: "QUOTE_INVALID" }), false);
  assert.equal(isUnconfirmedPayment({ state: "success" }), false);
  assert.equal(mapTransferStateToLifecycle("UNKNOWN"), "pending");
});
