import { CCTP_EVM_TESTNET_DESTINATIONS } from "@coretta/shared";
import { validateAmountToken, detectPromptInjection } from "./security";
import { isPaymentDiscussion, isPaymentCancellation, normalizePaymentLanguage, completePaymentClarification, paymentClarification, paymentPause } from "./payment-language";

const networks = new Map(CCTP_EVM_TESTNET_DESTINATIONS.flatMap(c => c.aliases.map(alias => [alias.toLowerCase(), c.label] as const)));
type Slots = { recipient: string; amount?: string; asset?: string };
const name = /^[\p{L}][\p{L}'-]{1,39}$/u;

export function normalizeInformalSend(input: string) {
  if (isPaymentDiscussion(input)) return input;
  const text = normalizePaymentLanguage(input.replace(/^(?:abeg|biko|oya)[,\s]+/i, ""))
    .replace(/^(?:abeg|biko|oya)[,\s]+/i, "")
    .replace(/^(?:send|give|pay)\s+(?:(?:that\s+)?my\s+(?:guy|friend|padi)\s+)?/i, "send ")
    .replace(/^make\s+([\p{L}'-]+)\s+(?:receive|get|collect)\s+/iu, "send $1 ")
    .replace(/^(?:move|give)\s+(?=\d+(?:\.\d+)?\s*(?:USDC|EURC)\s+to\s+[\p{L}'-]+$)/iu, "send ");
  return text;
}

function start(text: string): Slots | null {
  const m = /^(?:send|transfer)\s+(?:to\s+)?([\p{L}'-]+)(?:\s+(?:(?:some\s+)?(?:money|funds|cash)|(\d+(?:\.\d+)?)\s*(USDC|EURC)?))?$/iu.exec(text)
    ?? /^(?:send|transfer)\s+(?:some\s+)?(?:money|funds|cash)\s+to\s+([\p{L}'-]+)$/iu.exec(text);
  if (!m || !name.test(m[1]) || networks.has(m[1].toLowerCase()) ||
    /^(?:to|the|usdc|eurc|usdt|money|funds|cash|it|this|that|me|him|her|them|all|everything|more|again|some|please|now|nothing)$/i.test(m[1])) return null;
  return { recipient: m[1], amount: m[2], asset: m[3]?.toUpperCase() };
}
function prompt(draft: Slots) {
  if (!draft.amount) return "How much would you like to send " + draft.recipient + "? Include USDC or EURC.";
  if (!validateAmountToken(draft.amount)) return "Use a positive amount up to 100 with at most six decimal places.";
  if (!draft.asset) return "Which token should I send to " + draft.recipient + ", USDC or EURC?";
  return "Which network should I use to send " + draft.amount + " " + draft.asset + " to " + draft.recipient + "?";
}
export type Working = { slots?: Slots; clarification?: string; updated: number };
type Turn = { state?: Working; question?: string; instruction?: string };
export function advanceConversation(input: string, prior?: Working, now = Date.now()): Turn {
  const active = prior && now >= prior.updated && now - prior.updated < 30 * 60_000 ? prior : undefined;
  if (isPaymentCancellation(input)) return {};
  if (detectPromptInjection(input)) return { state: active };
  const pause = paymentPause(input);
  if (pause) return { question: pause };
  if (isPaymentDiscussion(input)) return { state: active };
  const text = normalizeInformalSend(input);
  const first = start(text);
  if (first) return { state: { slots: first, updated: now }, question: prompt(first) };
  const slots = active?.slots;
  if (slots) {
    const answer = text.replace(/^(?:(?:ok(?:ay)?|actually|instead|no)[,\s]+)+/i, "");
    const edit = /^(?:(?:make (?:it|that)|change (?:it|the amount) to|use)\s+)?(\d+(?:\.\d+)?)\s*(USDC|EURC)?(?:\s+instead)?$/i.exec(answer);
    if (edit || /^(USDC|EURC)$/i.test(answer)) {
      const next = { ...slots, amount: edit?.[1] ?? slots.amount, asset: edit ? edit[2]?.toUpperCase() ?? slots.asset : answer.toUpperCase() };
      return { state: { slots: next, updated: now }, question: prompt(next) };
    }
    const network = networks.get(answer.replace(/^(?:on|from|use|via)\s+/i, "").toLowerCase());
    if (network) {
      if (!slots.amount || !slots.asset || !validateAmountToken(slots.amount)) return { state: active, question: prompt(slots) };
      if (slots.asset === "EURC" && network !== "Arc Testnet") return { state: active, question: "EURC sends use Arc. Which network and asset would you like?" };
      return { instruction: "send " + slots.amount + " " + slots.asset + " to " + slots.recipient + " on " + network };
    }
    if (/^(?:resume|continue|what were we doing|where were we|go on)$/i.test(answer)) return { state: active, question: prompt(slots) };
  }
  if (paymentClarification(text)) return { state: { clarification: text, updated: now } };
  if (/^(?:send|transfer|pay|bridge|swap|convert|exchange|split|move|remit|forward)\b/i.test(text)) return {};
  if (active?.clarification && !/\b(?:balance|history|spent|fees?|earn|help|thanks|hello|price|guard|yes|no)\b/i.test(text)) {
    const completed = completePaymentClarification(text, active.clarification);
    if (completed) return { instruction: completed };
  }
  return { state: active };
}

/** Only incomplete user instructions are replayed. Never restore a preview, quote, approval or a model response. */
export function recoverConversation(messages: Array<{ role: string; content: string; createdAt: string }>, now = Date.now()) {
  let state: Working | undefined;
  for (const message of messages) {
    const time = Date.parse(message.createdAt);
    if (message.role !== "user" || !Number.isFinite(time) || time > now || now - time >= 30 * 60_000) continue;
    state = advanceConversation(message.content, state, time).state;
  }
  return state;
}
