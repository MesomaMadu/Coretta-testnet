import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { networkSend, type NetworkSendProvider } from "../services/network-send.js";
import { lookupEmailRecipient, limitRecipientLookup } from "../services/recipient-resolution.js";
import { authorizeNetworkSend, requiresWalletTransactionAuthorization } from "../services/transaction-auth.js";
import { paymentError } from "../services/payment-guard.js";

const input = z.object({ chain: z.string().max(80), asset: z.enum(["USDC", "EURC"]),
  amount: z.string().max(30), recipient: z.string().trim().max(254).refine((value) => /^0x[0-9a-fA-F]{40}$/.test(value) || z.string().email().safeParse(value).success) });
export async function registerNetworkSend(app: FastifyInstance, provider?: NetworkSendProvider) {
  const sends = networkSend(provider);
  app.post("/v1/recipients/email/lookup", async (req) => {
    limitRecipientLookup(req.user!.id);
    const body = z.object({ email: z.string().email().max(254), chain: z.string().max(80).default("Arc_Testnet") }).strict().parse(req.body);
    const result = await lookupEmailRecipient(body.email, body.chain);
    return result.status === "ready" ? { status: result.status, address: result.address, chain: body.chain, checkedAt: new Date().toISOString() }
      : { status: result.status, message: result.message, checkedAt: new Date().toISOString() };
  });
  app.post("/v1/sends/preview", async (req) => {
    const body = input.strict().parse(req.body);
    if (body.recipient.includes("@")) limitRecipientLookup(req.user!.id);
    return sends.preview(req.user!, body);
  });
  app.post("/v1/sends/pay", async (req) => {
    const body = input.extend({ quoteToken: z.string().max(12000), authorization: z.object({ message: z.string().max(20000), signature: z.string().max(1000) }).optional() }).strict().parse(req.body);
    if (requiresWalletTransactionAuthorization(req.user!)) {
      if (!body.authorization) throw paymentError("TRANSACTION_AUTHORIZATION_REQUIRED", "Confirm this send with your linked wallet.", 401);
      try { await authorizeNetworkSend({ user: req.user!, ...body.authorization, quoteToken: body.quoteToken }); }
      catch { throw paymentError("TRANSACTION_AUTHORIZATION_INVALID", "This wallet approval is invalid, expired, or already used. Review the payment again.", 401); }
    }
    return sends.pay(req.user!, body, body.quoteToken);
  });
  app.get("/v1/sends/:id", async (req) => {
    const { id } = z.object({ id: z.string().max(120) }).parse(req.params);
    return sends.reconcile(id, req.user!.id);
  });
}
