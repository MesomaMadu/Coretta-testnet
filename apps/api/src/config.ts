import { config as loadEnv } from "dotenv";
import { arcTestnetRpc } from "@coretta/shared";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateRuntimeSecurity } from "./lib/runtime-security.js";

// Load monorepo root .env first (API often starts with cwd = apps/api).
const here = path.dirname(fileURLToPath(import.meta.url));
loadEnv({ path: path.resolve(here, "../../../.env") });
loadEnv(); // apps/api/.env or process cwd overrides

const runtimeSecurity = validateRuntimeSecurity(process.env);

/**
 * Server configuration. Secrets must never be exposed to the client.
 * JWT_SECRET is accepted as an alias for SESSION_SECRET (prompt compatibility).
 * RPC_URL is accepted as an alias for ARC_TESTNET_RPC_URL.
 */
export const config = {
  port: Number(process.env.PORT ?? 3001),
  host: process.env.HOST ?? "0.0.0.0",
  databaseUrl: process.env.DATABASE_URL ?? "file:./dev.db",
  sessionSecret: process.env.SESSION_SECRET ?? process.env.JWT_SECRET ?? "dev-only-change-in-production",
  walletEncryptionKey: process.env.WALLET_ENCRYPTION_KEY ?? "dev-32-byte-key-change-me!!!!",
  aiMemoryKey:
    process.env.AI_MEMORY_KEY ??
    process.env.SESSION_SECRET ??
    process.env.JWT_SECRET ??
    "dev-ai-memory-key-change-me",
  devMode: runtimeSecurity.devMode,
  /** Arc Testnet RPC — prefers ARC_TESTNET_RPC_URL, falls back to RPC_URL */
  arcRpcUrl: arcTestnetRpc(process.env.ARC_TESTNET_RPC_URL ?? process.env.RPC_URL),
  bundlerRpcUrl: process.env.BUNDLER_RPC_URL,
  circleApiKey: process.env.CIRCLE_API_KEY,
  circleEntitySecret: process.env.CIRCLE_ENTITY_SECRET,
  circleWalletSetId: process.env.CIRCLE_WALLET_SET_ID,
  kitKey: process.env.KIT_KEY,
  blockedEvmAddresses: process.env.CORETTA_BLOCKED_EVM_ADDRESSES ?? "",
  allowedContractAddresses: process.env.CORETTA_ALLOWED_CONTRACT_ADDRESSES ?? "",
  privyAppId: process.env.PRIVY_APP_ID,
  privyAppSecret: process.env.PRIVY_APP_SECRET,
  privyJwtVerificationKey: process.env.PRIVY_JWT_VERIFICATION_KEY,
  xaiApiKey: process.env.XAI_API_KEY,
  xaiModel: process.env.XAI_MODEL?.trim() || "grok-4.3",
  /**
   * CORS origins: comma-separated list, e.g.
   * https://coretta.app,https://www.coretta.app
   * Defaults to true (reflect request origin) in dev when unset.
   */
  corsOrigin: process.env.CORS_ORIGIN ?? process.env.CORS_ORIGINS,
};
