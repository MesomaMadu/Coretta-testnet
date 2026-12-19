import { PublicKey, SystemProgram, TransactionMessage } from "@solana/web3.js";
import { z } from "zod";

const mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const pairAssets = new Map([
  ["solana_So11111111111111111111111111111111111111112", "SOL"],
  ["solana_Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", "USDT"],
]);
const tokens = { BTC: "bitcoin", ETH: "ethereum", SOL: "solana", EURC: "euro-coin", USDC: "usd-coin", USDT: "tether" } as const;
const price = z.object({ usd: z.number().positive().finite(), last_updated_at: z.number().int().positive(),
  usd_24h_change: z.number().finite().nullable().optional() });
// Circle native USDC and canonical wrapped ETH contracts by GeckoTerminal network.
const networks = {
  eth: ["0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48","0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2"],
  base: ["0x833589fcd6edb6e08f4c7c32d4f71b54bda02913","0x4200000000000000000000000000000000000006"],
  arbitrum: ["0xaf88d065e77c8cc2239327c5edb3a432268e5831","0x82af49447d8a07e3bd95bd0d56f35241523fbab1"],
} as const;
type Network = "solana" | keyof typeof networks;
const poolSchema = z.object({ attributes: z.object({
  address: z.string().min(32).max(44),
  reserve_in_usd: z.string().nullable(), volume_usd: z.object({ h24: z.string().nullable() }),
}), relationships: z.object({ base_token: z.object({ data: z.object({ id: z.string() }) }),
  dex: z.object({ data: z.object({ id: z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/) }) }),
  quote_token: z.object({ data: z.object({ id: z.string() }) }) }) });

export function verifiedPools(input: unknown, chain:Network = "solana") {
  const unique = new Set<string>();
  return z.object({ data: z.array(z.unknown()) }).parse(input).data.flatMap(row => {
    const parsed = poolSchema.safeParse(row);
    if (!parsed.success) return [];
    const { attributes: p, relationships: rel } = parsed.data;
    const [base, quote] = [rel.base_token.data.id, rel.quote_token.data.id];
    const usdc = chain + "_" + (chain === "solana" ? mint : networks[chain][0]);
    const side = base === usdc ? quote : quote === usdc ? base : "";
    const other = chain === "solana" ? pairAssets.get(side) : side === chain + "_" + networks[chain][1] ? "WETH" : undefined;
    if (!other || unique.has(p.address)) return [];
    if (chain === "solana") {
      try { new PublicKey(p.address); } catch { return []; }
    } else if (!/^0x[a-f0-9]{40}$/.test(p.address)) return [];
    const reserve = Number(p.reserve_in_usd);
    if (!Number.isFinite(reserve) || reserve <= 0) return [];
    const volume = p.volume_usd.h24?.trim() ? Number(p.volume_usd.h24) : NaN;
    unique.add(p.address);
    return [{ chain, symbol:other, address: p.address, name: other + " / USDC · " + rel.dex.data.id, reserve,
      volume: Number.isFinite(volume) && volume >= 0 ? volume : null }];
  }).sort((a, b) => b.reserve - a.reserve).slice(0, 4);
}

async function request(url: string, init: RequestInit = {}) {
  const response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(8000) });
  if (response.status === 429) throw new Error("MARKET_LIMIT");
  if (!response.ok) throw new Error("MARKET_DATA_UNAVAILABLE");
  return response.json() as Promise<unknown>;
}
export function coinGecko(path: string) {
  const pro = process.env.COINGECKO_PRO_API_KEY?.trim();
  const demo = process.env.COINGECKO_DEMO_API_KEY?.trim();
  const headers: Record<string, string> = {};
  if (pro) headers["x-cg-pro-api-key"] = pro;
  else if (demo) headers["x-cg-demo-api-key"] = demo;
  return request("https://" + (pro ? "pro-api" : "api") + ".coingecko.com/api/v3/" + path, { headers });
}
export function pricesFrom(value: unknown, now: number) {
  const record = z.record(z.unknown()).parse(value);
  return Object.entries(tokens).flatMap(([symbol, id]) => {
    const parsed = price.safeParse(record[id]);
    if (!parsed.success) return [];
    const { usd, usd_24h_change, last_updated_at } = parsed.data;
    const timestamp = last_updated_at * 1000;
    if (timestamp > now + 30_000 || now - timestamp > 300_000) return [];
    return [{ symbol, usd, timestamp, change: usd_24h_change ?? null,
      deviation: symbol === "USDC" || symbol === "USDT" ? (usd - 1) * 100 : null }];
  });
}

async function liquidity(chain:Network) {
  const path = "networks/" + chain + "/tokens/" + (chain === "solana" ? mint : networks[chain][0]) + "/pools?sort=h24_volume_usd_desc";
  let source = "CoinGecko Onchain";
  const fallbackPools = () => {
    source = "GeckoTerminal";
    return request("https://api.geckoterminal.com/api/v2/" + path);
  };
  const data = process.env.COINGECKO_PRO_API_KEY || process.env.COINGECKO_DEMO_API_KEY
    ? await coinGecko("onchain/" + path).catch(fallbackPools) : await fallbackPools();
  const rows = verifiedPools(data, chain);
  return { chain, source, rows, timestamp: Date.now() };
}

async function rpc(method: string, params: unknown[]) {
  const result = await request(process.env.SOLANA_RPC_URL?.trim() || "https://api.mainnet-beta.solana.com",
    { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  return z.object({ result: z.unknown() }).parse(result).result;
}

async function network() {
  const commitment = "confirmed";
  const [latest, rent, genesis] = await Promise.all([
    rpc("getLatestBlockhash", [{ commitment }]), rpc("getMinimumBalanceForRentExemption", [165, { commitment }]),
    rpc("getGenesisHash", []),
  ]);
  if (genesis !== "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d") throw new Error("SOLANA_CLUSTER");
  const { blockhash } = z.object({ value: z.object({ blockhash: z.string() }) }).parse(latest).value;
  // Synthetic public keys for a read-only, unsigned one-signature fee query.
  const payerKey = new PublicKey(new Uint8Array(32).fill(1));
  const instruction = SystemProgram.transfer({ fromPubkey: payerKey,
    toPubkey: new PublicKey(new Uint8Array(32).fill(2)), lamports: 1 });
  const message = new TransactionMessage({ payerKey, recentBlockhash: blockhash, instructions: [instruction] })
    .compileToLegacyMessage().serialize().toString("base64");
  const fee = z.object({ context: z.object({ slot: z.number().int().positive() }), value: z.number().int().positive() })
    .parse(await rpc("getFeeForMessage", [message, { commitment }]));
  return { slot: fee.context.slot, feeSol: fee.value / 1e9,
    accountRentSol: z.number().int().positive().parse(rent) / 1e9, timestamp: Date.now() };
}

async function load() {
  const [prices, liquidityData, fees] = await Promise.all([
    coinGecko("simple/price?ids=bitcoin,ethereum,solana,euro-coin,usd-coin,tether&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true")
      .then(value => pricesFrom(value, Date.now())).catch(() => []),
    Promise.all((["solana","eth","base","arbitrum"] as const).map(chain => liquidity(chain).catch(() => null))), network().catch(() => null),
  ]);
  return { prices, liquidity: liquidityData[0], pools:liquidityData.filter(p=>p !== null), network: fees, checkedAt: Date.now() };
}
let cached: { until: number; data: ReturnType<typeof load> } | undefined;
export function marketSnapshot() {
  if (!cached || Date.now() >= cached.until) cached = { until: Date.now() + 60_000, data: load() };
  return cached.data;
}
