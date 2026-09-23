import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { lockArrivalFee } from "../apps/api/src/services/arrival-fees";

const url = new URL(process.env.DATABASE_URL ?? "postgresql://invalid.invalid/no-tests");
const local = url.hostname === "127.0.0.1" && url.port === "55432" && url.pathname === "/coretta_test";

test("Smart Arrival fee locks use exact integer arithmetic and reject incomplete estimates", () => {
  const locked = lockArrivalFee({ gasLimit: "21000", maxFee: "1.5", priorityFee: "0.01" });
  assert.equal(locked.ceilingWei, 31_500_000_000_000n);
  assert.equal(locked.executionGasCeiling, "0.0000315");
  assert.equal(locked.fee.type, "absolute");
  assert.equal(lockArrivalFee({ gasLimit: "21000", gasPrice: "1" }).fee.type, "gas");
  for (const estimate of [{}, { gasLimit: "-1", gasPrice: "1" }, { gasLimit: "21000", maxFee: "1" },
    { gasLimit: "21000", maxFee: "1", priorityFee: "2" }, { gasLimit: "21000", gasPrice: "NaN" }]) assert.throws(() => lockArrivalFee(estimate));
});

test("Smart Arrival stages exact payments, binds quotes, enforces Guard, and settles only verified transfers", { skip: !local }, async () => {
  const { prisma, runDatabaseRequest, bindDatabaseUser } = await import("@coretta/db");
  const { registerPaymentControls } = await import("../apps/api/src/routes/payment-controls");
  const { arrivalProvider } = await import("../apps/api/src/services/smart-arrival");
  const users = [0, 1, 2].map(() => `arrival-test-${randomUUID()}`);
  let balance = 0n, verified = false, uncertain = false;
  const submissions: Parameters<typeof arrivalProvider.submit>[0][] = [];
  const provider = { ...arrivalProvider,
    balance: async () => balance,
    fee: async () => lockArrivalFee({ gasLimit: "21000", maxFee: "1", priorityFee: "0.01" }),
    risk: async ({ address, chain }: { address: string; chain: string }) => ({ address, chain, allowed: true, category: "known_coretta_wallet" as const, message: "fixture" }),
    submit: async (input: Parameters<typeof arrivalProvider.submit>[0]) => { submissions.push(input); if (uncertain) throw new Error("fixture timeout after provider acceptance"); return randomUUID(); },
    status: async () => ({ state: "COMPLETE", txHash: `0x${"a".repeat(64)}` }),
    verifyTransfer: async () => verified,
  };
  const app = Fastify();
  app.addHook("preHandler", async (req) => {
    const index = Number(req.headers["x-fixture-user"] ?? 0);
    req.user = await prisma.user.findUniqueOrThrow({ where: { id: users[index] }, include: { wallets: true, identities: true, limits: true } });
  });
  app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, _req, reply) => reply.code(error.statusCode ?? 422).send({ code: error.code, message: error.message }));
  await registerPaymentControls(app, provider);
  const call = (user: number, method: "GET" | "POST" | "PATCH", path: string, payload?: object) => app.inject({ method, url: path, headers: { "x-fixture-user": String(user) }, ...(payload ? { payload } : {}) });
  try {
    for (const id of users) await prisma.user.create({ data: { id, wallets: { create: { scaAddress: `0x12345678${randomUUID().replace(/-/g, "")}`, vendorWalletId: randomUUID() } },
      identities: { create: { type: "email", normalizedValue: `${randomUUID()}@example.invalid`, verifiedAt: new Date() } } } });
    const profile = { version: 0, payId: `test-${randomUUID().slice(0, 12)}`, chain: "Base_Sepolia", asset: "USDC", enabled: true };
    assert.equal((await call(0, "PATCH", "/v1/receive/profile", profile)).statusCode, 200);
    assert.equal((await call(0, "POST", "/v1/payment-requests", { amount: "10", asset: "EURC" })).statusCode, 409);
    const create = async () => {
      const response = await call(0, "POST", "/v1/payment-requests", { amount: "10.000001" });
      assert.equal(response.statusCode, 200); return response.json() as { token: string; id: string };
    };
    const request = await create(), path = `/v1/payment-requests/${request.token}`;
    assert.equal((await call(0, "POST", `${path}/preview`)).statusCode, 422, "self-payment rejected");
    const preparation = await call(1, "POST", `${path}/preview`);
    assert.equal(preparation.json().stage, "PREPARATION_REQUIRED");
    assert.equal(preparation.json().shortfall, "10.000001");
    assert.equal(preparation.json().quoteToken, undefined);
    assert.equal(submissions.length, 0, "preparation preview cannot submit funds");
    balance = 50_000_000n;
    const quote = (await call(1, "POST", `${path}/preview`)).json();
    assert.equal(quote.stage, "FINAL_REVIEW");
    assert.equal(quote.amount, "10.000001");
    assert.equal((await call(2, "POST", `${path}/pay`, { quoteToken: quote.quoteToken })).statusCode, 409, "quote bound to sender");
    assert.equal((await call(1, "POST", `${path}/pay`, { quoteToken: quote.quoteToken, amount: "1" })).statusCode, 422, "client cannot override amount");
    await prisma.guardPolicy.create({ data: { userId: users[1], frozen: true } });
    assert.equal((await call(1, "POST", `${path}/pay`, { quoteToken: quote.quoteToken })).statusCode, 403);
    assert.equal(submissions.length, 0);
    await prisma.guardPolicy.update({ where: { userId: users[1] }, data: { frozen: false } });
    const otherQuote = (await call(2, "POST", `${path}/preview`)).json();
    await Promise.all([call(1, "POST", `${path}/pay`, { quoteToken: quote.quoteToken }), call(2, "POST", `${path}/pay`, { quoteToken: otherQuote.quoteToken })]);
    assert.equal(submissions.length, 1, "only one sender can claim a request");
    assert.equal(submissions[0].amountMicro, 10_000_001n);
    assert.equal(submissions[0].chain, "Base_Sepolia");
    assert.equal(submissions[0].fee.type, "absolute");
    const saved = await prisma.paymentRequest.findUniqueOrThrow({ where: { id: request.id } });
    const payer = users.indexOf(saved.payerId!);
    assert.equal((await call(payer, "GET", `${path}/status`)).json().status, "PENDING", "provider COMPLETE alone cannot mark paid");
    verified = true;
    assert.equal((await call(0, "GET", `${path}/status`)).json().status, "PAID");
    assert.ok((await prisma.paymentRequest.findUniqueOrThrow({ where: { id: request.id } })).paidAt);
    assert.equal((await call(1, "POST", `${path}/pay`, { quoteToken: quote.quoteToken })).statusCode, 409);
    assert.equal(submissions.length, 1);

    const changed = await create(), changedPath = `/v1/payment-requests/${changed.token}`;
    const stale = (await call(1, "POST", `${changedPath}/preview`)).json();
    await call(0, "PATCH", "/v1/receive/profile", { ...profile, version: 1 });
    assert.equal((await call(1, "POST", `${changedPath}/pay`, { quoteToken: stale.quoteToken })).statusCode, 409);
    assert.equal(submissions.length, 1);

    const pending = await create(), pendingPath = `/v1/payment-requests/${pending.token}`;
    const uncertainQuote = (await call(1, "POST", `${pendingPath}/preview`)).json();
    uncertain = true;
    assert.equal((await call(1, "POST", `${pendingPath}/pay`, { quoteToken: uncertainQuote.quoteToken })).statusCode, 409);
    assert.equal((await call(1, "GET", `${pendingPath}/status`)).json().status, "UNKNOWN");
    assert.equal((await call(1, "POST", `${pendingPath}/pay`, { quoteToken: uncertainQuote.quoteToken })).statusCode, 409);
    assert.equal(submissions.length, 2, "uncertain acceptance must never be blindly retried");

    const { generatePrivateKey, privateKeyToAccount } = await import("viem/accounts");
    const { buildTransactionAuthorizationMessage, ARC_TESTNET_CHAIN_ID } = await import("@coretta/shared");
    const { authorizeArrival } = await import("../apps/api/src/services/transaction-auth");
    const signer = privateKeyToAccount(generatePrivateKey());
    await prisma.identity.create({ data: { userId: users[2], type: "wallet", normalizedValue: signer.address.toLowerCase(), verifiedAt: new Date() } });
    const signedRequest = await create(), signedPath = `/v1/payment-requests/${signedRequest.token}`;
    const signedQuote = (await call(2, "POST", `${signedPath}/preview`)).json();
    assert.equal((await call(2, "POST", `${signedPath}/pay`, { quoteToken: signedQuote.quoteToken })).statusCode, 401);
    const message = buildTransactionAuthorizationMessage({ address: signer.address, chainId: ARC_TESTNET_CHAIN_ID,
      intent: { action: "arrival", requestId: signedRequest.id, quoteToken: signedQuote.quoteToken, nonce: randomUUID() } });
    const signature = await signer.signMessage({ message });
    const signedUser = await prisma.user.findUniqueOrThrow({ where: { id: users[2] }, include: { wallets: true, identities: true, limits: true } });
    const authorization = { user: signedUser, message, signature, requestId: signedRequest.id, quoteToken: signedQuote.quoteToken };
    await assert.rejects(authorizeArrival({ ...authorization, quoteToken: "changed" }), /INTENT_MISMATCH/);
    await runDatabaseRequest(async () => {
      bindDatabaseUser(signedUser.id);
      await authorizeArrival(authorization);
      await assert.rejects(authorizeArrival(authorization), /REPLAYED/);
    });
    assert.equal(submissions.length, 2, "authorization checks don't move funds");
  } finally {
    await app.close();
    await prisma.paymentRequest.deleteMany({ where: { userId: { in: users } } });
    await prisma.paymentStep.deleteMany({ where: { operation: { userId: { in: users } } } });
    await prisma.paymentOperation.deleteMany({ where: { userId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  }
});
