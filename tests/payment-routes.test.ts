import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";

const url = new URL(process.env.DATABASE_URL ?? "postgresql://invalid.invalid/not-a-test");
const local = url.hostname === "127.0.0.1" && url.port === "55432" && url.pathname === "/coretta_test";

test("payment controls enforce ownership, optimistic versions, recent sign-in and request expiry", { skip: !local }, async () => {
  const { prisma } = await import("@coretta/db");
  const { registerPaymentControls } = await import("../apps/api/src/routes/payment-controls");
  const { hashSessionToken } = await import("../apps/api/src/lib/crypto");
  const { reservePayment, claimPayment } = await import("../apps/api/src/services/payment-guard");
  const users = [`routes-test-${randomUUID()}`, `routes-test-${randomUUID()}`];
  const token = randomUUID();
  const payId = `test-${randomUUID().slice(0, 12)}`;
  const app = Fastify();
  // An isolated route harness supplies fixture identities. It isn't a production auth bypass.
  app.addHook("preHandler", async (req) => {
    req.user = await prisma.user.findUniqueOrThrow({ where: { id: req.headers["x-test-user"] === "second" ? users[1] : users[0] }, include: { wallets: true, identities: true } }) as typeof req.user;
  });
  app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, _req, reply) => {
    reply.code(error.statusCode ?? 422).send({ code: error.code, message: error.message });
  });
  await registerPaymentControls(app);
  try {
    for (const userId of users) await prisma.user.create({ data: { id: userId, wallets: { create: {
      scaAddress: `0x11111111${randomUUID().replace(/-/g, "")}`, vendorWalletId: randomUUID() } } } });
    await prisma.session.create({ data: { userId: users[0], tokenHash: hashSessionToken(token), expiresAt: new Date(Date.now() + 3600000), createdAt: new Date(0) } });
    const headers = { authorization: `Bearer ${token}` };
    const initial = await app.inject({ url: "/v1/guard" });
    assert.equal(initial.json().version, 0);
    const policy = { version: 0, frozen: true, dailyUsdc: "20", dailyEurc: "20", perPayment: "10", dailyPaymentCount: 10, trustedOnly: true, trustedRecipients: [] };
    assert.equal((await app.inject({ method: "PATCH", url: "/v1/guard", headers, payload: policy })).statusCode, 200);
    assert.equal((await app.inject({ method: "PATCH", url: "/v1/guard", headers, payload: policy })).statusCode, 409);
    assert.equal((await app.inject({ method: "PATCH", url: "/v1/guard", headers, payload: { ...policy, version: 1, frozen: false } })).statusCode, 401);
    await prisma.session.update({ where: { tokenHash: hashSessionToken(token) }, data: { createdAt: new Date() } });
    assert.equal((await app.inject({ method: "PATCH", url: "/v1/guard", headers, payload: { ...policy, version: 1, frozen: false, trustedOnly: false } })).statusCode, 200);

    const op = await reservePayment({ userId: users[0], kind: "send", idempotencyKey: randomUUID(), asset: "USDC", amount: "1", sourceChain: "Arc_Testnet", destinationChain: "Arc_Testnet", recipientAddress: "0x2222222222222222222222222222222222222222" });
    const receipt = await app.inject({ url: `/v1/payments/${op.id}/receipt` });
    assert.equal(receipt.statusCode, 200);
    for (const key of ["resultJson", "requestJson", "providerRef", "userId", "recipientAddress", "leaseOwner"]) assert.equal(key in receipt.json(), false);
    assert.equal((await app.inject({ url: `/v1/payments/${op.id}/receipt`, headers: { "x-test-user": "second" } })).statusCode, 404);
    assert.equal((await app.inject({ method: "POST", url: `/v1/payments/${op.id}/cancel`, headers: { "x-test-user": "second" } })).statusCode, 409);
    assert.equal((await app.inject({ method: "POST", url: `/v1/payments/${op.id}/cancel` })).statusCode, 200);
    await assert.rejects(claimPayment(op.id, users[0]), /already been submitted/);

    const profile = { version: 0, payId, chain: "Arc_Testnet", asset: "USDC", enabled: true };
    assert.equal((await app.inject({ method: "PATCH", url: "/v1/receive/profile", payload: profile })).statusCode, 200);
    const created = await app.inject({ method: "POST", url: "/v1/payment-requests", payload: { amount: "2.5" } });
    assert.equal(created.statusCode, 200);
    const reference = created.json().token;
    assert.equal((await app.inject({ url: `/v1/payment-requests/${reference}`, headers: { "x-test-user": "second" } })).json().amount, "2.5");
    await prisma.paymentRequest.update({ where: { id: created.json().id }, data: { expiresAt: new Date(0) } });
    assert.equal((await app.inject({ url: `/v1/payment-requests/${reference}` })).statusCode, 404);
    const fresh = await app.inject({ method: "POST", url: "/v1/payment-requests", payload: { amount: "2" } });
    await app.inject({ method: "PATCH", url: "/v1/receive/profile", payload: { ...profile, version: 1, enabled: false } });
    assert.equal((await app.inject({ url: `/v1/payment-requests/${fresh.json().token}` })).statusCode, 409);
  } finally {
    await app.close();
    await prisma.paymentRequest.deleteMany({ where: { userId: { in: users } } });
    await prisma.paymentStep.deleteMany({ where: { operation: { userId: { in: users } } } });
    await prisma.paymentOperation.deleteMany({ where: { userId: { in: users } } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  }
});
