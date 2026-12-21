import { decimalToMicro, formatMicro } from "./multi-send";

export type DamianAccountBalance = {
  walletAddress?: string;
  balanceUsdc: string;
  balanceEurc: string;
  balanceStatus?: "ready" | "unavailable";
  balanceUpdatedAt?: string | null;
};

export type DamianChainBalances = {
  walletAddress: string;
  token: "USDC";
  updatedAt: string;
  chains: Array<{
    id: string;
    label: string;
    chainId: number;
    balance: string | null;
    status: "ready" | "unavailable";
  }>;
};

export function isDamianBalanceQuestion(text: string): boolean {
  return /\b(?:balances?|how\s+much\s+(?:(?:usdc|eurc|money|cash)\s+)?(?:do i have|is (?:in|left)|have i got)|wallet\s+summary|show\s+(?:me\s+)?my\s+wallet)\b/i.test(text);
}

export function verifiedAmount(value: string | null | undefined, ready: boolean): string | null {
  const amount = ready && typeof value === "string" ? decimalToMicro(value) : null;
  return amount === null ? null : formatMicro(amount);
}

/** Balance-only labels. Keep full network names in routing and transaction previews. */
export function balanceChainName(label: string): string {
  if (label === "Apothem Network") return "XDC";
  const name = label.replace(/\b(?:Testnet|Sepolia|Fuji|Amoy|Apothem|Hoodi|Atlantic)\b/gi, "").replace(/\s+/g, " ").trim();
  return name === "OP" ? "Optimism" : name;
}

export function newestVerifiedBalance(
  primary: string | null,
  primaryUpdatedAt: string | number | null | undefined,
  secondary: string | null,
  secondaryUpdatedAt: string | number | null | undefined,
): string | null {
  const time = (value: typeof primaryUpdatedAt) => typeof value === "number" ? value : Date.parse(value ?? "");
  if (primary === null) return secondary;
  if (secondary === null) return primary;
  return time(secondaryUpdatedAt) > time(primaryUpdatedAt) ? secondary : primary;
}

/** Derive the displayed total from exactly the verified rows, using six-decimal math. */
export function summarizeVerifiedUsdc(chains: ReadonlyArray<{ id: string; balance: string | null; status: "ready" | "unavailable" }>) {
  const unique = new Map(chains.map((chain) => [chain.id, chain]));
  let total = 0n;
  let readyCount = 0;
  for (const chain of unique.values()) {
    const balance = verifiedAmount(chain.balance, chain.status === "ready");
    if (balance === null) continue;
    total += decimalToMicro(balance)!;
    readyCount++;
  }
  return {
    total: readyCount ? formatMicro(total) : null,
    readyCount,
    chainCount: unique.size,
    complete: unique.size > 0 && readyCount === unique.size,
  };
}

/** Use only verified reads for totals. Arc's native and ERC-20 USDC are one balance. */
export function formatDamianWalletSummary(
  account: DamianAccountBalance,
  snapshot: DamianChainBalances | null,
): string {
  const walletAddress = account.walletAddress?.trim();
  const scopedSnapshot = walletAddress && snapshot?.token === "USDC" &&
    snapshot.walletAddress.toLowerCase() === walletAddress.toLowerCase() ? snapshot : null;
  const chains = new Map(scopedSnapshot?.chains.map((chain) => [chain.id, chain]) ?? []);
  const arc = chains.get("Arc_Testnet");
  const arcUsdc = newestVerifiedBalance(
    verifiedAmount(account.balanceUsdc, account.balanceStatus === "ready"), account.balanceUpdatedAt,
    verifiedAmount(arc?.balance, arc?.status === "ready"), scopedSnapshot?.updatedAt,
  );
  const arcEurc = verifiedAmount(account.balanceEurc, account.balanceStatus === "ready");
  const unavailable = "Unavailable";
  const lines = [
    "Wallet balances",
    "",
    `Smart wallet: ${walletAddress || "Not provisioned"}`,
    "",
    "Arc",
    `USDC: ${arcUsdc ?? unavailable}`,
    `EURC: ${arcEurc ?? unavailable}`,
  ];
  lines.push("", "CCTP chain balances (USDC)");
  if (!scopedSnapshot || chains.size === 0) {
    lines.push("Cross-chain balances are unavailable right now. These are not zero balances. Please retry.");
    lines.push("", arcUsdc === null ? "USDC total: unavailable." : `Known USDC subtotal: ${arcUsdc} USDC. Only Arc could be verified.`);
    return lines.join("\n");
  }

  chains.set("Arc_Testnet", { id: "Arc_Testnet", label: "Arc", chainId: 5042002, balance: arcUsdc, status: arcUsdc === null ? "unavailable" : "ready" });
  const { total, readyCount, chainCount, complete } = summarizeVerifiedUsdc([...chains.values()]);
  for (const chain of chains.values()) {
    if (chain.id === "Arc_Testnet") continue;
    const balance = verifiedAmount(chain.balance, chain.status === "ready");
    lines.push(`${balanceChainName(chain.label)}: ${balance === null ? unavailable : `${balance} USDC`}`);
  }
  lines.push("", `Verified balances: ${readyCount} of ${chainCount} chains.`);
  if (readyCount === 0) {
    lines.push("USDC total: unavailable. No chain balance could be verified.");
  } else if (!complete) {
    lines.push(`Known USDC subtotal: ${total} USDC. Unavailable balances aren't included, so the full total isn't known yet.`);
  } else {
    lines.push(`Total USDC: ${total} USDC.`);
  }
  lines.push("EURC is separate from the USDC total.");
  return lines.join("\n");
}
