import { createHash } from "node:crypto";
import { prisma } from "@coretta/db";
import { EURC_ADDRESS, USDC_ADDRESS, formatMicroToUsdc, isCctpEvmTestnetChainId, supportsCctpScaDestination } from "@coretta/shared";
import { createPublicClient, decodeEventLog, erc20Abi, http, type Address, type Hex } from "viem";
import { config } from "../config.js";
import type { AuthUser } from "../types.js";
import { issuePaymentQuote, verifyPaymentQuote } from "../lib/payment-quote.js";
import { getCctpChainDefinition } from "./cctp.js";
import { circleScaBlockchainForCctpDestination, ensureCircleScaDestination, getCircleClient } from "./circle.js";
import { getCircleTransactionStatus } from "./transactions.js";
import { assessEvmRecipient } from "./address-risk.js";
import { paymentError, runGuardedPayment } from "./payment-guard.js";
import { lockArrivalFee, type ArrivalFee } from "./arrival-fees.js";

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
function providerKey(operationId: string) {
  const value = hash(`coretta-arrival:${operationId}`);
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-4${value.slice(13, 16)}-a${value.slice(17, 20)}-${value.slice(20, 32)}`;
}
const unavailable = () => paymentError("PAYMENT_REQUEST_UNAVAILABLE", "This payment request is unavailable, already claimed, or expired.", 409);

export async function readArrivalRequest(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw unavailable();
  const request = await prisma.paymentRequest.findUnique({ where: { tokenHash: hash(token) }, include: {
    user: { include: { receiveProfile: true, wallets: true } },
  } });
  if (!request) throw unavailable();
  return request;
}

function openRequest(request: Awaited<ReturnType<typeof readArrivalRequest>>) {
  const profile = request.user.receiveProfile;
  if (request.status !== "OPEN" || request.expiresAt <= new Date()) throw unavailable();
  if (!profile?.enabled || profile.version !== request.profileVersion || request.user.status !== "ACTIVE") {
    throw paymentError("PAYMENT_REQUEST_CHANGED", "The recipient's preferences changed. Ask for a new request.");
  }
  if (!isCctpEvmTestnetChainId(request.chain) || !supportsCctpScaDestination(request.chain) ||
      !["USDC", "EURC"].includes(request.asset) || (request.asset === "EURC" && request.chain !== "Arc_Testnet")) throw unavailable();
  const wallet = request.user.wallets.find((item) => item.vendor === "circle_modular" && item.status === "ACTIVE" && item.vendorWalletId);
  if (!wallet) throw unavailable();
  return { wallet, chain: request.chain, asset: request.asset as "USDC" | "EURC", profile };
}

function chainContext(chain: string, asset: "USDC" | "EURC") {
  const definition = getCctpChainDefinition(chain);
  const rpc = chain === "Arc_Testnet" ? config.arcRpcUrl : definition.rpcEndpoints[0];
  const tokenAddress = chain === "Arc_Testnet" ? asset === "EURC" ? EURC_ADDRESS : USDC_ADDRESS : definition.usdcAddress;
  if (!rpc || !tokenAddress || (asset === "EURC" && chain !== "Arc_Testnet")) throw unavailable();
  return { tokenAddress: tokenAddress as Address, client: createPublicClient({ transport: http(rpc, { timeout: 5_000, retryCount: 0 }) }) };
}

// Dependency injection is confined to service construction in tests, never an HTTP option.
export const arrivalProvider = {
  async balance(chain: string, asset: "USDC" | "EURC", address: string) {
    const { client, tokenAddress } = chainContext(chain, asset);
    return client.readContract({ address: tokenAddress, abi: erc20Abi, functionName: "balanceOf", args: [address as Address] });
  },
  async fee(chain: string, asset: "USDC" | "EURC", from: string, to: string, amountMicro: bigint) {
    if (!isCctpEvmTestnetChainId(chain)) throw unavailable();
    const blockchain = circleScaBlockchainForCctpDestination(chain);
    if (!blockchain || blockchain === "EVM" || blockchain === "EVM-TESTNET") throw unavailable();
    const { tokenAddress } = chainContext(chain, asset);
    const response = await getCircleClient().estimateContractExecutionFee({ source: { blockchain, sourceAddress: from },
      contractAddress: tokenAddress, abiFunctionSignature: "transfer(address,uint256)", abiParameters: [to, amountMicro.toString()] });
    return lockArrivalFee(response.data?.medium ?? {});
  },
  async submit(input: { walletId: string; senderAddress: string; chain: string; asset: "USDC" | "EURC"; recipientAddress: string; amountMicro: bigint; fee: ArrivalFee; idempotencyKey: string; requestId: string }) {
    if (!isCctpEvmTestnetChainId(input.chain)) throw unavailable();
    const source = await ensureCircleScaDestination({ vendorWalletId: input.walletId, scaAddress: input.senderAddress, destinationChain: input.chain });
    const { tokenAddress } = chainContext(input.chain, input.asset);
    const result = await getCircleClient().createContractExecutionTransaction({ walletId: source.walletId, contractAddress: tokenAddress,
      abiFunctionSignature: "transfer(address,uint256)", abiParameters: [input.recipientAddress, input.amountMicro.toString()],
      fee: input.fee, idempotencyKey: input.idempotencyKey, refId: input.requestId });
    if (!result.data?.id) throw new Error("ARRIVAL_PROVIDER_RESPONSE_UNCERTAIN");
    return result.data.id;
  },
  status: getCircleTransactionStatus,
  async verifyTransfer(input: { chain: string; asset: "USDC" | "EURC"; txHash: string; sender: string; recipient: string; amountMicro: bigint }) {
    const { client, tokenAddress } = chainContext(input.chain, input.asset);
    const receipt = await client.getTransactionReceipt({ hash: input.txHash as Hex });
    if (receipt.status !== "success") return false;
    const transferred = receipt.logs.reduce((total, log) => {
      if (log.address.toLowerCase() !== tokenAddress.toLowerCase()) return total;
      try {
        const event = decodeEventLog({ abi: erc20Abi, data: log.data, topics: log.topics, eventName: "Transfer" });
        return event.args.from.toLowerCase() === input.sender.toLowerCase() && event.args.to.toLowerCase() === input.recipient.toLowerCase()
          ? total + event.args.value : total;
      } catch { return total; }
    }, 0n);
    return transferred === input.amountMicro;
  },
  risk: assessEvmRecipient,
};
export type ArrivalProvider = typeof arrivalProvider;

export function smartArrival(provider: ArrivalProvider = arrivalProvider) {
  async function preview(user: AuthUser, token: string) {
    const request = await readArrivalRequest(token);
    const target = openRequest(request);
    if (request.userId === user.id) throw paymentError("ARRIVAL_SELF_PAYMENT", "Share your request with another sender. You can't pay your own request.", 422);
    const sender = user.wallets.find((wallet) => wallet.vendor === "circle_modular" && wallet.status === "ACTIVE" && wallet.vendorWalletId);
    if (!sender || user.status !== "ACTIVE" || user.kycTier < 1) throw paymentError("MANAGED_WALLET_REQUIRED", "An active managed wallet is required.", 422);
    const risk = await provider.risk({ chain: target.chain, address: target.wallet.scaAddress });
    if (!risk.allowed) throw paymentError("ARRIVAL_RECIPIENT_BLOCKED", risk.message, 403);
    const balance = await provider.balance(target.chain, target.asset, sender.scaAddress);
    const details = { id: request.id, payId: target.profile.payId, amount: formatMicroToUsdc(request.amountMicro), asset: target.asset,
      chain: target.chain, recipientAddress: target.wallet.scaAddress, senderAddress: sender.scaAddress, balance: formatMicroToUsdc(balance),
      requestExpiresAt: request.expiresAt.toISOString(), profileVersion: request.profileVersion };
    if (balance < request.amountMicro) return { ...details, stage: "PREPARATION_REQUIRED" as const,
      shortfall: formatMicroToUsdc(request.amountMicro - balance), message: "Prepare funds in your own destination wallet first. Each swap or bridge needs its own preview and confirmation. Then refresh this request to review the exact final payment. Preparation isn't reversed if you cancel the final payment." };
    const estimate = await provider.fee(target.chain, target.asset, sender.scaAddress, target.wallet.scaAddress, request.amountMicro);
    if (target.chain === "Arc_Testnet") {
      const usdc = target.asset === "USDC" ? balance : await provider.balance(target.chain, "USDC", sender.scaAddress);
      const gasMicro = (estimate.ceilingWei + 999_999_999_999n) / 1_000_000_000_000n;
      if (usdc < gasMicro + (target.asset === "USDC" ? request.amountMicro : 0n)) {
        return { ...details, stage: "PREPARATION_REQUIRED" as const, shortfall: formatMicroToUsdc(request.amountMicro > balance ? request.amountMicro - balance : 0n),
          message: "Keep enough USDC on Arc for the final payment's gas as well as the exact recipient amount. Add funds and refresh the preview." };
      }
    }
    const binding = { requestId: request.id, profileVersion: String(request.profileVersion), chain: target.chain, asset: target.asset,
      recipientAddress: target.wallet.scaAddress.toLowerCase(), senderAddress: sender.scaAddress.toLowerCase(), walletId: sender.vendorWalletId!,
      amountMicro: request.amountMicro.toString() };
    const quote = issuePaymentQuote(config.sessionSecret, { kind: "arrival", userId: user.id,
      request: binding, minimumOutput: request.amountMicro.toString(), maximumFee: JSON.stringify(estimate.fee) });
    return { ...details, stage: "FINAL_REVIEW" as const, ...quote, executionGasCeiling: estimate.executionGasCeiling,
      gasAsset: target.chain === "Arc_Testnet" ? "USDC" : "native gas token", message: "The recipient gets the exact amount shown. Gas is separate. This ceiling covers execution gas, not a guarantee of gas sponsorship or any additional network charges." };
  }

  async function pay(user: AuthUser, token: string, quoteToken: string) {
    const request = await readArrivalRequest(token);
    const target = openRequest(request);
    if (request.userId === user.id) throw unavailable();
    const sender = user.wallets.find((wallet) => wallet.vendor === "circle_modular" && wallet.status === "ACTIVE" && wallet.vendorWalletId);
    if (!sender) throw unavailable();
    const claims = verifyPaymentQuote(config.sessionSecret, quoteToken, { kind: "arrival", userId: user.id, request: {
      requestId: request.id, profileVersion: String(request.profileVersion), chain: target.chain, asset: target.asset,
      recipientAddress: target.wallet.scaAddress.toLowerCase(), senderAddress: sender.scaAddress.toLowerCase(), walletId: sender.vendorWalletId!,
      amountMicro: request.amountMicro.toString(),
    } });
    // Preflight is read-only. A changing balance or fee never edits the approved amount.
    const fresh = await preview(user, token);
    if (fresh.stage !== "FINAL_REVIEW") throw paymentError("ARRIVAL_PREPARATION_REQUIRED", fresh.message, 422);
    const fee = JSON.parse(claims.maximumFee ?? "null") as ArrivalFee | null;
    if (!fee) throw unavailable();
    const risk = await provider.risk({ chain: target.chain, address: target.wallet.scaAddress });
    if (!risk.allowed) throw paymentError("ARRIVAL_RECIPIENT_BLOCKED", risk.message, 403);
    const idempotencyKey = `arrival:${request.id}`;
    return runGuardedPayment({ userId: user.id, idempotencyKey, kind: "send", asset: target.asset,
      amount: formatMicroToUsdc(request.amountMicro), sourceChain: target.chain, destinationChain: target.chain, recipientAddress: target.wallet.scaAddress }, async () => {
      const operation = await prisma.paymentOperation.findUniqueOrThrow({ where: { userId_idempotencyKey: { userId: user.id, idempotencyKey } } });
      const claimed = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${request.userId} FOR UPDATE`;
        const profile = await tx.receiveProfile.findUnique({ where: { userId: request.userId } });
        const recipient = await tx.user.findUnique({ where: { id: request.userId }, include: { wallets: true } });
        const activeSender = await tx.wallet.findFirst({ where: { id: sender.id, userId: user.id, status: "ACTIVE", vendorWalletId: sender.vendorWalletId, scaAddress: sender.scaAddress } });
        if (!activeSender || claims.expiresAt <= Date.now() || !profile?.enabled || profile.version !== request.profileVersion || recipient?.status !== "ACTIVE" ||
            !recipient.wallets.some((wallet) => wallet.id === target.wallet.id && wallet.status === "ACTIVE")) return false;
        const result = await tx.paymentRequest.updateMany({ where: { id: request.id, status: "OPEN", expiresAt: { gt: new Date() } },
          data: { status: "SUBMITTING", payerId: user.id, operationId: operation.id } });
        return result.count === 1;
      });
      if (!claimed) return { status: "FAILED" as const, requestId: request.id, message: "This request changed or another sender claimed it. No payment was submitted by this attempt." };
      const providerRef = await provider.submit({ walletId: sender.vendorWalletId!, senderAddress: sender.scaAddress,
        chain: target.chain, asset: target.asset, recipientAddress: target.wallet.scaAddress, amountMicro: request.amountMicro,
        fee, idempotencyKey: providerKey(operation.id), requestId: request.id });
      await prisma.paymentRequest.update({ where: { id: request.id }, data: { providerRef, status: "PENDING" } });
      return { status: "PENDING" as const, requestId: request.id, providerRef, message: "Submitted. The recipient amount still needs confirmation from the network. Don't pay this request again." };
    }, (result) => ({ status: result.status, providerRef: "providerRef" in result ? result.providerRef : undefined }));
  }

  async function reconcile(requestId: string) {
    const request = await prisma.paymentRequest.findUnique({ where: { id: requestId } });
    if (!request?.providerRef || !request.operationId || !request.payerId || !["PENDING", "SUBMITTING"].includes(request.status)) return;
    const operation = await prisma.paymentOperation.findUnique({ where: { id: request.operationId } });
    if (!operation || operation.status === "SUBMITTING") return;
    const source = await prisma.wallet.findFirst({ where: { userId: request.payerId, vendor: "circle_modular", status: "ACTIVE" } });
    if (!source) return;
    const payment = operation.requestJson as { recipientAddress: string };
    const result = await provider.status(request.providerRef);
    let state: "COMPLETE" | "FAILED" | null = null;
    if (["FAILED", "DENIED", "CANCELLED"].includes(result.state)) state = "FAILED";
    if (result.state === "COMPLETE" && result.txHash && await provider.verifyTransfer({ chain: request.chain, asset: request.asset as "USDC" | "EURC",
      sender: source.scaAddress, recipient: payment.recipientAddress, amountMicro: request.amountMicro, txHash: result.txHash })) state = "COMPLETE";
    if (!state) return;
    await prisma.$transaction(async (tx) => {
      await tx.paymentRequest.update({ where: { id: request.id }, data: { status: state === "COMPLETE" ? "PAID" : "FAILED", txHash: result.txHash,
        ...(state === "COMPLETE" ? { paidAt: new Date() } : {}) } });
      await tx.paymentOperation.update({ where: { id: operation.id }, data: { status: state, txHash: result.txHash, providerRef: request.providerRef } });
      await tx.paymentStep.updateMany({ where: { operationId: operation.id }, data: { status: state, txHash: result.txHash, providerRef: request.providerRef } });
    });
  }
  return { preview, pay, reconcile };
}
