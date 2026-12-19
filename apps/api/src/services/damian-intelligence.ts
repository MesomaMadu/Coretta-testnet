import { z } from "zod";
import { CCTP_EVM_TESTNET_DESTINATIONS } from "@coretta/shared";
import { assessDamianInputSecurity } from "@coretta/shared/damian-security";

const schema = z.object({
  intent: z.enum(["send", "swap", "bridge", "other"]), recipient: z.string().max(40),
  amount: z.string().max(16), asset: z.enum(["USDC", "EURC", ""]), output: z.enum(["USDC", "EURC", ""]),
  source: z.string().max(48), destination: z.string().max(48),
}).strict();
export const intentFormat = { type: "json_schema", name: "coretta_intent", strict: true,
  schema: { type: "object", additionalProperties: false, required: Object.keys(schema.shape),
    properties: Object.fromEntries(Object.keys(schema.shape).map(k => [k, { type: "string" }])) } };

export function canInterpret(text: string) {
  return text.length <= 350 && assessDamianInputSecurity(text).allowed &&
    /\b(?:usdc|eurc)\b/i.test(text) && /\d/.test(text) &&
    !/[?@;:"“”/]|0x|\b(?:not|don't|don’t|never|unless|maybe|if|when|already|imagine|example|instead|cancel|stop|without|before|after|explain|how|should|why|what|did|or|and|then|except|history|mainnet|usdt|eth|btc|sol)\b/i.test(text);
}

// Only suggest a restatement. Never pass model output to quoting or execution.
export function groundedSuggestion(text: string, raw: unknown) {
  const result = schema.safeParse(raw);
  if (!result.success || !canInterpret(text)) return null;
  const { intent, amount, recipient, asset, output, source, destination } = result.data;
  const amounts = text.match(/[+-]?\d+(?:\.\d+)?/g);
  if (amounts?.length !== 1 || amounts[0] !== amount || !/^\d+(?:\.\d{1,6})?$/.test(amount) ||
      Number(amount) <= 0 || Number(amount) > 100 || !asset) return null;
  if (text.toUpperCase().match(/\b(?:USDC|EURC)\b/g)?.join(",") !== [asset, output].filter(Boolean).join(",")) return null;
  const chain = (v: string) => CCTP_EVM_TESTNET_DESTINATIONS.find(c => c.aliases.some(a => a.toLowerCase() === v.toLowerCase()));
  const lower = " " + text.toLowerCase().replace(/[.,!]/g, " ") + " ";
  const has = (v: string) => lower.includes(" " + v.toLowerCase() + " ");
  if ([source, destination].some(v => v && (!has(v) || !chain(v)))) return null;
  const mentioned = CCTP_EVM_TESTNET_DESTINATIONS.filter(c => c.aliases.some(has));
  if (mentioned.some(c => c.id !== chain(source)?.id && c.id !== chain(destination)?.id)) return null;
  const base = amount + " " + asset;
  if (intent === "send" && !output && !destination && /^[\p{L}'-]{2,40}$/u.test(recipient) &&
    has(recipient) && !chain(recipient) && !/^(?:usdc|eurc|me|him|her|them|my|it|wallet|address|please)$/i.test(recipient))
    return "Send " + base + " to " + recipient + (source ? " on " + source : "");
  if (intent === "swap" && output && output !== asset && !recipient && !destination && (!source || chain(source)?.id === "Arc_Testnet"))
    return "Swap " + base + " to " + output + " on Arc";
  if (intent === "bridge" && asset === "USDC" && !recipient && !output && source && destination &&
      chain(source)?.id !== chain(destination)?.id && lower.includes(" from " + source.toLowerCase() + " ") &&
      lower.includes(" to " + destination.toLowerCase() + " ") && /\bmy (?:own )?wallet\b/i.test(text))
    return "Bridge " + base + " from " + source + " to " + destination + " to my wallet";
  return null;
}

const topics: Record<string, RegExp> = {
  sends: /\b(?:send|transfer|pay|remit|give)\b/i, swaps: /\b(?:swap|exchange|convert)\b/i,
  bridges: /\b(?:bridge|cctp)\b/i, balances: /\bbalances?\b/i, history: /\b(?:yesterday|history|spent)\b/i,
  guard: /\b(?:guard|limits)\b/i, arrival: /\b(?:arrival|payment request)\b/i, earn: /\b(?:earn|apy|aave)\b/i,
  markets: /\b(?:market|solana|price|peg)\b/i, cancellation: /\b(?:cancel|stop|forget)\b/i,
};
export function summarizeTopics(messages: string[]) {
  const seen = new Set<string>();
  for (const text of messages) {
    if (!assessDamianInputSecurity(text).allowed) continue;
    for (const [label, pattern] of Object.entries(topics)) {
      if (pattern.test(text)) { seen.delete(label); seen.add(label); }
    }
  }
  return Array.from(seen).slice(-7).join(", ");
}
