import { CCTP_EVM_TESTNET_DESTINATIONS, supportsCctpScaDestination, parseCctpRoute } from "@coretta/shared";
import type { ParseResult } from "./types";
import { parseBridgeBatchAllocation } from "./multi-send";
import { validateAmountToken } from "./security";

const aliases = CCTP_EVM_TESTNET_DESTINATIONS.flatMap((chain) => chain.aliases.map((alias) => ({ chain, alias })))
  .sort((a, b) => b.alias.length - a.alias.length);
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const aliasPattern = aliases.map(({ alias }) => escape(alias).replace(/\s+/g, "[\\s_-]+")).join("|");

/** Extract grammatical network clauses, never chain-like text inside an email/address. */
export function parseNetworkSend(text: string, parse: (text: string) => ParseResult): ParseResult | null {
  if (!/^(?:send|transfer|pay|remit|forward)\b/i.test(text) || /\b(?:bridge|cctp|swap|convert|cross[- ]chain)\b/i.test(text)) return null;
  if (!/\b(?:on|from|via|using|over|mainnet)\b/i.test(text)) return null;
  if (/\bmainnet\b/i.test(text)) return { ok: false, reason: "unsupported", message: "This local send integration uses test networks. I won't substitute a test network for a mainnet instruction." };
  const route = parseCctpRoute(text);
  if (route.explicitSource && !route.error && route.destinations.some((destination) => destination.chain.id !== route.source.id)) return null;
  // A named destination network belongs to the existing bridge parser.
  if (new RegExp(`\\b(?:to|onto|into)\\s+(?:${aliasPattern})(?:\\s+(?:network|chain))?(?=\\s|$|[,.!?])`, "i").test(text)) return null;
  const clauses = [...text.matchAll(new RegExp(`\\b(?:on|from|via|using|over)\\s+(?:the\\s+)?(${aliasPattern})(?:\\s+(?:network|chain))?(?=\\s|$|[,:.!?])`, "gi"))];
  if (!clauses.length) {
    if (/\b(?:on|from|via|using|over)\s+(?:the\s+)?[a-z]/i.test(text)) return { ok: false, reason: "unsupported", message: "I couldn't verify that send network. Name a supported managed-wallet network. I won't switch it to Arc." };
    return null;
  }
  const chains = clauses.map((match) => aliases.find(({ alias }) => alias.replace(/[\s_-]+/g, " ").toLowerCase() === match[1].replace(/[\s_-]+/g, " ").toLowerCase())!.chain);
  if (new Set(chains.map((chain) => chain.id)).size !== 1) return { ok: false, reason: "ambiguous", requiresClarification: true, message: "This send names multiple networks. Specify one send network, or explicitly request a bridge with source and destination." };
  const chain = chains[0];
  if (!supportsCctpScaDestination(chain.id)) return { ok: false, reason: "unsupported", message: `Managed-wallet sends aren't enabled on ${chain.label}. I won't use a different network.` };
  let cleaned = text;
  for (const match of clauses.reverse()) cleaned = cleaned.slice(0, match.index) + cleaned.slice(match.index! + match[0].length);
  const addresses = cleaned.match(/0x[a-fA-F0-9]{40}(?![a-fA-F0-9])/g) ?? [];
  if (addresses.length >= 2 && /\bUSDC\b/i.test(cleaned)) {
    const batch = parseBridgeBatchAllocation(cleaned, addresses);
    if (!batch || !validateAmountToken(batch.total)) return { ok: false, reason: "ambiguous", requiresClarification: true,
      message: "State a valid total split or an amount for each recipient. No recipient will be dropped from the plan." };
    return { ok: true, preview: { action: "sendUSDC", recipient: `${addresses.length} wallets`, asset: "USDC", amount: batch.total,
      totalAmount: batch.total, recipientCount: addresses.length, batch: batch.recipients, allocation: batch.allocation,
      sponsorship: "unknown", sourceChain: chain.id, destinationChain: chain.id, network: chain.label,
      executionPath: `Same-network send on ${chain.label}`, steps: [{ id: "send", label: `Send to ${addresses.length} recipients`, detail: `${batch.total} USDC`, kind: "send" }] } };
  }
  const result = parse(cleaned.replace(/\s+/g, " ").trim());
  if (!result.ok) return result;
  if (!["sendUSDC", "sendEURC"].includes(result.preview.action)) return { ok: false, reason: "ambiguous", message: "Please state one same-network send with amount, token, and recipient." };
  if (result.preview.asset === "EURC" && chain.id !== "Arc_Testnet") return { ok: false, reason: "unsupported", message: "EURC sends currently use Arc. USDC sends are supported on this managed-wallet network." };
  return { ok: true, preview: { ...result.preview, sourceChain: chain.id, destinationChain: chain.id, network: chain.label,
    executionPath: `Same-network send on ${chain.label}` } };
}

export function emailAddressQuestion(text: string): string[] | null {
  if (/^(?:please\s+)?(?:send|transfer|pay|remit|bridge|swap|convert)\b/i.test(text)) return null;
  if (!/\b(?:address|wallet|registered|registration|signed up|setup|set up)\b/i.test(text) ||
      !/\b(?:what|which|find|fetch|show|check|lookup|look up|does|has|is|have|associated|linked|registered)\b/i.test(text)) return null;
  const emails = text.match(/[\w.+-]+@[\w.-]+\.\w+/g) ?? [];
  return emails.length ? [...new Set(emails.map((email) => email.toLowerCase()))] : null;
}
