import type { AssetSymbol } from "@/lib/chains";
import type { BatchRecipient } from "./types";
import { validateAmountToken } from "./security";
import {
  parseCctpRoute,
  MAX_BATCH_RECIPIENTS,
  type CctpEvmTestnetChainId,
} from "@coretta/shared";
import {
  displayAccountWalletRecipient,
} from "./wallet-recipient";
import { bridgeRecipient } from "./bridge-language";

const EVM_ADDRESS_ONLY_RE = /^0x[a-fA-F0-9]{40}$/;
const EMAIL_ONLY_RE = /^[\w.+-]+@[\w.-]+\.\w+$/;
const LISTED_IDENTITY_RE = /0x[a-fA-F0-9]{40}(?![a-fA-F0-9])|[\w.+-]+@[\w.-]+\.\w+/g;
const RECIPIENT_LIST_LABEL_RE = /^(?:(?:to|for)\s+)?(?:(?:this|that|the|these|those|following|listed|pasted)\s+)?(?:address(?:es)?|wallet(?:s)?|recipient(?:s)?)\s*:?$/i;
const MICRO_SCALE = 1_000_000n;

export function decimalToMicro(value: string): bigint | null {
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(value.trim());
  if (!match) return null;
  return BigInt(match[1]) * MICRO_SCALE + BigInt((match[2] ?? "").padEnd(6, "0"));
}

export function formatMicro(value: bigint): string {
  const whole = value / MICRO_SCALE;
  const fraction = (value % MICRO_SCALE).toString().padStart(6, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function sumAmounts(recipients: BatchRecipient[]): string {
  return formatMicro(
    recipients.reduce((total, recipient) => total + (decimalToMicro(recipient.amount) ?? 0n), 0n),
  );
}

export type BridgeBatchAllocation = {
  recipients: BatchRecipient[];
  total: string;
  allocation: "equal-total" | "fixed-each" | "custom" | "percentage";
};

export type MultiNetworkBridgePlan = {
  sourceChain: CctpEvmTestnetChainId;
  sourceChainLabel: string;
  recipients: BatchRecipient[];
  total: string;
  allocation: "equal-total" | "fixed-each" | "custom" | "random";
  destinationChains: CctpEvmTestnetChainId[];
};

export type MultiNetworkBridgeParse =
  | { ok: true; plan: MultiNetworkBridgePlan }
  | { ok: false; message: string };

function addressRecipient(address: string, amount: string): BatchRecipient {
  return {
    name: address,
    amount,
    identityType: "address",
    displayAddress: address,
  };
}

/**
 * Parse an explicit multi-recipient CCTP allocation without guessing whether
 * the first amount means a total or an amount for every recipient.
 */
export function parseBridgeBatchAllocation(
  text: string,
  addresses: string[],
): BridgeBatchAllocation | null {
  if (addresses.length < 2 || addresses.length > MAX_BATCH_RECIPIENTS) return null;

  const normalizedAddresses = addresses.map((address) => address.toLowerCase());
  if (new Set(normalizedAddresses).size !== normalizedAddresses.length) return null;

  const customMatches = [
    ...text.matchAll(
      /(\d+(?:\.\d{1,6})?)\s*(?:USDC)?\s+(?:to|for|into)\s+(0x[a-fA-F0-9]{40})(?![a-fA-F0-9])/gi,
    ),
  ];
  if (customMatches.length >= 2) {
    const customByAddress = new Map<string, string>();
    for (const match of customMatches) {
      if (!validateAmountToken(match[1])) return null;
      customByAddress.set(match[2].toLowerCase(), match[1]);
    }
    if (
      customByAddress.size === addresses.length &&
      normalizedAddresses.every((address) => customByAddress.has(address))
    ) {
      const recipients = addresses.map((address) =>
        addressRecipient(address, customByAddress.get(address.toLowerCase())!),
      );
      return { recipients, total: sumAmounts(recipients), allocation: "custom" };
    }
  }

  const percentageMatches = [
    ...text.matchAll(
      /(\d+(?:\.\d{1,4})?)\s*%\s*(?:to|for|into)\s*(0x[a-fA-F0-9]{40})(?![a-fA-F0-9])/gi,
    ),
  ];
  if (percentageMatches.length >= 2) {
    const totalToken = text.match(/(?:bridge|send|transfer|move|route|forward|distribute|split|divide|share|spread|allocate|pay|remit)\s+(\d+(?:\.\d{1,6})?)\s*USDC\b/i)?.[1];
    const totalMicro = totalToken ? decimalToMicro(totalToken) : null;
    if (!totalMicro) return null;
    const percentages = new Map<string, bigint>();
    let percentageTotal = 0n;
    for (const match of percentageMatches) {
      const percentMicro = decimalToMicro(match[1]);
      if (!percentMicro || percentMicro <= 0n) return null;
      percentages.set(match[2].toLowerCase(), percentMicro);
      percentageTotal += percentMicro;
    }
    if (
      percentages.size !== addresses.length ||
      percentageTotal !== 100n * MICRO_SCALE ||
      !normalizedAddresses.every((address) => percentages.has(address))
    ) {
      return null;
    }
    let allocated = 0n;
    const recipients = addresses.map((address, index) => {
      const amountMicro =
        index === addresses.length - 1
          ? totalMicro - allocated
          : (totalMicro * percentages.get(address.toLowerCase())!) / (100n * MICRO_SCALE);
      allocated += amountMicro;
      return addressRecipient(address, formatMicro(amountMicro));
    });
    if (recipients.some((recipient) => decimalToMicro(recipient.amount) === 0n)) return null;
    return { recipients, total: formatMicro(totalMicro), allocation: "percentage" };
  }

  const fixedEach =
    /(?:bridge|send|transfer|move|route|forward|distribute|spread|allocate|pay|remit)\s+(\d+(?:\.\d{1,6})?)\s*USDC\s+(?:(?:to|for)\s+)?(?:each(?:\s+of)?|every|apiece|per\s+(?:wallet|address|recipient))/i.exec(text) ??
    /(?:each|every)\s+(?:wallet|address|recipient)[^.!?]{0,30}?(\d+(?:\.\d{1,6})?)\s*USDC\b/i.exec(text);
  if (fixedEach && validateAmountToken(fixedEach[1])) {
    const amountMicro = decimalToMicro(fixedEach[1]);
    if (!amountMicro) return null;
    const recipients = addresses.map((address) => addressRecipient(address, fixedEach[1]));
    return {
      recipients,
      total: formatMicro(amountMicro * BigInt(addresses.length)),
      allocation: "fixed-each",
    };
  }

  const hasEqualAllocation =
    /\b(?:equally|evenly|equal\s+(?:parts?|shares?)|same\s+amount|even\s+split)\b/i.test(text) ||
    /\b(?:split|divide|share|distribute|spread|allocate)\b[^.!?]{0,100}\b(?:between|among|across)\b/i.test(text) ||
    (addresses.length === 2 && /\bhalf\b[^.!?]{0,60}\b(?:each|both|between)\b/i.test(text));
  if (hasEqualAllocation) {
    const totalToken = text.match(/(\d+(?:\.\d{1,6})?)\s*USDC\b/i)?.[1];
    if (!totalToken || !validateAmountToken(totalToken)) return null;
    const amounts = allocateEqualAmounts(totalToken, addresses.length);
    if (!amounts) return null;
    return {
      recipients: addresses.map((address, index) => addressRecipient(address, amounts[index])),
      total: totalToken,
      allocation: "equal-total",
    };
  }

  return null;
}

export function allocateEqualAmounts(total: string, recipientCount: number): string[] | null {
  const totalMicro = decimalToMicro(total);
  if (
    totalMicro == null ||
    recipientCount < 2 ||
    recipientCount > MAX_BATCH_RECIPIENTS ||
    totalMicro < BigInt(recipientCount)
  ) {
    return null;
  }
  const count = BigInt(recipientCount);
  const base = totalMicro / count;
  const remainder = Number(totalMicro % count);
  return Array.from({ length: recipientCount }, (_, index) =>
    formatMicro(base + (index < remainder ? 1n : 0n)),
  );
}

function stableWeight(seed: string, index: number): bigint {
  let value = 2166136261;
  const source = `${seed}:${index}`;
  for (let cursor = 0; cursor < source.length; cursor += 1) {
    value ^= source.charCodeAt(cursor);
    value = Math.imul(value, 16777619) >>> 0;
  }
  return BigInt((value % 997) + 1);
}

export function allocateRandomAmounts(
  total: string,
  recipientCount: number,
  seed: string,
): string[] | null {
  const totalMicro = decimalToMicro(total);
  if (
    totalMicro == null ||
    recipientCount < 2 ||
    recipientCount > MAX_BATCH_RECIPIENTS ||
    totalMicro < BigInt(recipientCount)
  ) {
    return null;
  }
  const reserved = BigInt(recipientCount);
  const distributable = totalMicro - reserved;
  const weights = Array.from({ length: recipientCount }, (_, index) =>
    stableWeight(seed, index),
  );
  const weightTotal = weights.reduce((total, weight) => total + weight, 0n);
  let allocated = 0n;
  return weights.map((weight, index) => {
    const amount =
      index === weights.length - 1
        ? totalMicro - allocated
        : 1n + (distributable * weight) / weightTotal;
    allocated += amount;
    return formatMicro(amount);
  });
}

function amountTokens(text: string) {
  return [...text.matchAll(/(\d+(?:\.\d{1,6})?)\s*USDC\b/gi)].flatMap(
    (match) =>
      validateAmountToken(match[1])
        ? [{ amount: match[1], index: match.index ?? 0 }]
        : [],
  );
}

function withDestination(
  name: string,
  amount: string,
  destinationChain: CctpEvmTestnetChainId,
  destinationChainLabel: string,
): BatchRecipient {
  return {
    name,
    amount,
    identityType: "address",
    displayAddress: name.startsWith("0x")
      ? name
      : displayAccountWalletRecipient(name),
    destinationChain,
    destinationChainLabel,
  };
}

export function parseMultiNetworkBridgePlan(
  text: string,
): MultiNetworkBridgeParse | null {
  const route = parseCctpRoute(text);
  if (route.error) return { ok: false, message: route.error };
  const mentions = route.destinations;
  const distinctChains = [
    ...new Map(mentions.map((mention) => [mention.chain.id, mention.chain])).values(),
  ];
  if (distinctChains.length < 2) return null;

  const addresses = [...text.matchAll(/0x[a-fA-F0-9]{40}(?![a-fA-F0-9])/g)].map(
    (match) => ({ name: match[0], index: match.index ?? 0 }),
  );
  const accountRecipient = bridgeRecipient(text);
  let legs: Array<{
    name: string;
    destinationChain: CctpEvmTestnetChainId;
    destinationChainLabel: string;
  }> = [];

  if (addresses.length === mentions.length) {
    legs = addresses.map((address, index) => ({
      name: address.name,
      destinationChain: mentions[index].chain.id,
      destinationChainLabel: mentions[index].chain.label,
    }));
  } else if (addresses.length > 1) {
    legs = addresses.map((address) => {
      const nearest = mentions.reduce((best, mention) => {
        const distance = Math.min(
          Math.abs(address.index - mention.start),
          Math.abs(address.index - mention.end),
        );
        return distance < best.distance ? { mention, distance } : best;
      }, { mention: mentions[0], distance: Number.POSITIVE_INFINITY }).mention;
      return {
        name: address.name,
        destinationChain: nearest.chain.id,
        destinationChainLabel: nearest.chain.label,
      };
    });
  } else if (addresses.length === 1) {
    if (!/\b(?:across|between|among|both|each|every|all)\b/i.test(text)) {
      return {
        ok: false,
        message:
          "I found several destination networks but only one wallet assignment. Say that the same address should receive on every network, or provide one wallet for each network.",
      };
    }
    legs = distinctChains.map((chain) => ({
      name: addresses[0].name,
      destinationChain: chain.id,
      destinationChainLabel: chain.label,
    }));
  } else if (accountRecipient) {
    legs = distinctChains.map((chain) => ({
      name: accountRecipient,
      destinationChain: chain.id,
      destinationChainLabel: chain.label,
    }));
  } else {
    return {
      ok: false,
      message:
        "Which wallet should receive USDC on each chain? Provide full EVM addresses, say “my wallet” or “my address” for your Coretta smart wallet, or say “my linked wallet” for your verified external wallet.",
    };
  }

  if (legs.length < 2 || legs.length > MAX_BATCH_RECIPIENTS) {
    return {
      ok: false,
      message: `One bridge plan supports from 2 to ${MAX_BATCH_RECIPIENTS} destination transfers. Reduce the requested recipients or chains.`,
    };
  }
  const uniqueLegs = new Set(
    legs.map(
      (leg) => `${leg.destinationChain}:${leg.name.toLowerCase()}`,
    ),
  );
  if (uniqueLegs.size !== legs.length) {
    return {
      ok: false,
      message:
        "The same wallet and chain pair appears more than once. Combine its amount into one destination transfer.",
    };
  }

  const declaredChainCount = /\b(\d+)\s+(?:destination\s+)?(?:chains|networks)\b/i.exec(text);
  if (declaredChainCount && Number(declaredChainCount[1]) !== distinctChains.length) {
    return {
      ok: false,
      message: `You requested ${declaredChainCount[1]} destination chains, but I identified ${distinctChains.length}. Please name every destination network.`,
    };
  }
  if (/\b(?:in\s+half|into\s+(?:two|2)\s+halves|half\s+(?:to\s+)?each|both\s+(?:chains|networks))\b/i.test(text) && legs.length !== 2) {
    return {
      ok: false,
      message: `You asked for two halves, but named ${legs.length} destination transfers. Which two should receive the halves, or should I split the total equally across all ${legs.length}?`,
    };
  }

  const tokens = amountTokens(text);
  if (tokens.length === 0) {
    return {
      ok: false,
      message: "How much USDC should I divide across these networks?",
    };
  }

  const fixedEach = /\b(\d+(?:\.\d{1,6})?)\s*USDC\s+(?:to\s+)?(?:each|every|per)\b/i.exec(text);
  let amounts: string[] | null = null;
  let total = tokens[0].amount;
  let allocation: MultiNetworkBridgePlan["allocation"];
  if (fixedEach && validateAmountToken(fixedEach[1])) {
    amounts = Array.from({ length: legs.length }, () => fixedEach[1]);
    total = formatMicro((decimalToMicro(fixedEach[1]) ?? 0n) * BigInt(legs.length));
    allocation = "fixed-each";
  } else if (/\b(?:random|randomly|varied|varying|unequal|different|mixed)\b/i.test(text)) {
    amounts = allocateRandomAmounts(total, legs.length, text.toLowerCase());
    allocation = "random";
  } else {
    const candidateAmounts =
      tokens.length === legs.length + 1
        ? tokens.slice(1).map((token) => token.amount)
        : tokens.length === legs.length
          ? tokens.map((token) => token.amount)
          : null;
    const candidateTotal = candidateAmounts
      ? candidateAmounts.reduce(
          (sum, amount) => sum + (decimalToMicro(amount) ?? 0n),
          0n,
        )
      : null;
    if (
      candidateAmounts &&
      candidateTotal &&
      (tokens.length === legs.length || candidateTotal === decimalToMicro(total))
    ) {
      amounts = candidateAmounts;
      total = formatMicro(candidateTotal);
      allocation = "custom";
    } else if (tokens.length > 1) {
      return {
        ok: false,
        message: "The destination amounts don't match the total or the number of transfers. State one amount per destination, and make sure they add up to the total.",
      };
    } else if (
      /\b(?:equal|equally|even|evenly|half|split|divide|share|spread|distribute|allocate)\b/i.test(
        text,
      )
    ) {
      amounts = allocateEqualAmounts(total, legs.length);
      allocation = "equal-total";
    } else {
      return {
        ok: false,
        message:
          "How should I divide the total? Say equally, use varied amounts, state one amount for every destination, or say how much each chain should receive.",
      };
    }
  }

  if (!amounts || amounts.some((amount) => decimalToMicro(amount) === 0n)) {
    return {
      ok: false,
      message:
        "The total is too small to give every destination a positive amount. Increase the total or reduce the number of destinations.",
    };
  }

  return {
    ok: true,
    plan: {
      sourceChain: route.source.id,
      sourceChainLabel: route.source.label,
      recipients: legs.map((leg, index) =>
        withDestination(
          leg.name,
          amounts[index],
          leg.destinationChain,
          leg.destinationChainLabel,
        ),
      ),
      total,
      allocation,
      destinationChains: [...new Set(legs.map((leg) => leg.destinationChain))],
    },
  };
}

export function parseIdentity(token: string): BatchRecipient["identityType"] {
  const t = token.trim();
  if (EVM_ADDRESS_ONLY_RE.test(t)) return "address";
  if (EMAIL_ONLY_RE.test(t)) return "email";
  return "name";
}

/**
 * Split a multi-recipient tail into tokens.
 * Prefers full 0x addresses, then emails, then plain names (comma / "and").
 */
export function splitRecipients(segment: string): string[] {
  const raw = segment.replace(/[.!?]$/, "").trim();
  if (!raw) return [];

  // Extract full addresses and emails first so surrounding prose never becomes a recipient.
  const identities = raw.match(LISTED_IDENTITY_RE) ?? [];
  if (identities.length >= 2) {
    return identities;
  }
  if (identities.length === 1) {
    // One identity plus optional plain names after removing it.
    const rest = raw
      .replace(identities[0], " ")
      .split(/\s*[,;]\s*|\s+and\s+/i)
      .map((s) => s.trim())
      .filter((token) => Boolean(token) && !RECIPIENT_LIST_LABEL_RE.test(token));
    return [identities[0], ...rest];
  }

  return raw
    .split(/\s*[,;]\s*|\s+and\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

function toRecipient(token: string, amount: string): BatchRecipient {
  const name = token.trim();
  const identityType = parseIdentity(name);
  return {
    name,
    amount,
    identityType,
    displayAddress: identityType === "address" ? name : undefined,
  };
}

// Null leaves a single send to the normal parser. A malformed list must
// return an explicit error so it cannot fall through as a smaller payment.
export function parseMultiSend(
  text: string,
  defaultAsset: AssetSymbol,
): { recipients: BatchRecipient[]; asset: AssetSymbol; total: string } | { error: string } | null {
  const match = /^(?:send|transfer|pay|remit|forward|distribute)\s+(\S+?)\s*(USDC|EURC)?\s+(?:to\s+each(?:\s+of)?|each\s+to|to)\s+(?:(?:these|the)\s+)?(?:(?:addresses|wallets|recipients)\s*:?)?\s*([\s\S]+)/i.exec(text);
  if (!match) return null;
  const [, firstAmount, firstAsset, rawTail] = match;
  const tail = rawTail.replace(/^(?:(?:this|that|these|those|the|following)\s+)?(?:address(?:es)?|wallets?|recipients?)\s*:?\s+(?=0x|[\w.+-]+@)/i, "");
  const parts = tail.trim().split(/\s*[,;]\s*(?:and\s+)?|\s+and\s+|\r?\n+/i);
  const invalid = { error: "Please list each recipient clearly, using one token and positive amounts with up to six decimal places. No payment was prepared." };
  if (parts.length === 1) {
    const identities = tail.match(LISTED_IDENTITY_RE);
    if (!identities) return null;
    if (identities.length === 1 && identities[0] === tail) return null;
    if (tail.replace(LISTED_IDENTITY_RE, "").trim()) return invalid;
    parts.splice(0, 1, ...identities);
  }
  if (parts.length > MAX_BATCH_RECIPIENTS || !validateAmountToken(firstAmount)) return invalid;
  const asset = (firstAsset?.toUpperCase() ?? defaultAsset) as AssetSymbol;
  const recipients: BatchRecipient[] = [];
  let explicit: boolean | undefined;
  for (const [index, part] of parts.entries()) {
    const leg = index ? /^(\d+(?:\.\d{1,6})?)\s*(USDC|EURC)?\s+to\s+(.+)$/i.exec(part) : null;
    if (index > 0) {
      explicit ??= Boolean(leg);
      if (explicit !== Boolean(leg)) return invalid;
    }
    const name = (leg?.[3] ?? part).trim();
    const amount = leg?.[1] ?? firstAmount;
    if (!validateAmountToken(amount) || (leg?.[2] && leg[2].toUpperCase() !== asset)) return invalid;
    if (parseIdentity(name) === "name" && (!/^@?\p{L}[\p{L}\d._'-]*(?: +\p{L}[\p{L}'-]*){0,4}$/u.test(name)
      || /\b(?:and|or|each|please|thanks|today|now|instead|wait|then|also|for|to|on)\b/i.test(name))) return invalid;
    recipients.push(toRecipient(name, amount));
  }
  if (!explicit && !/\b(?:to each|each to)\b/i.test(text.slice(0, match[0].length - rawTail.length))) {
    return { error: "Is " + firstAmount + " " + asset + " for each recipient or the total? Say “each” or specify the amount for every recipient." };
  }
  const total = sumAmounts(recipients);
  if (!validateAmountToken(total)) return { error: "The combined amount exceeds 100. Please reduce the total." };
  return { recipients, asset, total };
}

export function parseQuotedOutputSplit(
  text: string,
  defaultAsset: AssetSymbol,
): { recipients: BatchRecipient[]; asset: AssetSymbol } | null {
  const halfToEach = /\bhalf\b[^.!?]{0,40}\b(?:to\s+)?each\b/i.test(text);
  const hasEqualWord = /\b(?:equally|evenly)\b/i.test(text);
  const equalSplit =
    /\b(?:split|divide)\b[^.!?]{0,100}\b(?:equally|evenly)\b/i.test(text) ||
    (hasEqualWord && /\b(?:between|among|across|to|addresses?|wallets?|recipients?)\b/i.test(text));
  if (!halfToEach && !equalSplit) return null;

  const tokens = splitRecipients(text);
  if (
    tokens.length < 2 ||
    tokens.length > MAX_BATCH_RECIPIENTS ||
    (halfToEach && tokens.length !== 2)
  ) {
    return null;
  }
  const recipients = tokens.map((token) => toRecipient(token, "0"));
  if (
    recipients.some(
      (recipient) =>
        recipient.identityType === "name" &&
        (/\b(?:half|each|split|divide|equally|evenly|addresses?|wallets?|recipients?)\b/i.test(
          recipient.name,
        ) ||
          recipient.name.includes("0x")),
    )
  ) {
    return null;
  }
  return { recipients, asset: defaultAsset };
}

export function assessBatchRisk(
  recipients: BatchRecipient[],
  total: string,
): string | undefined {
  const n = recipients.length;
  const totalNum = parseFloat(total);
  if (n >= 8) {
    return `Review all ${n} recipients carefully before confirming this batch.`;
  }
  if (totalNum >= 80) {
    return "Please review carefully. This transfer differs from your normal activity.";
  }
  if (recipients.some((r) => r.identityType === "email" && !r.name.includes("@"))) {
    return undefined;
  }
  return undefined;
}
