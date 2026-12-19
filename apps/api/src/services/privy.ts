import { PrivyClient } from "@privy-io/node";
import { config } from "../config.js";
import { prisma } from "@coretta/db";
import { normalizeEmail } from "@coretta/shared";
import { log } from "../lib/log.js";
import { isTransientDatabaseError } from "../lib/database-errors.js";
import { normalizePrivyJwtVerificationKey } from "../lib/privy-verification.js";
import { createSessionForUser, loginWithIdentity } from "./auth.js";

let client: PrivyClient | null = null;
let discoveryClient: PrivyClient | null = null;

export function privyFailure(error: unknown) {
  const code = error instanceof Error ? error.message : "";
  if (code === "PRIVY_AUTH_FAILED") return { status: 401, code, message: "This login session couldn't be verified." };
  if (code === "PRIVY_EMAIL_REQUIRED") return { status: 422, code, message: "This account needs a verified email." };
  if (code === "PRIVY_PROFILE_UNAVAILABLE" || code === "PRIVY_UNAVAILABLE")
    return { status: 503, code, message: "Coretta couldn't check your Privy account. Please retry shortly." };
  if (isTransientDatabaseError(error) || (error instanceof Error && error.name.startsWith("Prisma")))
    return { status: 503, code: "DATABASE_UNAVAILABLE", message: "Coretta couldn't check its account database. Please retry." };
  return { status: 503, code: "ACCOUNT_CHECK_UNAVAILABLE", message: "Coretta couldn't finish the account check. Please retry shortly." };
}

export function isPrivyConnectivityError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /connection|failed to fetch|network|timeout|timed out|ECONN|ENOTFOUND|EAI_AGAIN/i.test(
    message,
  );
}

export function isPrivyConfigured(): boolean {
  return Boolean(config.privyAppId && config.privyAppSecret);
}

function getPrivyClient(discover = false): PrivyClient {
  if (!config.privyAppId || !config.privyAppSecret) {
    throw new Error("PRIVY_NOT_CONFIGURED");
  }
  if (discover) return discoveryClient ??= new PrivyClient({
    appId: config.privyAppId, appSecret: config.privyAppSecret,
  });
  const verificationKey = normalizePrivyJwtVerificationKey(
    config.privyJwtVerificationKey,
  );
  if (config.privyJwtVerificationKey && !verificationKey) {
    log.warn(
      "auth",
      "Ignoring invalid PRIVY_JWT_VERIFICATION_KEY and using Privy's JWKS",
    );
  }
  client ??= new PrivyClient({
    appId: config.privyAppId,
    appSecret: config.privyAppSecret,
    ...(verificationKey ? { jwtVerificationKey: verificationKey } : {}),
  });
  return client;
}

/** Only server-verified Privy accounts may supply the Coretta email identity. */
export function getVerifiedPrivyEmail(accounts: Array<{
  type: string;
  verified_at?: number;
  address?: string | null;
  email?: string | null;
  subject?: string | null;
}>) {
  const verified = accounts.filter((account) =>
    Number.isFinite(account.verified_at) && (account.verified_at ?? 0) > 0,
  );
  const emailAccount = verified.find((account) => account.type === "email" && account.address);
  const googleAccount = verified.find((account) => account.type === "google_oauth" && account.subject && account.email);
  const email = emailAccount?.address ?? googleAccount?.email;
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw new Error("PRIVY_EMAIL_REQUIRED");
  return normalizeEmail(email);
}

/** Verify Privy's access token and resolve email OTP or Google without provisioning. */
export async function inspectPrivyEmailAccount(accessToken: string) {
  if (!accessToken) throw new Error("PRIVY_TOKEN_MISSING");

  const privy = getPrivyClient();
  // Only the configured app's own JWKS can recover from a rotated signing key.
  const verify = async () => {
    try {
      return await privy.utils().auth().verifyAccessToken(accessToken);
    } catch (error) {
      if (!normalizePrivyJwtVerificationKey(config.privyJwtVerificationKey)) throw error;
      return getPrivyClient(true).utils().auth().verifyAccessToken(accessToken);
    }
  };
  const token = await verify().catch((error: unknown) => {
    throw new Error(isPrivyConnectivityError(error) ? "PRIVY_UNAVAILABLE" : "PRIVY_AUTH_FAILED");
  });
  const privyUser = await privy.users()._get(token.user_id).catch(() => {
    throw new Error("PRIVY_PROFILE_UNAVAILABLE");
  });
  if (privyUser.id !== token.user_id) throw new Error("PRIVY_AUTH_FAILED");
  const email = getVerifiedPrivyEmail(privyUser.linked_accounts);
  const identity = await prisma.identity.findUnique({
    where: { type_normalizedValue: { type: "email", normalizedValue: email } },
    include: { user: { include: { wallets: true } } },
  });

  return {
    email,
    privyUserId: token.user_id,
    existing: Boolean(identity),
    smartWalletAddress: identity?.user.wallets[0]?.scaAddress ?? null,
  };
}

/** Verify Privy's access token server-side and issue a Coretta session. */
export async function authenticatePrivyEmail(
  accessToken: string,
  linkToUserId?: string,
) {
  const account = await inspectPrivyEmailAccount(accessToken);
  const { email } = account;
  let session;
  if (linkToUserId) {
    const existing = await prisma.identity.findUnique({
      where: { type_normalizedValue: { type: "email", normalizedValue: email } },
    });
    if (existing && existing.userId !== linkToUserId) {
      throw new Error("EMAIL_ALREADY_LINKED");
    }
    if (!existing) {
      await prisma.identity.create({
        data: {
          userId: linkToUserId,
          type: "email",
          normalizedValue: email,
          verifiedAt: new Date(),
        },
      });
    }
    session = await createSessionForUser(linkToUserId);
  } else {
    session = await loginWithIdentity("email", email);
  }
  return {
    ...session,
    email,
    privyUserId: account.privyUserId,
  };
}
