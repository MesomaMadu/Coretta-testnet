/** Normalize only the instruction prefix, never names, addresses or quoted history. */
export function normalizePaymentLanguage(input: string): string {
  let text = input.trim().replace(/[.!?]+$/, "");
  text = text.replace(/^(?:(?:please|kindly|can you|could you|would you|will you|can you please|could you please|would you please|i want to|i would like to|i'd like to|i need to|i need you to|help me to|help me|let me|i wish to|please help me|could you help me|can you help me)\s+)+/i, "");
  text = text.replace(/\s+(?:please|for me|please for me|thanks|thank you)$/i, "");
  text = text.replace(/^(?:pay|remit|forward|dispatch|deliver|wire|send over|pass along|pass on|make a payment of|make a transfer of|transfer|send a payment of)\s+(?=\d|(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\b)/i, "send ");
  text = text.replace(/^(?:exchange|trade|convert|change|switch|turn|exchange an amount of|convert an amount of|swap an amount of)\s+(?=\d)/i, "swap ");
  return text;
}

/** Discussion and negation must not accidentally become an executable draft. */
export function isPaymentDiscussion(input: string): boolean {
  if (/\b(?:don[’']t|cancel|abort)\b|\bstop\s+(?:sending|swapping|bridging)\b/i.test(input)) return true;
  if (/^["“'‘]/.test(input.trim()) || /\b(?:he said|she said|they said|someone said|already (?:sent|swapped|bridged)|(?:if|unless|until|when)\b)/i.test(input)) return true;
  return /\b(?:don't|do not|never|not yet|without (?:sending|swapping|bridging)|what if|hypothetically|suppose|imagine|explain|how (?:do|does|would|can)|what happens|should i|would it|can i|is it|example of)\b/i.test(input);
}

export function isPaymentCancellation(input: string): boolean {
  return /^(?:please\s+)?(?:cancel|stop|abort|never ?mind|forget it|leave it)(?:\s+(?:that|this|the))?(?:\s+(?:payment|transfer|swap|bridge|draft|preview|plan))?[.!?]?$/i.test(input.trim());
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
