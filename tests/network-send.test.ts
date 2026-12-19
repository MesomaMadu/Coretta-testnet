import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { CCTP_EVM_TESTNET_DESTINATIONS, supportsCctpScaDestination } from "@coretta/shared";
import { parseUserIntent } from "../apps/landing/src/lib/agent/intent-parser";
import { emailAddressQuestion } from "../apps/landing/src/lib/agent/send-language";
import { lockArrivalFee } from "../apps/api/src/services/arrival-fees";

test("same-network send phrasing retains every supported chain and never silently falls back", () => {
  let cases = 0;
  for (const chain of CCTP_EVM_TESTNET_DESTINATIONS.filter((c) => supportsCctpScaDestination(c.id))) {
    for (const alias of chain.aliases) for (const verb of ["send", "transfer", "pay", "wire", "dispatch", "remit"])
      for (const prefix of ["", "please ", "can you ", "I want to ", "help me to "])
        for (const preposition of ["on", "from", "via", "using", "over"])
          for (const recipient of ["alice@example.invalid", `0x${"1".repeat(40)}`]) {
            for (const prompt of [`${prefix}${verb} 1 USDC ${preposition} ${alias} to ${recipient}`, `${prefix}${verb} 1 USDC to ${recipient} ${preposition} ${alias}`]) {
              const result = parseUserIntent(prompt);
              assert.equal(result.ok, true, prompt);
              if (!result.ok) continue;
              assert.equal(result.preview.action, "sendUSDC", prompt);
              assert.equal(result.preview.sourceChain, chain.id, prompt);
              assert.equal(result.preview.destinationChain, chain.id, prompt);
              assert.equal(result.preview.recipient, recipient, prompt);
              cases++;
            }
          }
  }
  assert.ok(cases > 10_000);
  for (const prompt of ["send 1 usdc on solana to alice@example.invalid", "send 1 usdc from solana to alice@example.invalid",
    "send 1 usdc on base mainnet to alice@example.invalid", "send 1 eurc on base to alice@example.invalid",
    "send 1 usdc on linea to alice@example.invalid", "send 1 usdc on base from avalanche to alice@example.invalid"]) assert.equal(parseUserIntent(prompt).ok, false, prompt);
  const bridge = parseUserIntent("bridge 1 usdc from base to arc");
  assert.equal(bridge.ok && bridge.preview.action, "bridgeUSDC");
  assert.equal(bridge.ok && bridge.preview.sourceChain, "Base_Sepolia");
  const email = parseUserIntent("send 1 usdc to base@example.invalid");
  assert.equal(email.ok && email.preview.recipient, "base@example.invalid");
});

test("email address questions are read-only and don't steal payment instructions", () => {
  for (const text of ["fetch the address for alice@example.invalid", "does alice@example.invalid have a smart wallet yet?",
    "what wallet is associated with alice@example.invalid", "is alice@example.invalid registered on coretta?"]) {
    assert.deepEqual(emailAddressQuestion(text), ["alice@example.invalid"]);
  }
  assert.equal(emailAddressQuestion("send 1 usdc on base to alice@example.invalid"), null);
});

const url = new URL(process.env.DATABASE_URL ?? "postgresql://invalid.invalid/no-tests");
const local = url.hostname === "127.0.0.1" && url.port === "45532" && url.pathname === "/coretta_test";
test("network sends resolve verified emails, fail closed, bind quotes and reconcile exact transfers", { skip: !local }, async () => {
  const { prisma } = await import("@coretta/db");
  const { registerNetworkSend } = await import("../apps/api/src/routes/network-send");
  const { networkSendProvider } = await import("../apps/api/src/services/network-send");
  const users = [0, 1, 2].map(() => `send-test-${randomUUID()}`);
  const emails = users.map((id) => `${id}@example.invalid`);
  let balance = 50_000_000n, native = 100n * 10n ** 18n, verified = false, unavailable = false, uncertain = false;
  const submissions: Parameters<typeof networkSendProvider.submit>[0][] = [];
  const provider = { ...networkSendProvider,
    balance: async () => { if (unavailable) throw new Error("fixture RPC unavailable"); return balance; },
    nativeBalance: async () => native,
    fee: async () => lockArrivalFee({ gasLimit: "21000", gasPrice: "1" }),
    risk: async ({ address, chain }: { address: string; chain: string }) => ({ address, chain, allowed: true, category: "known_coretta_wallet" as const, message: "fixture" }),
    submit: async (input: Parameters<typeof networkSendProvider.submit>[0]) => { submissions.push(input); if (uncertain) throw new Error("fixture lost provider response"); return randomUUID(); },
    status: async () => ({ state: "COMPLETE", txHash: `0x${"a".repeat(64)}` }), verifyTransfer: async () => verified,
  };
  const app = Fastify();
  app.addHook("preHandler", async (req) => { req.user = await prisma.user.findUniqueOrThrow({ where: { id: users[0] }, include: { wallets: true, identities: true, limits: true } }); });
  app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, _req, reply) => reply.code(error.statusCode ?? 503).send({ code: error.code, message: error.message }));
  await registerNetworkSend(app, provider);
  const call = (path: string, payload: object) => app.inject({ method: "POST", url: path, payload });
  try {
    for (let i = 0; i < users.length; i++) await prisma.user.create({ data: { id: users[i],
      identities: { create: { type: "email", normalizedValue: emails[i], verifiedAt: new Date() } },
      ...(i < 2 ? { wallets: { create: { scaAddress: `0x12345678${randomUUID().replace(/-/g, "")}`, vendorWalletId: randomUUID() } } } : {}) } });
    const lookup = async (email: string) => (await call("/v1/recipients/email/lookup", { email })).json();
    assert.equal((await lookup(emails[1].toUpperCase())).status, "ready");
    assert.equal((await lookup(emails[2])).status, "wallet_missing");
    assert.equal((await lookup(`${randomUUID()}@example.invalid`)).status, "unresolved");
    const input = { chain: "Base_Sepolia", amount: "1.000001", asset: "USDC", recipient: emails[1] };
    assert.equal((await call("/v1/sends/preview", { ...input, recipient: emails[2] })).statusCode, 422);
    assert.equal(await prisma.wallet.count({ where: { userId: users[2] } }), 0);
    for (const chain of CCTP_EVM_TESTNET_DESTINATIONS.filter((c) => supportsCctpScaDestination(c.id))) assert.equal((await call("/v1/sends/preview", { ...input, chain: chain.id })).statusCode, 200, chain.id);
    const quote = (await call("/v1/sends/preview", input)).json();
    assert.equal(submissions.length, 0);
    assert.equal((await call("/v1/sends/pay", { ...input, chain: "Arbitrum_Sepolia", quoteToken: quote.quoteToken })).statusCode, 409);
    assert.equal((await call("/v1/sends/pay", { ...input, amount: "2", quoteToken: quote.quoteToken })).statusCode, 409);
    await prisma.guardPolicy.create({ data: { userId: users[0], frozen: true } });
    assert.equal((await call("/v1/sends/pay", { ...input, quoteToken: quote.quoteToken })).statusCode, 403);
    assert.equal(submissions.length, 0);
    await prisma.guardPolicy.update({ where: { userId: users[0] }, data: { frozen: false } });
    const sent = await call("/v1/sends/pay", { ...input, quoteToken: quote.quoteToken });
    assert.equal(sent.statusCode, 200, sent.body);
    assert.equal(sent.json().status, "PENDING");
    assert.equal(submissions[0].chain, input.chain);
    assert.equal(submissions[0].amountMicro, 1_000_001n);
    await call("/v1/sends/pay", { ...input, quoteToken: quote.quoteToken });
    assert.equal(submissions.length, 1, "same quote must not submit twice");
    const receipt = async () => (await app.inject({ method: "GET", url: `/v1/sends/${sent.json().operationId}` })).json();
    assert.equal((await receipt()).status, "PENDING");
    verified = true;
    assert.equal((await receipt()).status, "COMPLETE");
    balance = 0n;
    assert.equal((await call("/v1/sends/preview", input)).json().code, "INSUFFICIENT_TOKEN_BALANCE");
    balance = 50_000_000n; native = 0n;
    assert.equal((await call("/v1/sends/preview", input)).json().code, "INSUFFICIENT_GAS");
    native = 10n ** 18n; unavailable = true;
    assert.equal((await call("/v1/sends/preview", input)).statusCode, 503);
    assert.equal(submissions.length, 1);
    unavailable = false;
    const changed = (await call("/v1/sends/preview", input)).json();
    await prisma.identity.updateMany({ where: { userId: users[1] }, data: { verifiedAt: null } });
    assert.equal((await call("/v1/sends/pay", { ...input, quoteToken: changed.quoteToken })).statusCode, 422);
    assert.equal((await lookup(emails[1])).status, "unresolved");
    assert.equal(submissions.length, 1);
    await prisma.identity.updateMany({ where: { userId: users[1] }, data: { verifiedAt: new Date() } });
    const secondInput = { ...input, amount: "2" };
    const secondQuote = (await call("/v1/sends/preview", secondInput)).json();
    uncertain = true;
    assert.equal((await call("/v1/sends/pay", { ...secondInput, quoteToken: secondQuote.quoteToken })).statusCode, 409);
    const uncertainReplay = await call("/v1/sends/pay", { ...secondInput, quoteToken: secondQuote.quoteToken });
    assert.equal(uncertainReplay.json().status, "UNKNOWN");
    assert.equal(submissions.length, 2, "lost provider responses cannot trigger a second submission");
  } finally {
    await app.close();
    await prisma.paymentStep.deleteMany({ where: { operation: { userId: { in: users } } } });
    await prisma.paymentOperation.deleteMany({ where: { userId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  }
});
