import { createRequire } from "node:module";
import type * as CircleAppKit from "@circle-fin/app-kit";
import type * as CircleWalletsAdapter from "@circle-fin/adapter-circle-wallets";
import { config } from "../config.js";
import { log } from "../lib/log.js";
import { createAuditEvent } from "./audit.js";
import { ARC_EXPLORER } from "@coretta/shared";
import { prisma } from "@coretta/db";
import { runGuardedPayment } from "./payment-guard.js";
import { issuePaymentQuote, verifyPaymentQuote } from "../lib/payment-quote.js";
import { parseUsdcToMicro, formatMicroToUsdc } from "@coretta/shared";

// Use the packages' CommonJS exports in Vercel's serverless runtime. Their ESM
// adapter path imports the dual-module developer-wallet SDK as native ESM,
// which Vercel currently externalizes without its named exports.
const circleRequire = createRequire(import.meta.url);
let circleSwapSdk:
  | {
      AppKit: typeof CircleAppKit.AppKit;
      createCircleWalletsAdapter: typeof CircleWalletsAdapter.createCircleWalletsAdapter;
    }
  | undefined;

function getCircleSwapSdk() {
  if (!circleSwapSdk) {
    const appKit = circleRequire("@circle-fin/app-kit") as typeof CircleAppKit;
    const walletsAdapter = circleRequire(
      "@circle-fin/adapter-circle-wallets",
    ) as typeof CircleWalletsAdapter;
    circleSwapSdk = {
      AppKit: appKit.AppKit,
      createCircleWalletsAdapter: walletsAdapter.createCircleWalletsAdapter,
    };
  }
  return circleSwapSdk;
}

export type SwapToken = "USDC" | "EURC" | "NATIVE";

export interface SwapRequest {
  userId: string;
  /** Circle developer-controlled wallet address used by the adapter (typically SCA). */
  walletAddress: string;
  tokenIn: SwapToken;
  tokenOut: SwapToken;
  amountIn: string;
  /** Optional bound EOA for usage metrics */
  eoaAddress?: string | null;
  idempotencyKey?: string;
  quoteToken?: string;
}

export interface SwapResultOk {
  ok: true;
  chain: "Arc_Testnet";
  tokenIn: string;
  tokenOut: string;
  amountIn: string;
  amountOut?: string;
  txHash?: string;
  explorerUrl?: string;
  message?: string;
}

export interface SwapResultBlocked {
  ok: false;
  code: string;
  message: string;
}

export type SwapServiceResult = SwapResultOk | SwapResultBlocked;

export type SwapEstimateResult =
  | {
      ok: true;
      chain: "Arc_Testnet";
      tokenIn: string;
      tokenOut: string;
      amountIn: string;
      amountOut: string;
      quotedAt: string;
      quoteToken: string;
      expiresAt: string;
      minimumOutput: string;
    }
  | SwapResultBlocked;

const ARC_CHAIN = "Arc_Testnet" as const;

function swapQuoteRequest(req: SwapRequest) {
  return { walletAddress: req.walletAddress.toLowerCase(), tokenIn: req.tokenIn, tokenOut: req.tokenOut,
    amountIn: formatMicroToUsdc(parseUsdcToMicro(req.amountIn)), chain: ARC_CHAIN };
}

function validateSwapRequest(req: SwapRequest): SwapResultBlocked | string {
  if (isArcUsdcNativeNoop(req.tokenIn, req.tokenOut)) {
    return {
      ok: false,
      code: "ALREADY_GAS_TOKEN",
      message: "Already using network gas token.",
    };
  }
  if (req.tokenIn.toUpperCase() === req.tokenOut.toUpperCase()) {
    return {
      ok: false,
      code: "SAME_TOKEN",
      message: "Source and destination tokens are the same.",
    };
  }
  if (!config.kitKey) {
    return { ok: false, code: "KIT_KEY_MISSING", message: "KIT_KEY is not configured on the server." };
  }
  if (!config.circleApiKey || !config.circleEntitySecret) {
    return {
      ok: false,
      code: "CIRCLE_CONFIG_MISSING",
      message: "CIRCLE_API_KEY and CIRCLE_ENTITY_SECRET are required for swaps.",
    };
  }
  const amount = req.amountIn.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(amount) || Number(amount) <= 0) {
    return { ok: false, code: "INVALID_AMOUNT", message: "Invalid swap amount." };
  }
  return amount;
}

function mapSwapFailure(err: unknown, req: SwapRequest): SwapResultBlocked {
  const code = (err as { code?: string })?.code;
  if (code && /^(PAYMENT_|GUARD_|RECIPIENT_APPROVAL_|PER_PAYMENT_|DAILY_|ACCOUNT_RESTRICTED|IDEMPOTENCY_)/.test(code)) {
    return { ok: false, code, message: err instanceof Error ? err.message : "Check the payment receipt before continuing." };
  }
  const message = err instanceof Error ? err.message : "SWAP_FAILED";
  const noRoute = /no route available|route or resource not found/i.test(message);
  const runtimeDependencyFailure =
    /ERR_REQUIRE_ESM|require\(\) of ES Module|rpc-websockets|uuid\/dist/i.test(message);
  log.swap("Swap request failed", {
    message,
    tokenIn: req.tokenIn,
    tokenOut: req.tokenOut,
    amountIn: req.amountIn,
  });
  return {
    ok: false,
    code: noRoute
      ? "SWAP_ROUTE_UNAVAILABLE"
      : runtimeDependencyFailure
        ? "SWAP_SERVICE_UNAVAILABLE"
        : "SWAP_FAILED",
    message: noRoute
      ? `No ${req.tokenIn} to ${req.tokenOut} liquidity route is available on Arc Testnet right now. Try the reverse direction or retry later.`
      : runtimeDependencyFailure
        ? "The swap service is temporarily unavailable. Please retry shortly."
        : message.includes("wallet") || message.includes("not found")
          ? "Swap failed: wallet must be a Circle developer-controlled wallet on Arc Testnet. Local SCAs may not be eligible for App Kit swaps."
          : "The swap could not be completed. Check the current route and wallet balance, then try again.",
  };
}

export async function estimateTokenSwap(req: SwapRequest): Promise<SwapEstimateResult> {
  const validated = validateSwapRequest(req);
  if (typeof validated !== "string") return validated;
  try {
    const { AppKit, createCircleWalletsAdapter } = getCircleSwapSdk();
    const kit = new AppKit();
    const adapter = createCircleWalletsAdapter({
      apiKey: config.circleApiKey!,
      entitySecret: config.circleEntitySecret!,
    });
    const estimate = await kit.estimateSwap({
      from: { adapter, chain: ARC_CHAIN, address: req.walletAddress },
      tokenIn: req.tokenIn,
      tokenOut: req.tokenOut,
      amountIn: validated,
      config: { kitKey: config.kitKey! },
    });
    const minimumOutput = formatMicroToUsdc(parseUsdcToMicro(estimate.estimatedOutput.amount) * 995n / 1000n);
    if (parseUsdcToMicro(minimumOutput) <= 0n) return { ok: false, code: "AMOUNT_TOO_SMALL", message: "This amount is too small for a protected swap quote." };
    return {
      ok: true,
      chain: ARC_CHAIN,
      tokenIn: req.tokenIn,
      tokenOut: req.tokenOut,
      amountIn: validated,
      amountOut: estimate.estimatedOutput.amount,
      quotedAt: new Date().toISOString(),
      minimumOutput,
      ...issuePaymentQuote(config.sessionSecret, { userId: req.userId, kind: "swap", request: swapQuoteRequest(req), minimumOutput }),
    };
  } catch (err) {
    return mapSwapFailure(err, req);
  }
}

/**
 * On Arc, USDC is the native gas token — USDC↔NATIVE is a no-op.
 */
export function isArcUsdcNativeNoop(tokenIn: string, tokenOut: string): boolean {
  const a = tokenIn.toUpperCase();
  const b = tokenOut.toUpperCase();
  const isUsdc = (t: string) => t === "USDC" || t === "0X3600000000000000000000000000000000000000";
  const isNative = (t: string) => t === "NATIVE";
  return (isUsdc(a) && isNative(b)) || (isNative(a) && isUsdc(b));
}

export async function executeTokenSwap(req: SwapRequest): Promise<SwapServiceResult> {
  const validated = validateSwapRequest(req);
  if (typeof validated !== "string") return validated;
  const amount = validated;
  if (!req.idempotencyKey) return { ok: false, code: "IDEMPOTENCY_KEY_REQUIRED", message: "A stable payment identifier is required." };
  let minimumOutput: string;
  try {
    const quote = verifyPaymentQuote(config.sessionSecret, req.quoteToken, { userId: req.userId, kind: "swap", request: swapQuoteRequest(req) });
    if (!quote.minimumOutput) throw new Error("Missing minimum output");
    minimumOutput = quote.minimumOutput;
  } catch {
    return { ok: false, code: "QUOTE_INVALID", message: "Request a new swap preview. The quote is missing, expired, or doesn't match." };
  }

  try {
    const { AppKit, createCircleWalletsAdapter } = getCircleSwapSdk();
    const kit = new AppKit();
    const adapter = createCircleWalletsAdapter({
      apiKey: config.circleApiKey!,
      entitySecret: config.circleEntitySecret!,
    });

    log.info("swap", "Executing swap", {
      tokenIn: req.tokenIn,
      tokenOut: req.tokenOut,
      amountIn: amount,
      chain: ARC_CHAIN,
      wallet: `${req.walletAddress.slice(0, 6)}…${req.walletAddress.slice(-4)}`,
    });

    // Validate liquidity before asking the adapter to approve or execute anything.
    // Keep the sender-approved minimum when refreshing provider liquidity.
    const estimate = await kit.estimateSwap({
      from: {
        adapter,
        chain: ARC_CHAIN,
        address: req.walletAddress,
      },
      tokenIn: req.tokenIn,
      tokenOut: req.tokenOut,
      amountIn: amount,
      config: {
        kitKey: config.kitKey!,
      },
    });

    if (parseUsdcToMicro(estimate.estimatedOutput.amount) < parseUsdcToMicro(minimumOutput)) {
      return { ok: false, code: "QUOTE_MOVED", message: "The route is below your approved minimum. Request a new preview." };
    }
    const result = await runGuardedPayment({
      userId: req.userId, idempotencyKey: req.idempotencyKey, kind: "swap", asset: req.tokenIn as "USDC" | "EURC",
      amount, sourceChain: ARC_CHAIN, destinationChain: ARC_CHAIN, recipientAddress: req.walletAddress, outputAsset: req.tokenOut,
    }, () => kit.swap({
      from: {
        adapter,
        chain: ARC_CHAIN,
        address: req.walletAddress,
      },
      tokenIn: req.tokenIn,
      tokenOut: req.tokenOut,
      amountIn: amount,
      config: {
        kitKey: config.kitKey!,
        stopLimit: minimumOutput,
        slippageBps: 0,
      },
    }), (swap) => ({ status: swap.progress.status === "DONE" ? "COMPLETE" : "PENDING", txHash: swap.txHash }));
    if (result.progress.status !== "DONE" || !result.amountOut || !result.txHash) {
      return { ok: false, code: "SWAP_PENDING", message: "The swap was submitted but settlement isn't confirmed. Check Activity before another payment." };
    }

    const txHash =
      (result as { txHash?: string }).txHash ??
      (result as { transactionHash?: string }).transactionHash;

    // Prefer EOA for wallet-scoped usage (Usage dashboard queries by connected EOA).
    // Never fall back to SCA — that would write counters under a different key.
    const usageWallet = req.eoaAddress ?? null;
    await prisma.wallet.updateMany({
      where: {
        userId: req.userId,
        scaAddress: req.walletAddress,
        counterfactual: true,
      },
      data: { counterfactual: false },
    }).catch(() => log.warn("swap", "Settled swap wallet metadata could not be updated"));
    await createAuditEvent({
      actorId: req.userId,
      action: "SWAP_EXECUTED",
      metadata: {
        tokenIn: req.tokenIn,
        tokenOut: req.tokenOut,
        amountIn: amount,
        txHash,
        chain: ARC_CHAIN,
        usageWallet,
      },
    }).catch(() => log.warn("swap", "Settled swap audit could not be recorded"));

    return {
      ok: true,
      chain: ARC_CHAIN,
      tokenIn: req.tokenIn,
      tokenOut: req.tokenOut,
      amountIn: amount,
      amountOut: result.amountOut,
      txHash,
      explorerUrl: txHash ? `${ARC_EXPLORER}/tx/${txHash}` : undefined,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "SWAP_FAILED";
    log.swap("Swap execution failed", { message });
    await createAuditEvent({
      actorId: req.userId,
      action: "SWAP_FAILED",
      metadata: {
        message,
        tokenIn: req.tokenIn,
        tokenOut: req.tokenOut,
        amountIn: amount,
      },
    }).catch(() => log.warn("swap", "Swap diagnostic audit could not be recorded"));
    return mapSwapFailure(err, req);
  }
}
