import { prisma, runDatabaseMaintenance } from "@coretta/db";
import { recoverExpiredPaymentClaims } from "./payment-guard.js";
import { refreshCircleRemittance } from "./orchestrator.js";
import { smartArrival } from "./smart-arrival.js";
import { networkSend } from "./network-send.js";
import { retryDatabaseOperation } from "../lib/database-errors.js";
let arrivalCursor = "";

/** Reconcile saved submissions only. This worker never calls a payment/signing API. */
export async function reconcilePaymentRecords() {
  // Retry only idempotent database work, never a transfer or provider write.
  const cutoff = new Date();
  await retryDatabaseOperation(() => recoverExpiredPaymentClaims(cutoff));
  const arrivals = await retryDatabaseOperation(() => prisma.paymentRequest.findMany({ where: { status: { in: ["PENDING", "SUBMITTING"] }, providerRef: { not: null }, id: { gt: arrivalCursor } }, take: 20, orderBy: { id: "asc" } }));
  arrivalCursor = arrivals.length === 20 ? arrivals[19].id : "";
  for (const request of arrivals) await smartArrival().reconcile(request.id).catch(() => {});
  const operations = await retryDatabaseOperation(() => prisma.paymentOperation.findMany({ where: { kind: "send", status: { in: ["PENDING", "UNKNOWN"] },
    providerRef: { not: null } }, orderBy: { updatedAt: "asc" }, take: 20 }));
  for (const operation of operations) {
    if (operation.idempotencyKey.startsWith("network-send:")) {
      await networkSend().reconcile(operation.id, operation.userId).catch(() => {});
      continue;
    }
    const transfer = await prisma.transfer.findFirst({ where: { senderUserId: operation.userId, idempotencyKey: operation.idempotencyKey } });
    if (!transfer || !operation.providerRef) continue;
    if (!transfer.circleTxId) {
      await prisma.transfer.updateMany({ where: { id: transfer.id, circleTxId: null },
        data: { circleTxId: operation.providerRef, state: "SUBMITTED" } });
    }
    const refreshed = await refreshCircleRemittance(transfer.id);
    if (!refreshed) continue;
    const status = refreshed.state === "SETTLED" ? "COMPLETE" : refreshed.state === "FAILED" ? "FAILED" : "PENDING";
    await prisma.$transaction(async (tx) => {
      const updated = await tx.paymentOperation.updateMany({ where: { id: operation.id, status: { in: ["PENDING", "UNKNOWN"] } },
        data: { status, txHash: refreshed.txHash } });
      if (!updated.count) return;
      await tx.paymentStep.updateMany({ where: { operationId: operation.id }, data: { status, txHash: refreshed.txHash } });
    });
  }
}

export function startPaymentRecovery(reportError: () => void) {
  let running = false;
  const reconcile = async () => {
    if (running) return;
    running = true;
    try { await runDatabaseMaintenance(() => reconcilePaymentRecords()); } catch { reportError(); } finally { running = false; }
  };
  void reconcile();
  const timer = setInterval(() => void reconcile(), 30_000);
  timer.unref();
  return () => clearInterval(timer);
}
