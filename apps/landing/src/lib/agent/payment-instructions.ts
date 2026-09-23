import { findCctpEvmTestnetDestinationMentions, parseCctpRoute } from "@coretta/shared";
import { normalizeBridgeAmountWords } from "./bridge-language";
import { isPaymentDiscussion, normalizePaymentLanguage } from "./payment-language";

const verbs = "bridge|move|route|shift|relocate|migrate|transport|deliver|bring|take|port|push|pull|send|transfer|pay|remit|forward|dispatch|wire|swap|convert|exchange|trade|change|switch|turn";
const normalize = (text: string) => normalizePaymentLanguage(normalizeBridgeAmountWords(text));

/** Separate explicit actions before scanning networks. Recipient/network lists aren't action boundaries. */
export function splitPaymentInstructions(input: string): string[] | null {
  if (isPaymentDiscussion(input)) return null;
  const boundary = new RegExp(
    `(?:[,;\\n]+\\s*(?:(?:and(?:\\s+then)?|then|also|plus|next|separately)\\s+)?|[.!?]\\s+|\\s+(?:and(?:\\s+then)?|then|also|plus|as\\s+well\\s+as|after\\s+that|separately)\\s+)(?=(?:(?:please|kindly|also|separately)\\s+)*(?:${verbs})\\s+)`,
    "gi",
  );
  const pieces = input.split(boundary).map((part) => normalize(part.replace(/^(?:also|separately)\s+/i, "")));
  if (pieces.length < 2 || !new RegExp(`^(?:${verbs})\\b`, "i").test(pieces[0]) ||
      !/\d+(?:\.\d+)?\s*(?:USDC|EURC)\b/i.test(pieces[0])) return null;

  const groups: string[] = [];
  for (const piece of pieces) {
    const prior = groups.at(-1);
    const swap = prior && /^swap\s+\d+(?:\.\d+)?\s+(USDC|EURC)\s+(?:to|into|for)\s+(USDC|EURC)\b/i.exec(prior);
    // Keep existing swap-to-payment flows together when they use the swap's network/output.
    const nextAmountAsset = piece.match(/^\w+\s+\d+(?:\.\d+)?\s+(USDC|EURC)\b/i)?.[1];
    const route = swap && /^(?:send|bridge|move|route)\b/i.test(piece) ? parseCctpRoute(piece) : null;
    const explicitIndependent = /\bseparately\b/i.test(input);
    const differentSendNetwork = /^send\b/i.test(piece) && route?.destinations.some((mention) => mention.chain.id !== "Arc_Testnet");
    if (swap && route && !explicitIndependent && !differentSendNetwork && (!route.explicitSource || route.source.id === "Arc_Testnet") &&
        (!nextAmountAsset || nextAmountAsset.toUpperCase() === swap[2].toUpperCase())) {
      groups[groups.length - 1] = `${prior} and ${piece}`;
    } else if (prior && /\bbridge\b/i.test(prior) && /^send\b/i.test(piece) &&
      (/^send\s+(?:(?:it|that|the output)\s+)?to\b/i.test(piece) || /\b(?:each|every)\s+(?:wallet|address|recipient)\b/i.test(piece))) {
      // "Bridge 20 ... and send 1 to each wallet" describes a single bridge allocation.
      groups[groups.length - 1] = `${prior} and ${piece}`;
    } else {
      groups.push(piece);
    }
  }
  return groups.length > 1 ? groups : null;
}

export type PendingPaymentInstructions = {
  instructions: string[];
  selectedIndex?: number;
  submittedIndices: number[];
};

const ordinals = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth", "twentieth"];

/** Selection creates a fresh preview, never an execution authorization. */
export function selectPaymentInstruction(input: string, pending: PendingPaymentInstructions | null):
  { instruction: string; index: number } | { message: string } | null {
  const text = input.trim().toLowerCase().replace(/[.!?]+$/, "")
    .replace(/^(?:(?:please|kindly|just|only)\s+)+/, "")
    .replace(/^(?:(?:can|could|would) you\s+)?(?:(?:do|prepare|preview|start|begin|handle|proceed|continue|go ahead)(?:\s+(?:with|on))?\s+)?(?:just\s+|only\s+)?(?:the\s+)?/, "")
    .replace(/\s+(?:please|for now|first|only)$/, "");
  const ordinal = new RegExp(`^(?:(${ordinals.join("|")})|([1-9]\\d?)(?:st|nd|rd|th)?)(?:\\s+(?:part|one|action|step|request|task|transaction))?$`).exec(text);
  const numbered = /^(?:part|action|step|request|task|number|option)\s*#?\s*([1-9]\d?)$/.exec(text);
  const named = /^(bridge|bridging|swap|swapping|conversion|send|sending|transfer|payment)(?:\s+(?:part|one|action|request|task|transaction))?$/.exec(text);
  const relative = /^(?:next|other|last|remaining)(?:\s+(?:part|one|action|step|request|task|transaction))?$/.test(text);
  const all = /^(?:both|all)(?:\s+(?:parts|actions|steps|requests|tasks|transactions|of them))?$/.test(text);
  if (!ordinal && !numbered && !named && !relative && !all) return null;
  if (named && !pending) return null;
  if (!pending) return { message: "I don't have a list of actions in this chat to select from. Restate the payment you want me to preview." };
  if (all) return { message: "I'll prepare one preview at a time so each action has its own fees and confirmation. Which part should I prepare first?" };
  let index = ordinal ? (ordinal[1] ? ordinals.indexOf(ordinal[1]) : Number(ordinal[2]) - 1) : numbered ? Number(numbered[1]) - 1 : -1;
  if (named) {
    const kind = /^(swap|swapping|conversion)$/.test(named[1]) ? /^swap\b/i : /^(bridge|bridging)$/.test(named[1]) ? /^(bridge|move|route|shift|relocate|migrate|transport|bring|take|port|push|pull)\b/i : /^send\b/i;
    const matches = pending.instructions.flatMap((instruction, i) => kind.test(instruction) ? [i] : []);
    if (matches.length !== 1) return { message: "Which numbered part do you mean? That action name doesn't identify one unique request." };
    index = matches[0];
  }
  if (relative) {
    if (/^last\b/.test(text)) index = pending.instructions.length - 1;
    else if (/^next\b/.test(text)) index = (pending.selectedIndex ?? -1) + 1;
    else {
      const remaining = pending.instructions.flatMap((_, i) => i !== pending.selectedIndex && !pending.submittedIndices.includes(i) ? [i] : []);
      if (remaining.length !== 1) return { message: "Which numbered part should I prepare? There isn't one unique remaining action." };
      index = remaining[0];
    }
  }
  if (index < 0 || index >= pending.instructions.length) return { message: `This request has ${pending.instructions.length} parts. Choose a number from 1 to ${pending.instructions.length}.` };
  if (pending.submittedIndices.includes(index)) return { message: "That part has already been submitted. Check its receipt in Activity before requesting another payment." };
  return { instruction: pending.instructions[index], index };
}

/** Reject unsupported swap networks instead of silently substituting Arc. */
export function scopeSwapNetwork(text: string): { text: string; error?: string } {
  if (!/^swap\b/i.test(text)) return { text };
  const end = text.search(/(?:,\s*|\s+)(?:(?:and(?:\s+then)?|then|after\s+that)\s+)?(?:send|bridge|move|route|pay|transfer|split|divide|distribute)\b/i);
  const head = end < 0 ? text : text.slice(0, end);
  const mentions = findCctpEvmTestnetDestinationMentions(head);
  if (/\bmainnet\b/i.test(head)) return { text, error: "This local swap integration uses Arc Testnet. I won't replace a mainnet instruction with a testnet swap." };
  if (mentions.some((mention) => mention.chain.id !== "Arc_Testnet")) return { text, error: "Swaps are currently enabled on Arc only. I won't move this swap to another network. You can choose a different part or request an Arc swap." };
  const clauses = [...head.matchAll(/\b(?:on|in|from|via|using|over)\s+(?:the\s+)?([a-z][\w-]*)/gi)];
  if (clauses.some((clause) => !mentions.some((mention) => mention.start === clause.index! + clause[0].lastIndexOf(clause[1])))) {
    return { text, error: "I couldn't verify the requested swap network. Swaps are currently enabled on Arc only." };
  }
  const cleaned = head.replace(/\b(?:on|in|from|via|using|over)\s+(?:the\s+)?arc(?:[\s_-]+testnet)?(?:\s+(?:network|chain))?\b/gi, "").replace(/\s+/g, " ").trim();
  return { text: cleaned + (end < 0 ? "" : text.slice(end)) };
}
