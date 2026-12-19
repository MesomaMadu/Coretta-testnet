import { createHash, randomUUID } from "node:crypto";
import { prisma, type Prisma } from "@coretta/db";
import { parseUsdcToMicro } from "@coretta/shared";

export type GuardedPayment = {
  userId: string;
  idempotencyKey: string;
  kind: "send" | "swap" | "bridge" | "gateway-deposit" | "gateway-spend" | "earn-approve" | "earn-supply" | "earn-withdraw" | "earn-revoke";
  asset: "USDC" | "EURC";
  amount: string;
  sourceChain: string;
  destinationChain: string;
  recipientAddress: string;
  outputAsset?: string;
};

export function paymentError(code: string, message: string, statusCode = 409) {
  return Object.assign(new Error(message), { code, statusCode });
}

export async function assertGuardActive(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { guardPolicy: true } });
  if (user.status !== "ACTIVE" || user.kycTier < 1 || user.guardPolicy?.frozen) {
    throw paymentError("GUARD_FROZEN", "Payments are paused or restricted for this account.", 403);
  }
}

export function canonicalPayment(input: GuardedPayment) {
  if (!/^\d+(?:\.\d{1,6})?$/.test(input.amount) || parseUsdcToMicro(input.amount) <= 0n) {
    throw paymentError("INVALID_AMOUNT", "Use a positive amount with up to six decimals.", 422);
  }
  if (!/^0x[0-9a-f]{40}$/i.test(input.recipientAddress)) {
    throw paymentError("INVALID_RECIPIENT", "A resolved recipient address is required.", 422);
  }
  if (!input.idempotencyKey || input.idempotencyKey.length > 200) {
    throw paymentError("IDEMPOTENCY_KEY_REQUIRED", "A stable payment identifier is required.", 422);
  }
  const request = {
    kind: input.kind, asset: input.asset, amountMicro: parseUsdcToMicro(input.amount).toString(),
    sourceChain: input.sourceChain, destinationChain: input.destinationChain,
    recipientAddress: input.recipientAddress.toLowerCase(), outputAsset: input.outputAsset ?? input.asset,
  };
  return { request, hash: createHash("sha256").update(JSON.stringify(request)).digest("hex") };
}

/** Lock the account, check policy and reserve its debit in the same transaction. */
export async function reservePayment(input: GuardedPayment) {
  return (await reservePayments([input]))[0]!;
}

/** Reserve every leg together so a later limit failure can't partially fund a batch. */
export async function reservePayments(inputs: GuardedPayment[]) {
  if (!inputs.length || inputs.length > 100 || inputs.some((input) => input.userId !== inputs[0]!.userId)) {
    throw paymentError("INVALID_PAYMENT_BATCH", "A batch must contain 1 to 100 payments for one account.", 422);
  }
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${inputs[0]!.userId} FOR UPDATE`;
    const operations: Awaited<ReturnType<typeof reserveInTransaction>>[] = [];
    for (const input of inputs) operations.push(await reserveInTransaction(tx, input));
    return operations;
  }, { maxWait: 15_000, timeout: 15_000 });
}

async function reserveInTransaction(tx: Prisma.TransactionClient, input: GuardedPayment) {
  const { request, hash } = canonicalPayment(input);
  const amountMicro = BigInt(request.amountMicro);
    const user = await tx.user.findUniqueOrThrow({ where: { id: input.userId }, include: { wallets: true, limits: true } });
    const existing = await tx.paymentOperation.findUnique({
      where: { userId_idempotencyKey: { userId: input.userId, idempotencyKey: input.idempotencyKey } },
    });
    if (existing) {
      if (existing.requestHash !== hash) throw paymentError("IDEMPOTENCY_CONFLICT", "This payment identifier is bound to different instructions.");
      return existing;
    }
    if (input.kind.startsWith("earn-") && await tx.paymentOperation.findFirst({
      where: { userId: input.userId, kind: { startsWith: "earn-" }, status: { in: ["RESERVED", "SUBMITTING", "PENDING", "UNKNOWN"] } },
    })) throw paymentError("EARN_PENDING", "Check your previous Earn action before reviewing another.");
    if (user.status !== "ACTIVE" || user.kycTier < 1) throw paymentError("ACCOUNT_RESTRICTED", "This account can't submit payments.", 403);
    const policy = await tx.guardPolicy.upsert({ where: { userId: input.userId }, create: { userId: input.userId }, update: {} });
    if (policy.frozen) throw paymentError("GUARD_FROZEN", "Payments are paused in Guard.", 403);
    const self = user.wallets.some((wallet) => wallet.status === "ACTIVE" && wallet.scaAddress.toLowerCase() === request.recipientAddress);
    const approved = Array.isArray(policy.trustedRecipients) && policy.trustedRecipients.includes(`${input.destinationChain}:${request.recipientAddress}`);
    if (policy.trustedOnly && !self && !approved) throw paymentError("RECIPIENT_APPROVAL_REQUIRED", "Approve this recipient and destination network in Guard before sending.", 403);
    if (amountMicro > policy.perPaymentMicro || amountMicro > 100_000_000n) throw paymentError("PER_PAYMENT_LIMIT", "This payment exceeds the per-payment token limit.", 403);
    const uncertain = await tx.paymentOperation.findFirst({
      where: { userId: input.userId, requestHash: hash, status: { in: ["SUBMITTING", "UNKNOWN"] } },
    });
    if (uncertain) throw paymentError("PAYMENT_OUTCOME_UNKNOWN", "An identical payment may already be in flight. Reconcile it before submitting a replacement.");
    const dayStart = new Date(); dayStart.setUTCHours(0, 0, 0, 0);
    const active = { userId: input.userId, OR: [
      { createdAt: { gte: dayStart }, status: { notIn: ["CANCELLED", "REJECTED"] } },
      { status: { in: ["RESERVED", "SUBMITTING", "PENDING", "UNKNOWN"] } },
    ] };
    const [used, count] = await Promise.all([
      tx.paymentOperation.aggregate({ where: { ...active, asset: input.asset }, _sum: { amountMicro: true } }),
      tx.paymentOperation.count({ where: active }),
    ]);
    const assetCap = input.asset === "USDC" ? policy.dailyUsdcMicro : policy.dailyEurcMicro;
    const existingCap = user.limits?.dailySendMicro ?? 500_000_000n;
    const cap = assetCap < existingCap ? assetCap : existingCap;
    if ((used._sum.amountMicro ?? 0n) + amountMicro > cap) throw paymentError("DAILY_ASSET_LIMIT", `The daily ${input.asset} token limit would be exceeded.`, 403);
    if (count >= Math.min(policy.dailyPaymentCount, user.limits?.dailyTxLimit ?? 50)) throw paymentError("DAILY_PAYMENT_LIMIT", "The daily payment count limit has been reached.", 403);
    return tx.paymentOperation.create({ data: {
      userId: input.userId, idempotencyKey: input.idempotencyKey, requestHash: hash,
      kind: input.kind, asset: input.asset, amountMicro, requestJson: request,
      steps: { create: { position: 0, kind: input.kind } },
    } });
}

/** Claim once before any provider write. An expired claim is never resubmitted. */
export async function claimPayment(operationId: string, userId: string, recovery = false) {
  const leaseOwner = randomUUID();
  const claim = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, include: { guardPolicy: true, wallets: true, limits: true } });
    if (user.status !== "ACTIVE" || user.kycTier < 1 || !user.guardPolicy || user.guardPolicy.frozen) throw paymentError("GUARD_FROZEN", "Payments are paused in Guard.", 403);
    const operation = await tx.paymentOperation.findFirstOrThrow({ where: { id: operationId, userId } });
    if (recovery) {
      if (operation.status !== "FAILED" || !operation.resultJson) throw paymentError("PAYMENT_NOT_RECOVERABLE", "Only a recorded failed provider step can be resumed.");
      await tx.paymentOperation.update({ where: { id: operationId }, data: { status: "RESERVED" } });
    }
    const request = operation.requestJson as { recipientAddress: string; destinationChain: string };
    const self = user.wallets.some((wallet) => wallet.status === "ACTIVE" && wallet.scaAddress.toLowerCase() === request.recipientAddress);
    const trusted = Array.isArray(user.guardPolicy.trustedRecipients) && user.guardPolicy.trustedRecipients.includes(`${request.destinationChain}:${request.recipientAddress}`);
    if (user.guardPolicy.trustedOnly && !self && !trusted) throw paymentError("RECIPIENT_APPROVAL_REQUIRED", "This recipient is no longer approved in Guard.", 403);
    if (operation.amountMicro > user.guardPolicy.perPaymentMicro) throw paymentError("PER_PAYMENT_LIMIT", "Guard's per-payment limit changed. Review the payment again.", 403);
    const dayStart = new Date(); dayStart.setUTCHours(0, 0, 0, 0);
    const active = { userId, OR: [
      { createdAt: { gte: dayStart }, status: { notIn: ["CANCELLED", "REJECTED"] } },
      { status: { in: ["RESERVED", "SUBMITTING", "PENDING", "UNKNOWN"] } },
    ] };
    const [used, count] = await Promise.all([
      tx.paymentOperation.aggregate({ where: { ...active, asset: operation.asset }, _sum: { amountMicro: true } }),
      tx.paymentOperation.count({ where: active }),
    ]);
    const assetCap = operation.asset === "USDC" ? user.guardPolicy.dailyUsdcMicro : user.guardPolicy.dailyEurcMicro;
    const serverCap = user.limits?.dailySendMicro ?? 500_000_000n;
    if ((used._sum.amountMicro ?? 0n) > (assetCap < serverCap ? assetCap : serverCap)) {
      throw paymentError("DAILY_ASSET_LIMIT", "Guard's daily token limit changed. Cancel unsubmitted reservations or review the limit.", 403);
    }
    if (count > Math.min(user.guardPolicy.dailyPaymentCount, user.limits?.dailyTxLimit ?? 50)) {
      throw paymentError("DAILY_PAYMENT_LIMIT", "Guard's daily payment count changed. Cancel unsubmitted reservations or review the limit.", 403);
    }
    const result = await tx.paymentOperation.updateMany({
      where: { id: operationId, userId, status: "RESERVED" },
      data: { status: "SUBMITTING", leaseOwner, leaseUntil: new Date(Date.now() + 120_000) },
    });
    if (result.count !== 1) throw paymentError("PAYMENT_ALREADY_CLAIMED", "This payment has already been submitted or claimed. Check its receipt.");
    await tx.paymentStep.updateMany({ where: { operationId, position: 0 }, data: { status: "SUBMITTING" } });
    return leaseOwner;
  });
  return claim;
}

export async function recordPaymentOutcome(operationId: string, leaseOwner: string, outcome: {
  status: "COMPLETE" | "PENDING" | "UNKNOWN" | "FAILED";
  providerRef?: string; txHash?: string; result?: Prisma.InputJsonValue; failureCode?: string;
}) {
  return prisma.$transaction(async (tx) => {
    const updated = await tx.paymentOperation.updateMany({
      where: { id: operationId, leaseOwner, status: "SUBMITTING" },
      data: { status: outcome.status, providerRef: outcome.providerRef, txHash: outcome.txHash,
        resultJson: outcome.result, failureCode: outcome.failureCode, leaseOwner: null, leaseUntil: null },
    });
    if (updated.count !== 1) throw paymentError("PAYMENT_CLAIM_LOST", "The operation needs reconciliation before its outcome can be updated.");
    await tx.paymentStep.updateMany({ where: { operationId, position: 0 }, data: {
      status: outcome.status, providerRef: outcome.providerRef, txHash: outcome.txHash, resultJson: outcome.result,
    } });
  });
}

/** Recovery updates records only. It never retries an uncertain provider submission. */
export async function recoverExpiredPaymentClaims(now = new Date()) {
  // One round trip, including on idle ticks. Locked rows and any backlog are
  // left for the next pass. Only steps belonging to claimed rows can change.
  const [result] = await prisma.$queryRaw<Array<{ count: number }>>`
    WITH expired AS (
      SELECT id FROM "PaymentOperation"
      WHERE status = 'SUBMITTING' AND "leaseUntil" < ${now}
      ORDER BY "leaseUntil", id LIMIT 100 FOR UPDATE SKIP LOCKED
    ), claimed AS (
      UPDATE "PaymentOperation" AS op
      SET status = 'UNKNOWN', "failureCode" = 'SUBMISSION_LEASE_EXPIRED',
          "leaseOwner" = NULL, "leaseUntil" = NULL, "updatedAt" = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
      FROM expired WHERE op.id = expired.id RETURNING op.id
    ), steps AS (
      UPDATE "PaymentStep" AS step SET status = 'UNKNOWN', "updatedAt" = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
      FROM claimed WHERE step."operationId" = claimed.id AND step.status = 'SUBMITTING'
    )
    SELECT count(*)::integer AS count FROM claimed
  `;
  return result;
}

export async function runGuardedPayment<T>(input: GuardedPayment, execute: () => Promise<T>, outcome: (result: T) => {
  status: "COMPLETE" | "PENDING" | "FAILED"; providerRef?: string; txHash?: string;
}, recovery = false): Promise<T> {
  const operation = recovery
    ? await prisma.paymentOperation.findUnique({ where: { userId_idempotencyKey: { userId: input.userId, idempotencyKey: input.idempotencyKey } } })
    : await reservePayment(input);
  if (!operation || operation.requestHash !== canonicalPayment(input).hash) throw paymentError("PAYMENT_RECOVERY_UNAVAILABLE", "The original guarded payment record is required for safe recovery.");
  if (operation.status === "COMPLETE" && operation.resultJson !== null) return operation.resultJson as T;
  const leaseOwner = await claimPayment(operation.id, input.userId, recovery);
  const heartbeat = setInterval(() => {
    void prisma.paymentOperation.updateMany({ where: { id: operation.id, leaseOwner, status: "SUBMITTING" },
      data: { leaseUntil: new Date(Date.now() + 120_000) } }).catch(() => {});
  }, 30_000);
  heartbeat.unref();
  try {
    const result = await execute();
    const serializable = JSON.parse(JSON.stringify(result, (_key, value) => typeof value === "bigint" ? value.toString() : value)) as Prisma.InputJsonValue;
    await recordPaymentOutcome(operation.id, leaseOwner, { ...outcome(result), result: serializable });
    return result;
  } catch {
    await recordPaymentOutcome(operation.id, leaseOwner, { status: "UNKNOWN", failureCode: "PROVIDER_OUTCOME_UNKNOWN" }).catch(() => {});
    throw paymentError("PAYMENT_OUTCOME_UNKNOWN", `Payment ${operation.id} needs reconciliation. Funds may have moved. Don't submit a replacement.`);
  } finally {
    clearInterval(heartbeat);
  }
}
