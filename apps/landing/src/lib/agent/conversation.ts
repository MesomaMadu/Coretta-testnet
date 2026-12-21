import { CCTP_EVM_TESTNET_DESTINATIONS } from "@coretta/shared";
import { validateAmountToken, detectPromptInjection } from "./security";
import { isPaymentDiscussion, isPaymentCancellation, normalizePaymentLanguage, completePaymentClarification, paymentClarification, paymentPause } from "./payment-language";

const networks = new Map(CCTP_EVM_TESTNET_DESTINATIONS.flatMap(c => c.aliases.map(alias => [alias.toLowerCase(), c.label] as const)));
type Slots = { recipient: string; amount?: string; asset?: string };
const name = /^\p{L}[\p{L}'-]{1,39}(?: +\p{L}[\p{L}'-]{0,39}){0,3}$/u;

export function normalizeInformalSend(input: string) {
  if (isPaymentDiscussion(input)) return input;
  const text = normalizePaymentLanguage(input.replace(/^(?:abeg|biko|oya)[,\s]+/i, ""))
    .replace(/^(?:abeg|biko|oya)[,\s]+/i, "")
    .replace(/^(?:send|give|pay)\s+(?:(?:that\s+)?my\s+(?:guy|friend|padi)\s+)?/i, "send ")
    .replace(/^(?:run|credit|dash)\s+(.+?)\s+(?:with\s+)?(?=\d)/iu, "send $1 ")
    .replace(/^(?:let|make|i want|i need|can you make|make sure)\s+(.+?)\s+(?:to\s+)?(?:have|receive|get|collect)\s+(?=\d)/iu, "send $1 ")
    .replace(/^(?:get|pass|send)\s+(\d+(?:\.\d+)?\s*(?:USDC|EURC))\s+(?:over|across|through)?\s*to\s+/i, "send $1 to ")
    .replace(/^make\s+([\p{L}'-]+)\s+(?:receive|get|collect)\s+/iu, "send $1 ")
    .replace(/^(?:move|give)\s+(?=\d+(?:\.\d+)?\s*(?:USDC|EURC)\s+to\s+[\p{L}'-]+$)/iu, "send ");
  return text;
}

function start(text: string): Slots | null {
  const m = /^(?:send|transfer)\s+(?:some\s+)?(?:money|funds|cash)\s+to\s+([\p{L}' -]+)$/iu.exec(text)
    ?? /^(?:send|transfer)\s+(?:to\s+)?([\p{L}'-]+(?: +[\p{L}'-]+){0,3}?)(?:\s+(?:(?:some\s+)?(?:money|funds|cash)|(\d+(?:\.\d+)?)\s*(USDC|EURC)?))?$/iu.exec(text);
  if (!m || /\b(?:and|or|on|to|some|money|usdc|eurc|usdt|instead|it|my|that|the|last|previous|same|address|wallet|recipient|payment|transfer|again)\b/i.test(m[1]) || !name.test(m[1]) || networks.has(m[1].toLowerCase()) ||
    /^(?:to|the|usdc|eurc|usdt|money|funds|cash|it|this|that|me|him|her|them|all|everything|more|again|some|please|now|nothing)$/i.test(m[1])) return null;
  return { recipient: m[1], amount: m[2], asset: m[3]?.toUpperCase() };
}
function prompt(draft: Slots) {
  if (!draft.amount) return "How much would you like to send " + draft.recipient + "? Include USDC or EURC.";
  if (!validateAmountToken(draft.amount)) return "Use a positive amount up to 100 with at most six decimal places.";
  if (!draft.asset) return "Which token should I send to " + draft.recipient + ", USDC or EURC?";
  return "Which network should I use to send " + draft.amount + " " + draft.asset + " to " + draft.recipient + "?";
}
export function normalizeEdit(text: string) {
  return text.trim().replace(/[.!]+$/, "").replace(/^(?:(?:ok(?:ay)?|actually|instead|no|sorry|please)[,\s]+)+/i, "")
    .replace(/\s+(?:instead|please)$/i, "").trim();
}

export function paymentEdit(text: string) {
  const match = /^(?:(?:make (?:it|that|the amount)|(?:change|switch|update|set) (?:it|that|(?:the )?(?:amount|currency|token|asset)) to|use|i (?:meant|mean)|it should be|let it be|send|set it at|the amount is|make am|put)\s+)?(?:(\d+(?:\.\d+)?)\s*(USDC|EURC)?|(USDC|EURC))(?:\s+(?:(?:on|via|using|from)\s+)?([a-z][\w -]*))?$/i.exec(text);
  if (!match || (match[4] && !networks.has(match[4].toLowerCase()))) return null;
  return { amount: match[1], asset: (match[2] ?? match[3])?.toUpperCase(), network: match[4] };
}

export function recipientEdit(text: string) {
  const match = /^(?:(?:change|switch|update|set|replace) (?:the )?(?:recipient|beneficiary|receiver|destination|payee|name) (?:to|with)|(?:send|pay|transfer)(?: it| that)? to|(?:the )?recipient (?:is|should be)|(?:i meant|i mean|use|make it)(?: to)?|to)\s+(.+)$/i.exec(text);
  if (!match) return null;
  const label = match[1].replace(/\s*,?\s+not\s+[\p{L}'-]+$/iu, "");
  if (networks.has(label.toLowerCase()) || /\b(?:usdc|eurc|usdt|or|and|on|instead|him|her|them|it|me|that|the|to|not)\b/i.test(label)) return null;
  return /^(?:0x[\da-f]{40}|[\w.+-]+@[\w.-]+\.\w+|@?\p{L}[\p{L}'-]*(?: +\p{L}[\p{L}'-]*){0,4})$/iu.test(label) ? label : null;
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
  if (active?.slots && /^(?:send|transfer) (?:it |that )?to /i.test(text) && recipientEdit(text)) {
    const next = { ...active.slots, recipient: recipientEdit(text)! };
    return { state: { slots: next, updated: now }, question: prompt(next) };
  }
  const first = start(text);
  if (first) return { state: { slots: first, updated: now }, question: prompt(first) };
  const slots = active?.slots;
  if (slots) {
    const answer = normalizeEdit(text);
    const changeFrom = /^(?:change|replace|switch) (.+?) (?:to|with) (.+)$/i.exec(answer);
    const target = changeFrom?.[1].toLowerCase() === slots.recipient.toLowerCase() ? "to " + changeFrom[2]
      : /^\p{L}[\p{L}'-]+ instead$/iu.test(text) ? "to " + answer : answer;
    const recipient = recipientEdit(target);
    if (recipient) {
      const next = { ...slots, recipient };
      return { state: { slots: next, updated: now }, question: prompt(next) };
    }
    const edit = paymentEdit(answer);
    const network = networks.get((edit?.network ?? answer.replace(/^(?:on|from|use|via)\s+/i, "")).toLowerCase());
    if (edit || network) {
      const next = { ...slots, amount: edit?.amount ?? slots.amount, asset: edit?.asset ?? slots.asset };
      const state = { slots: next, updated: now };
      if (!network || !next.amount || !next.asset || !validateAmountToken(next.amount)) return { state, question: prompt(next) };
      if (next.asset === "EURC" && network !== "Arc Testnet") return { state, question: "EURC sends use Arc. Which network and asset would you like?" };
      return { instruction: "send " + next.amount + " " + next.asset + " to " + next.recipient + " on " + network };
    }
    if (/^(?:change|replace|switch|use|make it|i meant|actually|instead|no\b|not\b|[-+.\d])|\b(?:usdt|usdc|eurc|instead)\b/i.test(text) && !/^(?:send|transfer|pay|bridge|swap|convert|exchange|split|move|remit|forward)\b/i.test(text))
      return { question: "I couldn’t verify that correction. Please restate the full payment so I don’t reuse the old details." };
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

type StoredTurn = { id: string; role: string; content: string; createdAt: string };

// Persist only a message ID, never a name, wallet or instruction. Clear it before
// writing the next turn so a failed cancellation cannot revive an earlier draft.
export function checkpointDraft(conversationId: string | null, messageId?: string) {
  if (!conversationId) return;
  try {
    const key = "coretta:damian:unfinished:" + conversationId;
    if (messageId) localStorage.setItem(key, messageId);
    else localStorage.removeItem(key);
  } catch { /* Recovery is optional when browser storage is unavailable. */ }
}

export function recoverCheckedDraft(conversationId: string, messages: StoredTurn[]) {
  try {
    const lastUser = messages.filter(message => message.role === "user").at(-1);
    if (lastUser && localStorage.getItem("coretta:damian:unfinished:" + conversationId) === lastUser.id)
      return recoverConversation(messages);
  } catch { /* Fail closed if the latest user turn cannot be verified. */ }
  return undefined;
}
