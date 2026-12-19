import { createHmac, timingSafeEqual } from "node:crypto";

export type QuoteClaims = {
  version: 1; userId: string; kind: "swap" | "bridge" | "gateway" | "arrival" | "send" | "earn";
  request: Record<string, string>; minimumOutput?: string; maximumFee?: string;
  issuedAt: number; expiresAt: number;
};

function canonical(request: Record<string, string>) {
  return JSON.stringify(Object.fromEntries(Object.entries(request).sort(([a], [b]) => a.localeCompare(b))));
}

export function issuePaymentQuote(secret: string, claims: Omit<QuoteClaims, "version" | "issuedAt" | "expiresAt">, now = Date.now()) {
  const quote: QuoteClaims = { ...claims, version: 1, issuedAt: now, expiresAt: now + 120_000 };
  const encoded = Buffer.from(JSON.stringify(quote)).toString("base64url");
  const signature = createHmac("sha256", secret).update(`coretta-quote-v1:${encoded}`).digest("base64url");
  return { quoteToken: `${encoded}.${signature}`, expiresAt: new Date(quote.expiresAt).toISOString() };
}

export function verifyPaymentQuote(secret: string, token: string | undefined, expected: Pick<QuoteClaims, "userId" | "kind" | "request">, now = Date.now()): QuoteClaims {
  const reject = () => Object.assign(new Error("This quote is missing, expired, or doesn't match the payment. Request a new preview."), { code: "QUOTE_INVALID", statusCode: 409 });
  if (!token || token.length > 12_000) throw reject();
  const parts = token.split(".");
  if (parts.length !== 2) throw reject();
  const signature = createHmac("sha256", secret).update(`coretta-quote-v1:${parts[0]}`).digest();
  const supplied = Buffer.from(parts[1], "base64url");
  if (signature.length !== supplied.length || !timingSafeEqual(signature, supplied)) throw reject();
  let quote: QuoteClaims;
  try { quote = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")); } catch { throw reject(); }
  if (quote.version !== 1 || quote.userId !== expected.userId || quote.kind !== expected.kind ||
      !quote.request || canonical(quote.request) !== canonical(expected.request) ||
      !Number.isSafeInteger(quote.expiresAt) || quote.expiresAt <= now || quote.issuedAt > now ||
      quote.expiresAt - quote.issuedAt > 120_000) throw reject();
  return quote;
}
