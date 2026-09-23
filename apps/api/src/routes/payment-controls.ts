import type { FastifyInstance } from "fastify";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@coretta/db";
import { formatMicroToUsdc, parseUsdcToMicro, supportsCctpScaDestination, isCctpEvmTestnetChainId } from "@coretta/shared";
import { hashSessionToken } from "../lib/crypto.js";
import { paymentError } from "../services/payment-guard.js";
import { readGatewayBalances, gatewayTestnetChains } from "../services/gateway.js";
import { smartArrival, readArrivalRequest, type ArrivalProvider } from "../services/smart-arrival.js";
import { authorizeArrival, requiresWalletTransactionAuthorization } from "../services/transaction-auth.js";

const amount = z.string().regex(/^\d+(?:\.\d{1,6})?$/).refine((value) => parseUsdcToMicro(value) > 0n);
const chain = z.string().refine(isCctpEvmTestnetChainId);
const managedChain = chain.refine((value) => isCctpEvmTestnetChainId(value) && supportsCctpScaDestination(value));
const tokenHash = (value: string) => createHash("sha256").update(value).digest("hex");
const jsonSafe = (value: unknown) => JSON.parse(JSON.stringify(value, (_key, v) => typeof v === "bigint" ? v.toString() : v));

export async function registerPaymentControls(app: FastifyInstance, provider?: ArrivalProvider) {
  const arrival = smartArrival(provider);
  const requestToken = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
  app.post("/v1/payment-requests/:token/preview", async (req) => {
    const { token } = requestToken.parse(req.params);
    return arrival.preview(req.user!, token);
  });
  app.post("/v1/payment-requests/:token/pay", async (req) => {
    const { token } = requestToken.parse(req.params);
    const body = z.object({ quoteToken: z.string().min(1).max(12000), authorization: z.object({ message: z.string().max(20000), signature: z.string().max(1000) }).optional() }).strict().parse(req.body);
    if (requiresWalletTransactionAuthorization(req.user!)) {
      if (!body.authorization) throw paymentError("TRANSACTION_AUTHORIZATION_REQUIRED", "Approve this payment with your linked wallet.", 401);
      const request = await readArrivalRequest(token);
      await authorizeArrival({ user: req.user!, ...body.authorization, requestId: request.id, quoteToken: body.quoteToken });
    }
    return arrival.pay(req.user!, token, body.quoteToken);
  });
  app.get("/v1/payment-requests/:token/status", async (req) => {
    const { token } = requestToken.parse(req.params);
    const request = await readArrivalRequest(token);
    if (request.userId !== req.user!.id && request.payerId !== req.user!.id) throw paymentError("PAYMENT_NOT_FOUND", "Payment not found.", 404);
    await arrival.reconcile(request.id).catch(() => {});
    const current = await readArrivalRequest(token);
    const operation = current.operationId ? await prisma.paymentOperation.findUnique({ where: { id: current.operationId } }) : null;
    return { id: current.id, status: operation?.status === "UNKNOWN" ? "UNKNOWN" : current.status, txHash: current.txHash,
      amount: formatMicroToUsdc(current.amountMicro), asset: current.asset, chain: current.chain, paidAt: current.paidAt };
  });
  app.get("/v1/guard", async (req) => {
    const policy = await prisma.guardPolicy.findUnique({ where: { userId: req.user!.id } });
    return jsonSafe(policy ?? { frozen: false, dailyUsdcMicro: "500000000", dailyEurcMicro: "500000000",
      perPaymentMicro: "100000000", dailyPaymentCount: 50, trustedOnly: false, trustedRecipients: [], version: 0 });
  });

  app.patch("/v1/guard", async (req) => {
    const body = z.object({
      version: z.number().int().nonnegative(), frozen: z.boolean(),
      dailyUsdc: amount, dailyEurc: amount, perPayment: amount,
      dailyPaymentCount: z.number().int().min(1).max(50), trustedOnly: z.boolean(),
      trustedRecipients: z.array(z.object({ chain, address: z.string().regex(/^0x[0-9a-fA-F]{40}$/) })).max(100),
    }).parse(req.body);
    const dailyUsdcMicro = parseUsdcToMicro(body.dailyUsdc), dailyEurcMicro = parseUsdcToMicro(body.dailyEurc);
    const perPaymentMicro = parseUsdcToMicro(body.perPayment);
    if (dailyUsdcMicro > 500_000_000n || dailyEurcMicro > 500_000_000n || perPaymentMicro > 100_000_000n) {
      throw paymentError("GUARD_LIMIT_TOO_HIGH", "Guard limits can't exceed the server's testnet limits.", 422);
    }
    const trustedRecipients = [...new Set(body.trustedRecipients.map((r) => `${r.chain}:${r.address.toLowerCase()}`))].sort();
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${req.user!.id} FOR UPDATE`;
      const old = await tx.guardPolicy.findUnique({ where: { userId: req.user!.id } });
      if ((old?.version ?? 0) !== body.version) throw paymentError("GUARD_VERSION_CONFLICT", "Guard changed in another session. Reload before saving.");
      const oldTrusted = Array.isArray(old?.trustedRecipients) ? old.trustedRecipients : [];
      const relaxing = (old?.frozen && !body.frozen) || (old?.trustedOnly && !body.trustedOnly) ||
        dailyUsdcMicro > (old?.dailyUsdcMicro ?? 500_000_000n) || dailyEurcMicro > (old?.dailyEurcMicro ?? 500_000_000n) ||
        perPaymentMicro > (old?.perPaymentMicro ?? 100_000_000n) || body.dailyPaymentCount > (old?.dailyPaymentCount ?? 50) ||
        trustedRecipients.some((recipient) => !oldTrusted.includes(recipient));
      if (relaxing) {
        const session = await tx.session.findUnique({ where: { tokenHash: hashSessionToken(req.headers.authorization?.slice(7) ?? "") } });
        if (!session || session.userId !== req.user!.id || Date.now() - session.createdAt.getTime() > 300_000) {
          throw paymentError("RECENT_SIGN_IN_REQUIRED", "Sign in again before relaxing Guard limits or approving a recipient.", 401);
        }
      }
      const data = { frozen: body.frozen, dailyUsdcMicro, dailyEurcMicro, perPaymentMicro,
        dailyPaymentCount: body.dailyPaymentCount, trustedOnly: body.trustedOnly, trustedRecipients, version: body.version + 1 };
      const policy = await tx.guardPolicy.upsert({ where: { userId: req.user!.id }, create: { userId: req.user!.id, ...data }, update: data });
      await tx.auditLog.create({ data: { actorId: req.user!.id, action: "GUARD_UPDATED", metadata: JSON.stringify({ version: policy.version, frozen: policy.frozen }) } });
      return jsonSafe(policy);
    });
  });

  app.get("/v1/payments", async (req) => ({ operations: jsonSafe(await prisma.paymentOperation.findMany({
    where: { userId: req.user!.id }, orderBy: { createdAt: "desc" }, take: 100,
    select: { id: true, kind: true, asset: true, amountMicro: true, status: true, txHash: true, createdAt: true, updatedAt: true, failureCode: true },
  })) }));

  app.get("/v1/payments/:id/receipt", async (req) => {
    const { id } = z.object({ id: z.string().max(120) }).parse(req.params);
    const operation = await prisma.paymentOperation.findFirst({ where: { id, userId: req.user!.id }, include: { steps: { orderBy: { position: "asc" } } } });
    if (!operation) throw paymentError("PAYMENT_NOT_FOUND", "Payment not found.", 404);
    // Allowlist fields. Provider payloads, signatures and account identities aren't support exports.
    return { version: 1, operationId: operation.id, kind: operation.kind, asset: operation.asset,
      amount: formatMicroToUsdc(operation.amountMicro), status: operation.status, txHash: operation.txHash,
      createdAt: operation.createdAt, checkedAt: operation.updatedAt, failureCode: operation.failureCode,
      steps: operation.steps.map((step) => ({ position: step.position, kind: step.kind, status: step.status, txHash: step.txHash })) };
  });

  app.post("/v1/payments/:id/cancel", async (req) => {
    const { id } = z.object({ id: z.string().max(120) }).parse(req.params);
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${req.user!.id} FOR UPDATE`;
      const updated = await tx.paymentOperation.updateMany({ where: { id, userId: req.user!.id, status: "RESERVED" }, data: { status: "CANCELLED" } });
      if (!updated.count) throw paymentError("PAYMENT_NOT_CANCELLABLE", "Only a payment that has never been submitted can be cancelled.");
      await tx.paymentStep.updateMany({ where: { operationId: id }, data: { status: "CANCELLED" } });
      return { ok: true, status: "CANCELLED" };
    });
  });

  app.get("/v1/receive/profile", async (req) => ({ profile: await prisma.receiveProfile.findUnique({ where: { userId: req.user!.id } }) }));
  app.patch("/v1/receive/profile", async (req) => {
    const body = z.object({ version: z.number().int().nonnegative(), payId: z.string().regex(/^[a-z][a-z0-9-]{2,31}$/),
      chain: managedChain, asset: z.enum(["USDC", "EURC"]), enabled: z.boolean() }).parse(req.body);
    if (["coretta", "admin", "support", "damian"].includes(body.payId)) throw paymentError("PAY_ID_RESERVED", "Choose another Pay ID.", 422);
    if (body.asset === "EURC" && body.chain !== "Arc_Testnet") throw paymentError("RECEIVE_ASSET_UNSUPPORTED", "EURC arrival is available on Arc Testnet only.", 422);
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${req.user!.id} FOR UPDATE`;
      const wallet = await tx.wallet.findFirst({ where: { userId: req.user!.id, vendor: "circle_modular", status: "ACTIVE" } });
      if (!wallet?.vendorWalletId) throw paymentError("MANAGED_WALLET_REQUIRED", "A managed wallet is required.", 422);
      const old = await tx.receiveProfile.findUnique({ where: { userId: req.user!.id } });
      if ((old?.version ?? 0) !== body.version) throw paymentError("RECEIVE_VERSION_CONFLICT", "The receive profile changed. Reload before saving.");
      const data = { payId: body.payId, chain: body.chain, asset: body.asset, enabled: body.enabled, version: body.version + 1 };
      return tx.receiveProfile.upsert({ where: { userId: req.user!.id }, create: { userId: req.user!.id, ...data }, update: data });
    });
  });
  app.post("/v1/payment-requests", async (req) => {
    const body = z.object({ amount, asset: z.enum(["USDC", "EURC"]).optional() }).parse(req.body);
    if (parseUsdcToMicro(body.amount) > 100_000_000n) throw paymentError("AMOUNT_EXCEEDS_MAX", "Payment requests are limited to 100 tokens.", 422);
    const profile = await prisma.receiveProfile.findUnique({ where: { userId: req.user!.id } });
    if (!profile?.enabled) throw paymentError("RECEIVE_PROFILE_REQUIRED", "Enable your receive profile first.", 422);
    if (body.asset && body.asset !== profile.asset) throw paymentError("RECEIVE_ASSET_CHANGED", "Your saved receive token differs from this request. Review your Smart Arrival preferences first.", 409);
    const token = randomBytes(32).toString("base64url");
    const request = await prisma.paymentRequest.create({ data: { userId: req.user!.id, tokenHash: tokenHash(token),
      profileVersion: profile.version, chain: profile.chain, asset: profile.asset, amountMicro: parseUsdcToMicro(body.amount),
      expiresAt: new Date(Date.now() + 86_400_000) } });
    return { id: request.id, token, expiresAt: request.expiresAt, asset: request.asset, amount: body.amount,
      chain: request.chain, profileVersion: request.profileVersion };
  });
  app.get("/v1/payment-requests/:token", async (req) => {
    const { token } = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).parse(req.params);
    const request = await prisma.paymentRequest.findUnique({ where: { tokenHash: tokenHash(token) }, include: { user: { include: { receiveProfile: true, wallets: true } } } });
    if (!request || request.status !== "OPEN" || request.expiresAt <= new Date()) throw paymentError("PAYMENT_REQUEST_UNAVAILABLE", "This payment request is unavailable or expired.", 404);
    const profile = request.user.receiveProfile;
    if (!profile?.enabled || profile.version !== request.profileVersion || request.user.status !== "ACTIVE") throw paymentError("PAYMENT_REQUEST_CHANGED", "The recipient's preferences changed. Ask for a new request.");
    const wallet = request.user.wallets.find((w) => w.vendor === "circle_modular" && w.status === "ACTIVE");
    if (!wallet) throw paymentError("PAYMENT_REQUEST_UNAVAILABLE", "Recipient wallet unavailable.", 422);
    return { id: request.id, payId: profile.payId, recipientAddress: wallet.scaAddress, chain: request.chain,
      asset: request.asset, amount: formatMicroToUsdc(request.amountMicro), profileVersion: request.profileVersion,
      expiresAt: request.expiresAt, requiresSenderPreview: true };
  });

  app.get("/v1/gateway/balances", async (req, reply) => {
    try { return await readGatewayBalances(req.user!.wallets.filter((wallet) => wallet.vendor === "circle_modular").map((wallet) => wallet.scaAddress)); }
    catch { return reply.code(503).send({ code: "GATEWAY_BALANCES_UNAVAILABLE", message: "Gateway balances couldn't be verified. This isn't a zero balance." }); }
  });
  app.get("/v1/gateway/chains", async () => ({ chains: gatewayTestnetChains(), networkType: "testnet" }));
}
