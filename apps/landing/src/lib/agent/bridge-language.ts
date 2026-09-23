import { findCctpEvmTestnetDestinationMentions } from "@coretta/shared";
import { accountWalletPlaceholderFromText, BOUND_SMART_WALLET } from "./wallet-recipient";

export const BRIDGE_MOVEMENT = /\b(?:bridge|bridging|cctp|cross[-\s]?chain|send|transfer|move|route|forward|distribute|split|divide|share|spread|allocate|pay|remit|shift|relocate|migrate|transport|deliver|bring|take|port|deposit|carry|push|pull|sweep)\b/i;

/** Ignore chain names as recipients. An explicit external recipient always beats self defaults. */
export function bridgeRecipient(text: string): string | null {
  const address = text.match(/\b0x[a-fA-F0-9]{40}(?![a-fA-F0-9])/i)?.[0];
  if (address) return address;
  if (/\b0x/i.test(text)) return null;
  const email = text.match(/[\w.+-]+@[\w.-]+\.\w+/)?.[0];
  if (email) return email;
  const username = text.match(/(?:^|\s)@([a-zA-Z][\w.-]*)\b/)?.[1];
  if (username) return `@${username}`;
  // Replace mentions without changing offsets, then inspect explicit recipient clauses.
  let remainder = text;
  for (const mention of findCctpEvmTestnetDestinationMentions(text).reverse()) {
    remainder = remainder.slice(0, mention.start) + "NETWORK" + remainder.slice(mention.end);
  }
  const clauses = [...remainder.matchAll(/\b(?:to|for)\s+(.+?)(?=\s+(?:on|at|from|via|using|through|into|onto|and|then|to|for)\b|[,;.!?]|$)/gi)];
  for (const clause of clauses) {
    const value = clause[1].trim();
    if (BRIDGE_MOVEMENT.test(value)) continue;
    if (/^(?:NETWORK|USDC|EURC)\b/i.test(value)) continue;
    if (/^(?:(?:the|an?|another)\s+)?(?:external\s+)?(?:wallet|address|email|username|recipient)\s*$/i.test(value)) return null;
    if (accountWalletPlaceholderFromText(`to ${value}`)) continue;
    if (/^[a-zA-Z][\w .'-]{0,60}$/.test(value)) return value;
  }
  return accountWalletPlaceholderFromText(text.replace(/\bmy\s+NETWORK\s+wallet\b/gi, "my wallet")) ?? BOUND_SMART_WALLET;
}

/** Word amounts are normalized only directly before a supported asset, never in identities. */
export function normalizeBridgeAmountWords(text: string): string {
  const units = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
  const tens = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
  const words = [...units, ...tens, "hundred"].join("|");
  return text.replace(new RegExp(`\\b((?:${words})(?:[ -](?:${words}))?)\\s+(USDC|EURC)\\b`, "gi"), (whole, raw: string, asset: string) => {
    const parts = raw.toLowerCase().split(/[ -]/);
    const first = units.indexOf(parts[0]);
    if (parts.length === 1 && first >= 0) return `${first} ${asset}`;
    if (parts.join(" ") === "one hundred") return `100 ${asset}`;
    const ten = tens.indexOf(parts[0]);
    const unit = parts.length === 2 ? units.indexOf(parts[1]) : 0;
    return ten >= 0 && unit >= 0 && unit <= 9 ? `${(ten + 2) * 10 + unit} ${asset}` : whole;
  });
}
