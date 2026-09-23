import { prisma } from "@coretta/db";
import { isCctpEvmTestnetChainId, supportsCctpScaDestination, normalizeEmail } from "@coretta/shared";
import { paymentError } from "./payment-guard.js";

const lookupWindows = new Map<string, { count: number; expiresAt: number }>();
export function limitRecipientLookup(userId: string, now = Date.now()) {
  for (const [id, entry] of lookupWindows) if (entry.expiresAt <= now) lookupWindows.delete(id);
  const entry = lookupWindows.get(userId) ?? { count: 0, expiresAt: now + 60_000 };
  if (entry.count >= 30 || (!lookupWindows.has(userId) && lookupWindows.size >= 5000)) {
    throw paymentError("RECIPIENT_LOOKUP_LIMIT", "Too many recipient lookups. Wait a minute before checking more emails.", 429);
  }
  entry.count++;
  lookupWindows.set(userId, entry);
}

/** Read only. A missing association never provisions an account or wallet. */
export async function lookupEmailRecipient(email: string, chain = "Arc_Testnet") {
  if (!isCctpEvmTestnetChainId(chain) || !supportsCctpScaDestination(chain)) {
    throw paymentError("SEND_CHAIN_UNSUPPORTED", "Managed-wallet sends aren't supported on that network.", 422);
  }
  const identity = await prisma.identity.findUnique({
    where: { type_normalizedValue: { type: "email", normalizedValue: normalizeEmail(email) } },
    include: { user: { include: { wallets: true } } },
  });
  if (!identity?.verifiedAt || identity.user.status !== "ACTIVE") {
    return { status: "unresolved" as const, message: "No verified, active Coretta wallet association is available for this email. Ask the recipient to finish setup or provide their wallet address." };
  }
  if (!identity.user.wallets.length) return { status: "wallet_missing" as const, message: "This verified Coretta account hasn't finished creating its wallet. Ask the recipient to finish wallet setup." };
  const wallets = identity.user.wallets.filter((wallet) => wallet.status === "ACTIVE" && /^0x[0-9a-fA-F]{40}$/.test(wallet.scaAddress) && !/^0x0{40}$/i.test(wallet.scaAddress));
  const usable = wallets.filter((wallet) => chain === "Arc_Testnet" || (wallet.vendor === "circle_modular" && wallet.vendorWalletId));
  if (usable.length !== 1) return { status: "unresolved" as const, message: "I couldn't verify one receiving wallet for this email on that network. Ask the recipient for their destination address." };
  return { status: "ready" as const, address: usable[0].scaAddress, user: identity.user, wallet: usable[0] };
}

export async function requireEmailRecipient(email: string, chain = "Arc_Testnet") {
  const result = await lookupEmailRecipient(email, chain);
  if (result.status !== "ready") throw paymentError("EMAIL_RECIPIENT_UNRESOLVED", result.message, 422);
  return result;
}
