export type PoolGroup = {chain:"solana"|"eth"|"base"|"arbitrum";source:string;timestamp:number;
  rows:Array<{name:string;address:string;symbol:string;reserve:number;volume:number|null}>};
export type Market = {
  pools?:PoolGroup[];
  prices: Array<{ symbol: string; usd: number; deviation: number | null; change: number | null; timestamp: number }>;
  liquidity: { source: string; timestamp: number; rows: Array<{ name: string; address: string; reserve: number; volume: number | null }> } | null;
  network: { feeSol: number; slot: number; accountRentSol: number; timestamp: number } | null;
  checkedAt: number;
};
export function assessMarket(data: Market, amount: number, threshold: number, now: number) {
  const fresh = (time: number, age: number) => now >= time - 30_000 && now - time <= age;
  const prices = data.prices.filter(p => fresh(p.timestamp, 300_000) && Number.isFinite(p.usd) && p.usd > 0);
  const sol = prices.find(p => p.symbol === "SOL");
  const network = data.network && fresh(data.network.timestamp, 120_000) ? data.network : null;
  const liquidity = data.liquidity && fresh(data.liquidity.timestamp, 180_000) ? data.liquidity : null;
  const deviations = prices.filter(p => p.deviation !== null && Math.abs(p.deviation) >= threshold);
  const fee = sol && network ? sol.usd * network.feeSol : null;
  const rent = sol && network ? sol.usd * network.accountRentSol : null;
  const values = prices.filter(p => p.deviation !== null).map(p => ({
    symbol: p.symbol, value: amount * p.usd, difference: amount * (p.usd - 1),
  }));
  const pools = (data.pools ?? []).filter(p => fresh(p.timestamp,180_000));
  return { prices, pools, liquidity, network, fee, rent, values, deviations };
}
export function marketBrief(data: Market, now: number, question = "") {
  const match = /(?:^|\s)(\d+(?:\.\d{1,6})?)\s*(?:USDC|USDT)\b/i.exec(question);
  const amount = match && Number(match[1]) > 0 && Number(match[1]) <= 1e9 ? Number(match[1]) : 100;
  const m = assessMarket(data, amount, 0.5, now);
  const lines = m.prices.map(p => p.symbol + " $" + p.usd.toFixed(6) + " at " + new Date(p.timestamp).toLocaleTimeString());
  const warnings = m.deviations.map(p => p.symbol + " is " + p.deviation!.toFixed(3) + "% from $1.");
  return ["Coretta Markets · Data provided by CoinGecko", ...lines,
    m.prices.length < 3 ? "Some current prices are unavailable." : "",
    ...warnings, ...m.values.map(p => amount + " " + p.symbol + " is worth about $" + p.value.toFixed(3) + "."),
    m.fee !== null ? "Solana one-signature fee estimate $" + m.fee.toFixed(6) + " at slot " + m.network!.slot + ". Priority fees and account creation are extra." : "Current transfer cost unavailable.",
    m.rent !== null && m.fee !== null ? "With a new token account, allow about $" + (m.fee + m.rent).toFixed(6) + " including refundable rent." : "",
    m.liquidity?.rows.length ? m.liquidity.source + " · Solana USDC pool reserves at " + new Date(m.liquidity.timestamp).toLocaleTimeString() +
      "\n" + m.liquidity.rows.slice(0, 2).map((p, i) => "Pool " + (i + 1) + " " + p.address.slice(0, 8) + " · $" + Math.round(p.reserve).toLocaleString()).join("\n")
      : "Current pool data unavailable.",
    "Open Coretta Markets from Dashboard for pools and live alerts. This is a market comparison only."].filter(Boolean).join("\n");
}
export function insightTopic(text: string) {
  text = text.replace(/[\w.+-]+@[\w.-]+\.\w+|@[\w.-]+/g, "");
  if (/^(?:please |abeg )?(?:send|pay|transfer|remit|give)\s+(?:\d+(?:\.\d+)?\s*(?:usdc|eurc)\s+to\s+)?[\p{L}'-]+(?:\s+\d+(?:\.\d+)?\s*(?:usdc|eurc))?(?:\s+on\s+[\w ]+)?[.!]*$/iu.test(text.trim())) return null;
  if (/\b(?:coretta earn|aave|apy|supply rate|yield|earn interest|interest rate|earning interest|earn on|earn with|earn from|passive income|earn (?:balance|position|allowance|approval|risks?|receipt|status|fees?|withdrawal|deposit)|(?:withdraw from|supply to|deposit into|in|about) earn)\b/i.test(text)) return "earn";
  if (/\b(?:coretta markets|remittance intelligence|stablecoin (?:peg|price|deviation)|depeg|coingecko|geckoterminal)\b/i.test(text) ||
    (/\b(?:solana|sol|usdt|usdc)\b/i.test(text) && /\b(?:market|price|peg|liquidity|pools?|worth|price alerts?)\b/i.test(text)) ||
    (/\b(?:solana|sol)\b/i.test(text) && /\b(?:fee|fees|cost|compare)\b/i.test(text))) return "market";
  return null;
}
