import { createHash } from "node:crypto";
import { prisma } from "@coretta/db";
import { isCctpEvmTestnetChainId, supportsCctpScaDestination, parseUsdcToMicro } from "@coretta/shared";
import { createPublicClient, http, type Address } from "viem";
import type { AuthUser } from "../types.js";
import { config } from "../config.js";
import { issuePaymentQuote, verifyPaymentQuote } from "../lib/payment-quote.js";
import { arrivalProvider, type ArrivalProvider } from "./smart-arrival.js";
import { getCctpChainDefinition } from "./cctp.js";
import { paymentError, runGuardedPayment } from "./payment-guard.js";
import { requireEmailRecipient } from "./recipient-resolution.js";

export type NetworkSendInput = { chain: string; asset: "USDC" | "EURC"; amount: string; recipient: string };
export const networkSendProvider = { ...arrivalProvider,
  async nativeBalance(chain: string, address: string) {
    const definition = getCctpChainDefinition(chain);
    const rpc = chain === "Arc_Testnet" ? config.arcRpcUrl : definition.rpcEndpoints[0];
    const client = createPublicClient({ transport: http(rpc, { timeout: 5000, retryCount: 0 }) });
    if (await client.getChainId() !== definition.chainId) throw paymentError("RPC_CHAIN_MISMATCH", "The network connection couldn't be verified.", 503);
    return client.getBalance({ address: address as Address });
  },
};
export type NetworkSendProvider = ArrivalProvider & Pick<typeof networkSendProvider, "nativeBalance">;
const digest = (text: string) => createHash("sha256").update(text).digest("hex");

export function networkSend(provider: NetworkSendProvider = networkSendProvider) {
  async function context(user: AuthUser, input: NetworkSendInput) {
    if (!isCctpEvmTestnetChainId(input.chain) || !supportsCctpScaDestination(input.chain)) throw paymentError("SEND_CHAIN_UNSUPPORTED", "Managed-wallet sends aren't available on this network.", 422);
    if (input.asset !== "USDC" && (input.asset !== "EURC" || input.chain !== "Arc_Testnet")) throw paymentError("SEND_ASSET_UNSUPPORTED", "This network supports USDC sends. EURC sends currently use Arc.", 422);
    if (!/^\d+(?:\.\d{1,6})?$/.test(input.amount)) throw paymentError("INVALID_AMOUNT", "Use a positive amount with up to six decimals.", 422);
    const amountMicro = parseUsdcToMicro(input.amount);
    if (amountMicro <= 0n || amountMicro > 100_000_000n) throw paymentError("INVALID_AMOUNT", "Send between 0.000001 and 100 tokens.", 422);
    const sender = user.wallets.find((w) => w.status === "ACTIVE" && w.vendor === "circle_modular" && w.vendorWalletId);
    if (!sender || user.status !== "ACTIVE" || user.kycTier < 1) throw paymentError("MANAGED_WALLET_REQUIRED", "An active managed Coretta wallet is required for this send.", 422);
    const recipient = input.recipient.includes("@") ? (await requireEmailRecipient(input.recipient, input.chain)).address : input.recipient;
    if (!/^0x[0-9a-fA-F]{40}$/.test(recipient) || /^0x0{40}$/i.test(recipient)) throw paymentError("INVALID_RECIPIENT", "Use a verified Coretta email or a full wallet address.", 422);
    if (recipient.toLowerCase() === sender.scaAddress.toLowerCase()) throw paymentError("SELF_TRANSFER_NOT_ALLOWED", "The source and receiving wallet are the same on this network.", 422);
    return { sender, recipient, amountMicro, binding: { chain: input.chain, asset: input.asset, amountMicro: amountMicro.toString(),
      identity: input.recipient.toLowerCase(), recipientAddress: recipient.toLowerCase(), senderAddress: sender.scaAddress.toLowerCase(), walletId: sender.vendorWalletId! } };
  }

  async function preflight(user: AuthUser, input: NetworkSendInput) {
    const target = await context(user, input);
    const risk = await provider.risk({ chain: input.chain, address: target.recipient });
    if (!risk.allowed) throw paymentError("RECIPIENT_BLOCKED", risk.message, 403);
    const [balance, native, estimate] = await Promise.all([
      provider.balance(input.chain, input.asset, target.sender.scaAddress),
      provider.nativeBalance(input.chain, target.sender.scaAddress),
      provider.fee(input.chain, input.asset, target.sender.scaAddress, target.recipient, target.amountMicro),
    ]);
    if (balance < target.amountMicro) throw paymentError("INSUFFICIENT_TOKEN_BALANCE", `There isn't enough ${input.asset} on the requested network. No bridge or payment was submitted.`, 422);
    const nativeRequired = estimate.ceilingWei + (input.chain === "Arc_Testnet" && input.asset === "USDC" ? target.amountMicro * 1_000_000_000_000n : 0n);
    if (native < nativeRequired) throw paymentError("INSUFFICIENT_GAS", "There isn't enough native gas on this network for the quoted execution ceiling. Gas sponsorship hasn't been verified for this send.", 422);
    return { ...target, estimate };
  }

  async function preview(user: AuthUser, input: NetworkSendInput) {
    const target = await preflight(user, input);
    return { ...issuePaymentQuote(config.sessionSecret, { kind: "send", userId: user.id, request: target.binding,
      minimumOutput: target.amountMicro.toString(), maximumFee: JSON.stringify(target.estimate.fee) }),
      recipientAddress: target.recipient, chain: input.chain, asset: input.asset, amount: input.amount,
      executionGasCeiling: target.estimate.executionGasCeiling,
      gasAsset: input.chain === "Arc_Testnet" ? "USDC" : input.chain === "Avalanche_Fuji" ? "AVAX" : input.chain === "Polygon_Amoy_Testnet" ? "POL" : input.chain === "Monad_Testnet" ? "MON" : "ETH" };
  }

  async function pay(user: AuthUser, input: NetworkSendInput, quoteToken: string) {
    const target = await context(user, input);
    const claims = verifyPaymentQuote(config.sessionSecret, quoteToken, { kind: "send", userId: user.id, request: target.binding });
    const idempotencyKey = `network-send:${digest(quoteToken)}`;
    const existing = await prisma.paymentOperation.findUnique({ where: { userId_idempotencyKey: { userId: user.id, idempotencyKey } } });
    if (existing) return { operationId: existing.id, status: existing.status, txHash: existing.txHash };
    const fresh = await preflight(user, input);
    const fee = JSON.parse(claims.maximumFee ?? "null") as Parameters<ArrivalProvider["submit"]>[0]["fee"] | null;
    if (!fee) throw paymentError("QUOTE_INVALID", "Request a new send preview.", 409);
    // A fee change must be reviewed, never silently widen the signed ceiling.
    if (JSON.stringify(fresh.estimate.fee) !== JSON.stringify(fee)) throw paymentError("SEND_FEE_CHANGED", "Network fees changed. Request a fresh preview before sending.", 409);
    return runGuardedPayment({ userId: user.id, idempotencyKey, kind: "send", asset: input.asset, amount: input.amount,
      sourceChain: input.chain, destinationChain: input.chain, recipientAddress: target.recipient }, async () => {
      // Recheck the email and active wallet immediately before provider submission.
      const activeUser = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, include: { wallets: true, identities: true, limits: true } });
      const current = await context(activeUser, input);
      verifyPaymentQuote(config.sessionSecret, quoteToken, { kind: "send", userId: user.id, request: current.binding });
      const operation = await prisma.paymentOperation.findUniqueOrThrow({ where: { userId_idempotencyKey: { userId: user.id, idempotencyKey } } });
      // Persist the immutable source for receipt verification without depending on future wallet changes.
      await prisma.paymentOperation.update({ where: { id: operation.id }, data: { requestJson: { ...(operation.requestJson as object), senderAddress: target.sender.scaAddress } } });
      const key = digest(operation.id);
      const providerRef = await provider.submit({ walletId: target.sender.vendorWalletId!, senderAddress: target.sender.scaAddress,
        recipientAddress: target.recipient, chain: input.chain, asset: input.asset, amountMicro: target.amountMicro, fee,
        requestId: operation.id, idempotencyKey: `${key.slice(0, 8)}-${key.slice(8, 12)}-4${key.slice(13, 16)}-a${key.slice(17, 20)}-${key.slice(20, 32)}` });
      return { operationId: operation.id, status: "PENDING" as const, providerRef };
    }, (result) => ({ status: result.status, providerRef: result.providerRef }));
  }

  async function reconcile(operationId: string, userId: string) {
    const operation = await prisma.paymentOperation.findFirst({ where: { id: operationId, userId, idempotencyKey: { startsWith: "network-send:" } } });
    if (!operation) throw paymentError("PAYMENT_NOT_FOUND", "Payment not found.", 404);
    if (operation.providerRef && ["PENDING", "UNKNOWN"].includes(operation.status)) {
      const request = operation.requestJson as { sourceChain: string; recipientAddress: string; senderAddress: string };
      const result = await provider.status(operation.providerRef);
      const failed = ["FAILED", "DENIED", "CANCELLED"].includes(result.state);
      const complete = result.state === "COMPLETE" && result.txHash && await provider.verifyTransfer({ chain: request.sourceChain,
        asset: operation.asset as "USDC" | "EURC", sender: request.senderAddress, recipient: request.recipientAddress,
        amountMicro: operation.amountMicro, txHash: result.txHash });
      if (failed || complete) await prisma.$transaction(async (tx) => {
        const data = { status: failed ? "FAILED" : "COMPLETE", txHash: result.txHash };
        await tx.paymentOperation.update({ where: { id: operation.id }, data });
        await tx.paymentStep.updateMany({ where: { operationId: operation.id }, data });
      });
    }
    const saved = await prisma.paymentOperation.findUniqueOrThrow({ where: { id: operation.id } });
    return { operationId: saved.id, status: saved.status, txHash: saved.txHash };
  }
  return { preview, pay, reconcile };
}
