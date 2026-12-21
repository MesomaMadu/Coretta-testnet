/** Normalize only the instruction prefix, never names, addresses or quoted history. */
export function normalizePaymentLanguage(input: string): string {
  // Only strip a bounded, non-instructional preamble. Keep the whole action list.
  let text = input.trim()
    .replace(/^(?:for\s+)?(?:invoice|order|reference|ref)\s*#?\s*\d+[,.:]\s*/i, "")
    .replace(/^i\s+(?:paid|sent|transferred)\s+\d+(?:\.\d+)?\s+(?:USDC|EURC)(?:\s+(?:yesterday|earlier|last week))?[.,;]\s*/i, "").replace(/[.!?]+$/, "");
  text = text.replace(/^(?:(?:please|kindly|can you|could you|would you|will you|can you please|could you please|would you please|i want to|i would like to|i'd like to|i need to|i need you to|help me to|help me|let me|i wish to|please help me|could you help me|can you help me)\s+)+/i, "");
  text = text.replace(/\s+(?:please|for me|please for me|thanks|thank you)$/i, "");
  text = text.replace(/^(?:pay|remit|forward|dispatch|deliver|wire|send over|pass along|pass on|make a payment of|make a transfer of|transfer|send a payment of)\s+(?=\d|(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\b)/i, "send ");
  text = text.replace(/^(?:exchange|trade|convert|change|switch|turn|exchange an amount of|convert an amount of|swap an amount of)\s+(?=\d)/i, "swap ");
  return text;
}

/** Discussion and negation must not accidentally become an executable draft. */
export function isPaymentDiscussion(input: string): boolean {
  if (/\?/.test(input) && /\b(?:send|transfer|swap|bridge|pay|give|credit|receive|convert|move)\b/i.test(input)) return true;
  if (/\b(?:as an example|just an example|for example|just testing|for illustration|pretend|maybe|perhaps|could i|would i|did i|do i|will i|what would|how much|how about|what about|whether|can we|should we|is it possible|i might|i may)\b/i.test(input)) return true;
  if (/\b(?:don[’']t|cancel|abort)\b|\bstop\s+(?:sending|swapping|bridging)\b/i.test(input)) return true;
  if (/^["“'‘]/.test(input.trim()) || /\b(?:he said|she said|they said|someone said|already (?:sent|swapped|bridged)|(?:if|unless|until|when)\b)/i.test(input)) return true;
  return /\b(?:don't|do not|never|not yet|without (?:sending|swapping|bridging)|what if|hypothetically|suppose|imagine|explain|how (?:do|does|would|can)|what happens|should i|would it|can i|is it|example of)\b/i.test(input);
}

export function isPaymentCancellation(input: string): boolean {
  const text = input.trim().toLowerCase().replace(/[.!?]+$/, "").replace(/\s+/g, " ")
    .replace(/^(?:(?:actually|please|wait|okay|ok|abeg|biko|oya)[, ]+)+/, "");
  if (/^(?:leave (?:am|it)(?: alone)?|no need(?: again)?|forget (?:about )?(?:am|it)|i(?:'ve| have)? changed my mind|i change my mind|leave it for now|forget about it|no do am|pause (?:it|this|the payment)|make you no send(?: am)?|no send(?: am)?|call (?:it|that) off|don['’]?t bother|do not bother|cancel everything|stop (?:there|that)|hold (?:up|on)|pause|wait|not now|not yet)(?: please)?$/.test(text)) return true;
  return /^(?:no|nope|cancel|stop|abort|never ?mind|forget|leave|scratch|discard|drop|hold off)(?: (?:it|that|this|the|my))?(?: (?:payment|transfer|swap|bridge|draft|preview|plan|request))?(?: please)?$/.test(text)
    || /^(?:don['’]?t|do not) (?:do|send|pay|swap|transfer|bridge|proceed|continue|go ahead)(?: (?:with )?(?:it|that|this|the payment))?(?: please)?$/.test(text);
}

// Run before the chat router, parser and history replay. Never infer that a
// choice means both recipients or that a future instruction means right now.
export function paymentPause(input: string): string | null {
  const text = input.replace(/[\w.+-]+@[\w.-]+\.\w+|@[\w.-]+|0x[a-f\d]{40}\b/gi, "recipient")
    .toLowerCase().replace(/\s+/g, " ").trim();
  if (isPaymentCancellation(text) || /^(?:wait|hold on|pause|not now|not yet|hold off)(?: (?:a bit|a second|for now|it|this|please))?[.!?]*$/.test(text))
    return "I’ve paused this draft. Please restate the payment when you’re ready.";
  if (/^(?:(?:actually|please|no)[,\s]+)*(?:change|switch|update|set) (?:it|(?:the )?(?:amount|currency|asset|token|recipient)) to (?:\d+(?:\.\d+)?\s*(?:usdc|eurc)?|usdc|eurc|[\p{L}'-]+)[.!]?$/u.test(text)) return null;
  if (!/\b(?:run|credit|receive|send|pay|wire|dispatch|deliver|forward|remit|give|transfer|move|bridge|split|swap|trade|exchange|convert|route|shift|port|push|pull|distribute|migrate|relocate|bring|take|transport|switch|turn|change)\b/.test(text) && !/\b(?:get|have)\b.*\d/.test(text)) return null;
  if (/\b(?:don['’]?t|do not|not now|not yet|wait|pause|hold on|hold up|hold off|stop|cancel|abort|no wait|never mind)\b/.test(text))
    return "I’ve cleared the unfinished draft. This won’t reverse any payment already submitted.";
  if (/\b(?:only if|as long as|in case|subject to|unless|until|when|if|assuming|provided|once|pending approval|as soon as|as an example|for example|just an example|as a test|not sure|maybe|perhaps|not today|not right now|not immediately)\b/.test(text))
    return "No payment was prepared. Please give a direct instruction when you're ready to review it.";
  const delayed = /\b(?:in|every) (?:[\w-]+ )?(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?)\b/.test(text);
  const dated = /\b(?:on|by|next|this|every|before) (?:the )?(?:\d{1,4}(?:st|nd|rd|th)?|jan\w*|feb\w*|mar(?:ch)?|apr\w*|may|jun\w*|jul\w*|aug\w*|sep(?:t(?:ember)?)?|oct\w*|nov\w*|dec\w*|weekend|morning|evening)\b/.test(text);
  if (delayed || dated || /\b(?:at (?:the )?(?:end|start|beginning) of|end of (?:the )?(?:month|week|year)|payday|on my birthday|on my next|on the last day|eventually|someday|tomorrow|tonight|later|next (?:week|month|year)|daily|weekly|monthly|recurring|schedule\w*|after (?!that\b)|once (?:i|the|you)|at (?:noon|midnight|\d+(?:[:.]\d+)?(?:am|pm)?)|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/.test(text))
    return "I can’t schedule this payment. Nothing was prepared. Please ask again when you’re ready to review it.";
  if (/\b(?:or|either|instead of|rather than|except|actually|correction|i meant|make (?:it|that) \d+|change (?:it|the amount) to)\b/.test(text) && !/^change (?:it|the amount) to \d+(?:\.\d+)?(?: (?:usdc|eurc))?[.!]?$/.test(text))
    return "Please restate the final amount, token, recipient or destination, and network. I won’t choose between alternatives.";
  if (/\bhow to (?:send|swap|transfer|pay|bridge|convert)\b/.test(text))
    return "Describe the amount, token and destination in Chat, then check the preview. No payment was prepared.";
  if (/(?:^|[\s,;])(?:[−+-]\s*\d+|\d+\.\d{7,}|\d+e[+-]?\d+|\d+,\d+|\.\d+)(?=\s|usdc|eurc|$)/.test(text))
    return "Please use positive amounts up to 100 with at most six decimal places. I won’t round or drop a payment.";
  return null;
}

export function paymentClarification(input: string): string | null {
  const text = normalizePaymentLanguage(input);
  if (/^(?:send|transfer)\s+\d+(?:\.\d+)?\s+(USDC|EURC)$/i.test(text)) return "Who should receive it? Use a wallet address, email, or saved recipient.";
  if (/^(?:send|transfer)\s+\d+(?:\.\d+)?\s+to\s+.+$/i.test(text)) return "Which token should I send, USDC or EURC?";
  if (/^(?:swap|convert)\s+\d+(?:\.\d+)?\s+(USDC|EURC)$/i.test(text)) return "Which token should you receive, USDC or EURC?";
  if (/^(?:swap|convert)\s+(USDC|EURC)\s+(?:to|into|for)\s+(USDC|EURC)$/i.test(text)) return "How much of the source token would you like to swap?";
  return null;
}

export function completePaymentClarification(input: string, pending: string | null): string | null {
  if (!pending) return null;
  if (isPaymentDiscussion(input) || paymentPause(input)) return null;
  const text = normalizePaymentLanguage(input);
  const prior = normalizePaymentLanguage(pending);
  if (/^(?:send|transfer)\s+\d+(?:\.\d+)?\s+(USDC|EURC)$/i.test(prior)) {
    const recipient = text.replace(/^(?:to|for)\s+/i, "");
    if (/^(?:0x[a-fA-F0-9]{40}|[\w.+-]+@[\w.-]+\.\w+|@[a-zA-Z][\w.-]*|[a-zA-Z][a-zA-Z'-]{1,30})$/.test(recipient) && !/^(?:cancel|stop|thanks|hello|yes|no|help|USDC|EURC)$/i.test(recipient)) return `${prior} to ${recipient}`;
  }
  if (/^(?:send|transfer)\s+\d+(?:\.\d+)?\s+to\s+.+$/i.test(prior) && /^(USDC|EURC)$/i.test(text)) return prior.replace(/\s+to\s+/i, ` ${text.toUpperCase()} to `);
  if (/^(?:swap|convert)\s+\d+(?:\.\d+)?\s+(USDC|EURC)$/i.test(prior) && /^(?:(?:to|into|for)\s+)?(USDC|EURC)$/i.test(text)) return `${prior} to ${text.replace(/^(?:to|into|for)\s+/i, "")}`;
  if (/^(?:swap|convert)\s+(USDC|EURC)\s+(?:to|into|for)\s+(USDC|EURC)$/i.test(prior) && /^\d+(?:\.\d{1,6})?$/.test(text)) return prior.replace(/^(swap|convert)\s+/i, `$1 ${text} `);
  return null;
}

/** Continue an unsubmitted single swap into a new compound preview. No quoted output is invented. */
export function compoundPaymentFollowUp(input: string, previous?: TransactionDraft | null): string | null {
  if (!previous || previous.batch?.length || !["swapUSDCtoEURC", "swapEURCtoUSDC"].includes(previous.action)) return null;
  const text = normalizePaymentLanguage(input).replace(/^(?:and then|then|now|next)\s+/i, "");
  const send = /^(?:send|transfer|pay)\s+(?:it|that|the output|the proceeds)\s+to\s+(.+)$/i.exec(text);
  if (send) return `swap ${previous.amount} ${previous.asset} to ${previous.receiveAsset} and send the output to ${send[1]}`;
  const bridge = /^(?:bridge|move)\s+(?:it|that|the output|the proceeds)\s+(?:from arc\s+)?to\s+(.+)$/i.exec(text);
  if (bridge) return `swap ${previous.amount} ${previous.asset} to ${previous.receiveAsset} and bridge the output to ${bridge[1]}`;
  return null;
}
import type { TransactionDraft } from "./types";
