import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { issuePaymentQuote, verifyPaymentQuote } from "../apps/api/src/lib/payment-quote";
import { validateRuntimeSecurity } from "../apps/api/src/lib/runtime-security";

const expected = { userId: "test-user", kind: "swap" as const, request: { amount: "10", from: "USDC", to: "EURC" } };
test("signed quotes bind account, direction, amount, expiry and minimum", () => {
  const secret = randomUUID();
  const { quoteToken } = issuePaymentQuote(secret, { ...expected, minimumOutput: "9" }, 1000);
  assert.equal(verifyPaymentQuote(secret, quoteToken, expected, 1001).minimumOutput, "9");
  for (const different of [ { ...expected, userId: "attacker" }, { ...expected, request: { ...expected.request, amount: "100" } },
    { ...expected, request: { ...expected.request, from: "EURC", to: "USDC" } } ]) {
    assert.throws(() => verifyPaymentQuote(secret, quoteToken, different, 1001), /quote/);
  }
  assert.throws(() => verifyPaymentQuote(secret, quoteToken, expected, 121000), /quote/);
  assert.throws(() => verifyPaymentQuote(secret, `${quoteToken}x`, expected, 1001), /quote/);
  assert.throws(() => verifyPaymentQuote("wrong-key", quoteToken, expected, 1001), /quote/);
});

const databaseUrl = new URL(process.env.DATABASE_URL ?? "postgresql://invalid.invalid/not-a-test");
const localDatabase = databaseUrl.hostname === "127.0.0.1" && databaseUrl.port === "45532" && databaseUrl.pathname === "/coretta_test";
test("atomic Guard reservation, replay, freeze, recipient revocation, and restart safety", { skip: !localDatabase }, async () => {
  const { prisma } = await import("@coretta/db");
  const { reservePayment, reservePayments, claimPayment, recoverExpiredPaymentClaims, recordPaymentOutcome, runGuardedPayment } = await import("../apps/api/src/services/payment-guard");
  const userId = `guard-test-${randomUUID()}`;
  const own = "0x1111111111111111111111111111111111111111";
  const other = "0x2222222222222222222222222222222222222222";
  await prisma.user.create({ data: { id: userId, wallets: { create: { scaAddress: own.slice(0, 10) + randomUUID().replace(/-/g, ""), vendor: "circle_modular" } },
    guardPolicy: { create: { dailyUsdcMicro: 100_000_000n, dailyEurcMicro: 100_000_000n } } } });
  const payment = { userId, idempotencyKey: randomUUID(), kind: "bridge" as const, asset: "USDC" as const, amount: "60",
    sourceChain: "Base_Sepolia", destinationChain: "Arc_Testnet", recipientAddress: other };
  try {
    await assert.rejects(reservePayments([payment, { ...payment, idempotencyKey: randomUUID() }]), /daily USDC/);
    assert.equal(await prisma.paymentOperation.count({ where: { userId } }), 0, "failed batch must roll back every reservation");
    const results = await Promise.allSettled([reservePayment(payment), reservePayment({ ...payment, idempotencyKey: randomUUID() })]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    const reserved = results.find((r) => r.status === "fulfilled") as PromiseFulfilledResult<Awaited<ReturnType<typeof reservePayment>>>;
    const operation = reserved.value;
    const exact = { ...payment, idempotencyKey: operation.idempotencyKey };
    assert.equal((await reservePayment(exact)).id, operation.id);
    await assert.rejects(reservePayment({ ...exact, amount: "1" }), /different instructions/);
    await prisma.guardPolicy.update({ where: { userId }, data: { dailyUsdcMicro: 50_000_000n } });
    await assert.rejects(claimPayment(operation.id, userId), /daily token limit changed/);
    await prisma.guardPolicy.update({ where: { userId }, data: { dailyUsdcMicro: 100_000_000n } });
    await prisma.guardPolicy.update({ where: { userId }, data: { frozen: true } });
    await assert.rejects(claimPayment(operation.id, userId), /paused/);
    await prisma.guardPolicy.update({ where: { userId }, data: { frozen: false, trustedOnly: true } });
    await assert.rejects(claimPayment(operation.id, userId), /no longer approved/);
    await prisma.guardPolicy.update({ where: { userId }, data: { trustedRecipients: [`Arc_Testnet:${other}`] } });
    const claims = await Promise.allSettled([claimPayment(operation.id, userId), claimPayment(operation.id, userId)]);
    assert.equal(claims.filter((r) => r.status === "fulfilled").length, 1);
    const { runDatabaseMaintenance } = await import("@coretta/db");
    const recover = () => runDatabaseMaintenance(() => recoverExpiredPaymentClaims(new Date(2000)));
    await prisma.paymentOperation.update({ where: { id: operation.id }, data: { leaseUntil: new Date(2100, 0, 1) } });
    await recover();
    assert.equal((await prisma.paymentOperation.findUniqueOrThrow({ where: { id: operation.id } })).status, "SUBMITTING");
    await prisma.paymentOperation.update({ where: { id: operation.id }, data: { leaseUntil: new Date(0), createdAt: new Date(0) } });
    await Promise.all([recover(), recover()]);
    assert.equal((await recover()).count, 0, "the same expired claim cannot be recovered twice");
    const expired = await prisma.paymentOperation.findUniqueOrThrow({ where: { id: operation.id } });
    assert.equal(expired.leaseOwner, null);
    assert.equal(expired.leaseUntil, null);
    assert.equal(expired.failureCode, "SUBMISSION_LEASE_EXPIRED");
    assert.equal((await prisma.paymentOperation.findUniqueOrThrow({ where: { id: operation.id } })).status, "UNKNOWN");
    assert.equal((await prisma.paymentStep.findFirstOrThrow({ where: { operationId: operation.id } })).status, "UNKNOWN");
    await assert.rejects(reservePayment({ ...exact, idempotencyKey: randomUUID() }), /identical payment/);
    await assert.rejects(reservePayment({ ...exact, idempotencyKey: randomUUID(), amount: "50" }), /daily USDC/);
    const eurc = await reservePayment({ ...exact, idempotencyKey: randomUUID(), kind: "send", asset: "EURC", amount: "50" });
    assert.equal(eurc.asset, "EURC");
    let providerCalls = 0;
    const crash = { ...exact, asset: "EURC" as const, amount: "1", idempotencyKey: randomUUID() };
    await assert.rejects(runGuardedPayment(crash, async () => { providerCalls += 1; throw new Error("Transport lost after acceptance"); }, () => ({ status: "COMPLETE" })), /Funds may have moved/);
    await assert.rejects(runGuardedPayment(crash, async () => { providerCalls += 1; return {}; }, () => ({ status: "COMPLETE" })), /already been submitted/);
    assert.equal(providerCalls, 1, "an uncertain provider call must never be repeated");
    const successful = { ...crash, amount: "2", idempotencyKey: randomUUID() };
    const execute = async () => { providerCalls += 1; return { txHash: "test-hash" }; };
    await runGuardedPayment(successful, execute, (value) => ({ status: "COMPLETE", txHash: value.txHash }));
    assert.deepEqual(await runGuardedPayment(successful, execute, () => ({ status: "COMPLETE" })), { txHash: "test-hash" });
    assert.equal(providerCalls, 2, "completed request replays the saved receipt without provider submission");
    await assert.rejects(recordPaymentOutcome(operation.id, "wrong-owner", { status: "COMPLETE" }), /reconciliation/);
    assert.equal(validateRuntimeSecurity({ NODE_ENV: "development" }).devMode, true);
  } finally {
    await prisma.paymentStep.deleteMany({ where: { operation: { userId } } });
    await prisma.paymentOperation.deleteMany({ where: { userId } });
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  }
});
