import { createRequire } from "node:module";
import type * as CircleAppKit from "@circle-fin/app-kit";

const circleRequire = createRequire(import.meta.url);
function gatewayKit() {
  const { AppKit } = circleRequire("@circle-fin/app-kit") as typeof CircleAppKit;
  return new AppKit().unifiedBalance;
}

export function gatewayTestnetChains() {
  return gatewayKit().getSupportedChains("USDC")
    .filter((chain) => chain.isTestnet && chain.type === "evm")
    .map((chain) => ({ id: chain.chain, label: chain.name, chainId: chain.type === "evm" ? chain.chainId : 0 }));
}

/** Gateway deposits are a separate balance, never added to wallet ERC-20 reads twice. */
export async function readGatewayBalances(walletAddresses: string[]): Promise<{
  token: string; totalConfirmedBalance: string; totalPendingBalance?: string;
  breakdown: Array<{ depositor: string; totalConfirmed: string; totalPending?: string;
    breakdown: Array<{ chain: string; confirmedBalance: string; pendingBalance?: string }> }>;
  networkType: "testnet"; checkedAt: string; balanceLocation: "gateway"; recoveryDelayDays: number; fundMovementEnabled: false;
}> {
  const addresses = [...new Set(walletAddresses.map((address) => address.toLowerCase()))];
  if (!addresses.length || addresses.some((address) => !/^0x[0-9a-f]{40}$/.test(address))) {
    throw new Error("GATEWAY_WALLET_REQUIRED");
  }
  const balances = await gatewayKit().getBalances({
    token: "USDC", networkType: "testnet", includePending: true,
    sources: addresses.map((address) => ({ address })),
  });
  return { ...balances, networkType: "testnet" as const, checkedAt: new Date().toISOString(),
    balanceLocation: "gateway" as const, recoveryDelayDays: 7,
    fundMovementEnabled: false };
}
