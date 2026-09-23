export type PaymentControlsIntent = { kind: "guard" } | { kind: "request"; token: string } |
  { kind: "create-request"; amount: string; asset: "USDC" | "EURC" };

export function parsePaymentControlsIntent(input: string): PaymentControlsIntent | null {
  const text = input.trim().replace(/[.!?]+$/, "").replace(/^(?:(?:please|can you|could you|would you|kindly)\s+)+/i, "");
  if (/^(?:(?:show|check|read|open|review|explain)\s+(?:(?:me|my|the|current)\s+)*)?(?:coretta\s+)?guard(?:\s+(?:settings|limits|policy|controls))?$/i.test(text)) return { kind: "guard" };
  const request = /^(?:pay|review|check|open|inspect)\s+(?:(?:this|the|a|payment|request|link)\s+)*(?:(?:https?:\/\/[^\s#]+)#request=)?([A-Za-z0-9_-]{43})$/i.exec(text);
  if (request) return { kind: "request", token: request[1] };
  const create = /^(?:request|ask for|create (?:a |my )?(?:payment )?request(?: for)?|generate (?:a )?(?:payment )?request(?: for)?)\s+(\d+(?:\.\d{1,6})?)\s+(USDC|EURC)$/i.exec(text);
  if (create && Number(create[1]) > 0 && Number(create[1]) <= 100) return { kind: "create-request", amount: create[1], asset: create[2].toUpperCase() as "USDC" | "EURC" };
  return null;
}
