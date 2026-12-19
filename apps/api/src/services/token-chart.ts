import { z } from "zod";
import { coinGecko } from "./remittance-market.js";

const icons:Record<string,string> = {
  arbitrum:"16547/large/arb.jpg", "polygon-ecosystem-token":"32440/large/pol.png", "euro-coin":"26045/large/EURC.png",
  bitcoin:"1/large/bitcoin.png", ethereum:"279/large/ethereum.png", solana:"4128/large/solana.png",
  "usd-coin":"6319/large/USDC.png", tether:"325/large/Tether.png", ripple:"44/large/xrp-symbol-white-128.png",
  binancecoin:"825/large/bnb-icon2_2x.png", dogecoin:"5/large/dogecoin.png", cardano:"975/large/cardano.png",
  chainlink:"877/large/Chainlink_Logo_500.png", "avalanche-2":"12559/large/Avalanche_Circle_RedWhite_Trans.png",
};
const verified = [
  ["BTC", "bitcoin", "Bitcoin"], ["ETH", "ethereum", "Ethereum"],
  ["SOL", "solana", "Solana"], ["USDC", "usd-coin", "USD Coin"],
  ["USDT", "tether", "Tether"], ["EURC", "euro-coin", "EURC"],
  ["XRP", "ripple", "XRP"], ["DOGE", "dogecoin", "Dogecoin"],
  ["BNB", "binancecoin", "BNB"], ["AVAX", "avalanche-2", "Avalanche"],
  ["ARB", "arbitrum", "Arbitrum"], ["LINK", "chainlink", "Chainlink"],
  ["ADA", "cardano", "Cardano"], ["POL", "polygon-ecosystem-token", "Polygon"],
].map(([symbol,id,name]) => ({symbol,id,name,image:icons[id] ? "https://coin-images.coingecko.com/coins/images/"+icons[id] : undefined}));
const idSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/);
const tokenSchema = z.object({ id: idSchema, symbol: z.string().min(1).max(32), name: z.string().min(1).max(100) });
export const chartRequest = z.object({
  token: z.string().trim().min(1).max(100).regex(/^[\p{L}\d][\p{L}\d ._'-]*$/u).transform(s => s.toLowerCase()),
  days: z.union([z.literal(1),z.literal(7),z.literal(30),z.literal(90)]),
  id: idSchema.optional(),
}).strict().refine(q => q.token.length <= 48 || !!q.id);
type Query = z.infer<typeof chartRequest>;
export const priceRequest = z.object({
  token: z.string().trim().min(1).max(100).regex(/^[\p{L}\d][\p{L}\d ._'-]*$/u).transform(s=>s.toLowerCase()),
  id:idSchema.optional(),
}).strict();
type Coin = z.infer<typeof tokenSchema> & { image?:string };

export function chartMatches(token: string, raw: unknown): Coin[] {
  const result = new Map<string,Coin>();
  for (const value of z.object({ coins: z.array(z.unknown()) }).parse(raw).coins) {
    const parsed = tokenSchema.safeParse(value);
    if (!parsed.success) continue;
    const coin = parsed.data;
    if ([coin.id, coin.name, coin.symbol].some(s => s.toLowerCase() === token.toLowerCase())) {
      const image = (value as {large?:unknown}).large;
      result.set(coin.id, typeof image === "string" && /^https:\/\/coin-images\.coingecko\.com\/coins\/images\//.test(image) ? {...coin,image} : coin);
    }
  }
  return [...result.values()];
}

export function chartPoints(value: unknown, days: number, now: number) {
  const { prices } = z.object({ prices: z.array(z.tuple([z.number().int().positive(), z.number().finite().positive()])).min(2).max(5000) }).parse(value);
  const first = prices[0][0], last = prices[prices.length - 1][0];
  if (first < now - days * 86400000 - 3600000 || last > now + 30000 || now - last > 3600000 ||
      prices.some(([time],i) => i > 0 && time <= prices[i-1][0])) throw new Error("CHART_DATA_INVALID");
  return prices;
}

// Share identical requests between viewers. Bound public traffic and memory
// separately so varied symbols cannot exhaust the provider quota indefinitely.
const cache = new Map<string,{ expires:number; value:Promise<unknown> }>();
let budgetReset = 0, calls = 0;
function read<T>(path: string, ttl: number, parse: (value:unknown) => T): Promise<T> {
  const now = Date.now();
  const entry = cache.get(path);
  if (entry && now < entry.expires) return entry.value as Promise<T>;
  if (now >= budgetReset) { calls = 0; budgetReset = now + 60000; }
  if (++calls > 20) throw new Error("CHART_LIMIT");
  const value = coinGecko(path).then(parse).catch(error => {
    cache.delete(path);
    if (error instanceof Error && error.message === "MARKET_LIMIT") {
      calls = 20;
      budgetReset = Date.now() + 30000;
      throw new Error("CHART_LIMIT");
    }
    throw error;
  });
  if (cache.size >= 128) cache.delete(cache.keys().next().value!);
  cache.set(path,{ value, expires:now + ttl });
  return value;
}

async function resolveToken({token,id}:z.infer<typeof priceRequest>) {
  const known = verified.find(c => [c.symbol,c.name,c.id].some(s => s.toLowerCase() === token));
  const coins = known ? [known] : await read("search?query=" + encodeURIComponent(token), 600000, v => chartMatches(token,v));
  const coin = id ? coins.find(c => c.id === id) : coins.length === 1 ? coins[0] : undefined;
  return coin ?? { choices: coins.slice(0,20), more: coins.length > 20 };
}

export function spotPrice(value:unknown, id:string, now:number) {
  const row = z.object({
    usd:z.number().positive().finite(),
    last_updated_at:z.number().int().positive(),
    usd_24h_change:z.number().finite().nullish(),
  }).parse(z.record(z.unknown()).parse(value)[id]);
  const timestamp = row.last_updated_at * 1000;
  if (timestamp > now + 30000 || now - timestamp > 300000) throw new Error("PRICE_STALE");
  return {usd:row.usd,timestamp,change:row.usd_24h_change ?? null};
}

export async function tokenPrice(query:z.infer<typeof priceRequest>) {
  const coin = await resolveToken(query);
  if ("choices" in coin) return coin;
  const ids = verified.some(c => c.id === coin.id) ? verified.map(c => c.id).join(",") : coin.id;
  const path = "simple/price?ids=" + ids + "&vs_currencies=usd&include_last_updated_at=true&include_24hr_change=true";
  const raw = await read(path, 55000, value => z.record(z.unknown()).parse(value));
  return {coin,...spotPrice(raw,coin.id,Date.now())};
}

export async function tokenChart({token,days,id}:Query) {
  const coin = await resolveToken({token,id});
  if ("choices" in coin) return coin;
  const prices = await read("coins/" + coin.id + "/market_chart?vs_currency=usd&days=" + days, 55000,
    v => chartPoints(v, days, Date.now()));
  return { coin, prices, days };
}
