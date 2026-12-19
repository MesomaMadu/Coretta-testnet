import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { isAddress, parseUnits, type Address, type Hex } from "viem";
import { prisma } from "@coretta/db";
import { config } from "../config.js";
import type { AuthUser } from "../types.js";
import { issuePaymentQuote, verifyPaymentQuote } from "../lib/payment-quote.js";
import { lockArrivalFee } from "../services/arrival-fees.js";
import { ensureCircleScaDestination, getCircleClient } from "../services/circle.js";
import { displayMarket, earnCall, pool, readMarket, token, verifiedEarnReceipt } from "../services/earn.js";
import { assertGuardActive, paymentError, runGuardedPayment } from "../services/payment-guard.js";
import { authorizeEarn, requiresWalletTransactionAuthorization } from "../services/transaction-auth.js";
import { getCircleTransactionStatus } from "../services/transactions.js";

const chain = "Ethereum_Sepolia";
const input = z.object({ action: z.enum(["approve", "supply", "withdraw", "revoke"]),
  amount: z.string().max(16).regex(/^\d+(\.\d{1,6})?$/), riskAccepted: z.literal(true) }).strict();

function account(user: AuthUser) {
  const wallet = user.wallets.find(w => w.status === "ACTIVE" && w.vendor === "circle_modular" && w.vendorWalletId);
  if (!wallet?.vendorWalletId || !isAddress(wallet.scaAddress))
    throw paymentError("EARN_WALLET_REQUIRED", "Earn requires an active Coretta managed wallet.", 422);
  return { owner: wallet.scaAddress as Address, vendorWalletId: wallet.vendorWalletId };
}

async function current(user: AuthUser) {
  const { owner, vendorWalletId } = account(user);
  const market = await readMarket(owner).catch(() => {
    throw paymentError("EARN_UNAVAILABLE", "Couldn't verify the Aave Sepolia market. Try again shortly.", 503);
  });
  return { owner, vendorWalletId, market };
}

async function recent(userId: string) {
  const operation = await prisma.paymentOperation.findFirst({ where: { userId, kind: { startsWith: "earn-" },
    status: { in: ["SUBMITTING", "UNKNOWN", "PENDING", "RESERVED"] } }, orderBy: { createdAt: "desc" } });
  if (!operation) {
    return prisma.paymentOperation.findFirst({ where: { userId, kind: { startsWith: "earn-" } },
      orderBy: { createdAt: "desc" }, select: { id: true, kind: true, status: true, txHash: true } });
  }
  const { id, kind, status, providerRef } = operation;
  if (providerRef && ["PENDING", "UNKNOWN"].includes(status)) {
    const result = await getCircleTransactionStatus(providerRef);
    const owner = (operation.requestJson as { recipientAddress: string }).recipientAddress;
    const failed = ["FAILED", "DENIED", "CANCELLED"].includes(result.state);
    const complete = result.state === "COMPLETE" && result.txHash && await verifiedEarnReceipt(
      result.txHash as Hex, kind, owner, operation.amountMicro);
    if (complete || failed) {
      const data = { status: failed ? "FAILED" : "COMPLETE", txHash: result.txHash };
      await prisma.$transaction(async tx => {
        await tx.paymentOperation.update({ where: { id }, data });
        await tx.paymentStep.updateMany({ where: { operationId: id }, data });
      });
      return { id, kind, ...data };
    }
  }
  return { id, kind, status };
}

async function prepare(user: AuthUser, body: z.infer<typeof input>) {
  await assertGuardActive(user.id);
  const previous = await recent(user.id);
  if (previous && !["COMPLETE", "FAILED"].includes(previous.status))
    throw paymentError("EARN_PENDING", "An Earn action still needs verification. Refresh its status before starting another.");
  const { owner, vendorWalletId, market } = await current(user);
  const amount = parseUnits(body.amount, 6);
  const call = earnCall(body.action, amount, owner, market);
  const estimate = await getCircleClient().estimateContractExecutionFee({
    source: { blockchain: "ETH-SEPOLIA", sourceAddress: owner }, ...call,
  }).then(r => lockArrivalFee(r.data?.medium ?? {})).catch(() => {
    throw paymentError("EARN_FEE_UNAVAILABLE", "Couldn't verify this action's network fee. Refresh the market and try again.", 503);
  });
  if (market.gas < estimate.ceilingWei) throw paymentError("EARN_GAS", "You need enough Sepolia ETH for the network fee.", 422);
  const request = { chain, owner, token, pool, action: body.action, amount: body.amount };
  return { owner, vendorWalletId, estimate, call, request, gas: market.gas };
}

export async function registerEarn(app: FastifyInstance) {
  app.get("/v1/earn", async req => {
    const user = req.user!;
    const operation = await recent(user.id);
    const { owner, market } = await current(user);
    return { ...displayMarket(market, owner), operation };
  });
  app.post("/v1/earn/preview", async req => {
    const user = req.user!;
    const body = input.parse(req.body);
    const { estimate, request } = await prepare(user, body);
    return { ...request, ...issuePaymentQuote(config.sessionSecret, { userId: user.id, kind: "earn",
      request, maximumFee: JSON.stringify(estimate.fee) }), gasCeiling: estimate.executionGasCeiling,
      signatureRequired: requiresWalletTransactionAuthorization(user) };
  });
  app.post("/v1/earn/confirm", async req => {
    const user = req.user!;
    const body = input.extend({ quoteToken: z.string().max(12000),
      authorization: z.object({ message: z.string().max(20000), signature: z.string().max(1000) }).optional() }).parse(req.body);
    const { owner } = account(user);
    const expected = { userId: user.id, kind: "earn" as const,
      request: { owner, token, pool, chain, action: body.action, amount: body.amount } };
    const quote = verifyPaymentQuote(config.sessionSecret, body.quoteToken, expected);
    if (requiresWalletTransactionAuthorization(user)) {
      if (!body.authorization) throw paymentError("EARN_SIGNATURE", "Sign with your linked wallet.", 401);
      try { await authorizeEarn({ user, ...body.authorization, quoteToken: body.quoteToken }); }
      catch { throw paymentError("EARN_SIGNATURE", "The wallet signature wasn't valid. Review again.", 401); }
    }
    const { vendorWalletId, call, estimate, gas } = await prepare(user, body);
    const fee = JSON.parse(quote.maximumFee!);
    const ceiling = lockArrivalFee(fee.config);
    if (gas < ceiling.ceilingWei || estimate.ceilingWei > ceiling.ceilingWei || BigInt(estimate.fee.config.gasLimit) > BigInt(ceiling.fee.config.gasLimit))
      throw paymentError("EARN_FEE_CHANGED", "The network fee changed. Review a new quote.");
    const digest = createHash("sha256").update(body.quoteToken.split(".")[0]!).digest("hex");
    const idempotencyKey = "earn:" + digest;
    const providerKey = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
    return runGuardedPayment({ userId: user.id, idempotencyKey, kind: `earn-${body.action}`, asset: "USDC",
      amount: body.amount, recipientAddress: owner, sourceChain: chain, destinationChain: chain }, async () => {
      const source = await ensureCircleScaDestination({ vendorWalletId, scaAddress: owner, destinationChain: chain });
      verifyPaymentQuote(config.sessionSecret, body.quoteToken, expected);
      const result = await getCircleClient().createContractExecutionTransaction({
        walletId: source.walletId, ...call, fee: ceiling.fee, idempotencyKey: providerKey,
      });
      if (!result.data?.id) throw new Error("EARN_PENDING");
      return { status: "PENDING" as const, providerRef: result.data.id };
    }, result => result);
  });
}
