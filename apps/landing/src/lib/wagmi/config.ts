"use client";

import { injected } from "@wagmi/core";
import { deferWalletConnect } from "./defer-wallet-connect";
import { pairingLogger } from "./pairing-logger";
import { walletConnect } from "@wagmi/connectors/walletConnect";
import { createConfig, createStorage, http } from "wagmi";
import { arcTestnet } from "@/lib/chains";

const wcProjectId = process.env.NEXT_PUBLIC_WC_PROJECT_ID ?? "";

const noopStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};

/**
 * Persist connector state so a successful connect is not lost on remount/HMR.
 * Without storage, wagmi can drop the session immediately after connect under SSR.
 */
function createWalletConfig() {
  return createConfig({
    chains: [arcTestnet],
    connectors: [
      injected({ shimDisconnect: true }),
      ...(wcProjectId && typeof window !== "undefined"
        ? [deferWalletConnect(walletConnect({ projectId: wcProjectId, showQrModal: true, logger: pairingLogger() }))]
        : []),
    ],
    transports: { [arcTestnet.id]: http() },
    ssr: true,
    storage: createStorage({
      storage: typeof window !== "undefined" ? window.localStorage : noopStorage,
    }),
  });
}

// Keep one connector and event subscription set per browser across Fast Refresh.
// Do not place a wallet store on the server global.
type WalletWindow = Window & { corettaWagmi?: ReturnType<typeof createWalletConfig> };
export const wagmiConfig = typeof window === "undefined"
  ? createWalletConfig()
  : ((window as WalletWindow).corettaWagmi ??= createWalletConfig());
