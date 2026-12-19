"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { assessMarket, type Market } from "@/lib/remittance-intelligence";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 6 });
const time = (n: number) => new Date(n).toLocaleTimeString();
const card = "rounded-3xl border border-[#e6e0ef] bg-white p-5 sm:p-7";

const networks = {solana:"Solana",eth:"Ethereum",base:"Base",arbitrum:"Arbitrum"};
const logos:Record<string,string> = {
  BTC:"1/large/bitcoin.png", ETH:"279/large/ethereum.png", SOL:"4128/large/solana.png",
  USDC:"6319/large/USDC.png", USDT:"325/large/Tether.png", WETH:"2518/large/weth.png", EURC:"26045/large/EURC.png",
};
function Logo({symbol}:{symbol:string}) {
  const [error,setError]=useState(false);
  return error || !logos[symbol] ? <span aria-hidden className="grid size-7 place-items-center rounded-full bg-violet-100 text-xs text-violet-900">{symbol[0]}</span> :
    <img className="size-7 rounded-full bg-white object-contain ring-2 ring-white" width={28} height={28} alt="" referrerPolicy="no-referrer"
      src={"https://coin-images.coingecko.com/coins/images/"+logos[symbol]} onError={()=>setError(true)}/>;
}
export default function Intelligence() {
  const [chain,setChain]=useState<keyof typeof networks>("solana");
  const [data, setData] = useState<Market | null>(null);
  const [now, setNow] = useState(0);
  const [amount, setAmount] = useState("100");
  const [threshold, setThreshold] = useState("0.5");
  const [feeLimit, setFeeLimit] = useState("0.001");
  const [watch, setWatch] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const update = async () => {
      try {
        const snapshot = await apiFetch<Market>("/v1/market/solana", { auth: false, signal: controller.signal });
        if (!controller.signal.aborted) { setNow(Date.now()); setData(snapshot); setError(false); }
      } catch { if (!controller.signal.aborted) { setData(null); setError(true); } }
    };
    void update();
    const interval = window.setInterval(update, 65000);
    const clock = window.setInterval(() => setNow(Date.now()), 5000);
    document.addEventListener("visibilitychange", update);
    return () => { controller.abort(); clearInterval(interval); clearInterval(clock); document.removeEventListener("visibilitychange", update); };
  }, [refresh]);
  const valid = Number(amount) > 0 && Number(amount) <= 1e9;
  const limits = Number(threshold) > 0 && Number(threshold) <= 100 && Number(feeLimit) > 0 && Number(feeLimit) < 1e6;
  const m = data && assessMarket(data, valid ? Number(amount) : 0, Number(threshold), now);
  const pools=m?.pools.find(p=>p.chain===chain);
  const alerts = !m || !limits ? [] : [...m.deviations.map(p => p.symbol + " moved " + p.deviation!.toFixed(3) + "% from $1 · " + time(p.timestamp)),
    ...(m.network && m.fee !== null && m.fee <= Number(feeLimit) ? ["Estimated fee is within your limit at " + money(m.fee) + " · " + time(m.network.timestamp)] : [])];
  return <main className="min-h-dvh bg-[#f6f4fb] px-4 py-7 text-[#2c2340] [color-scheme:light]">
    <div className="mx-auto max-w-5xl space-y-5">
      <header className="flex items-center justify-between gap-2 text-sm">
        <a href="/app" className="font-semibold">← Coretta</a>
        <button className="rounded-full border border-purple-200 px-4 py-2" onClick={() => setRefresh(r => r + 1)}>Refresh</button>
      </header>
      <section className="rounded-[2rem] bg-[#2d2446] p-6 text-white sm:p-9">
        <div className="flex flex-wrap justify-between gap-2 text-sm text-purple-200">
          <p>Damian · Mainnet market data · Read only</p>
          <a className="underline" href="https://www.coingecko.com/en/api">Data provided by CoinGecko</a>
        </div>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Coretta Markets</h1>
        <p className="mt-2 text-sm text-purple-100">Compare purchasing power and estimated costs before you send.</p>
        <div className="mt-7 grid gap-4 sm:grid-cols-3">
          {m?.prices.map(p => <div key={p.symbol} className="rounded-2xl border border-white/15 bg-white/5 p-4">
            <div className="mb-3 flex items-center gap-3 font-semibold"><Logo symbol={p.symbol}/>{p.symbol}</div><p className="text-2xl font-semibold">{money(p.usd)}</p>
            <p className="text-sm text-purple-100">{p.deviation === null ? (p.change === null ? "24h unavailable" : p.change.toFixed(2) + "% in 24h") : p.deviation.toFixed(3) + "% from $1"}</p>
            <p className="mt-2 text-xs text-purple-200">{time(p.timestamp)}</p>
          </div>)}
        </div>
        <p role="status" className="mt-3 text-sm">{error ? "Market feeds unavailable. Alerts paused." : !data ? "Checking sources…" : "Checked " + time(data.checkedAt) + (m?.prices.length === 6 ? "" : " · Missing or stale prices hidden")}</p>
      </section>
      <div className="grid gap-5 md:grid-cols-2">
        <section className={card}>
          <h2 className="mb-4 text-xl font-semibold">Recipient value</h2>
          <label className="text-sm">Tokens sent
            <input className="my-2 w-full rounded-xl border p-3" type="number" min="0" value={amount} onChange={e => setAmount(e.target.value)} />
          </label>
          {valid && m?.values.length ? m.values.map(v => <p className="my-2 flex justify-between" key={v.symbol}><span>{amount} {v.symbol}</span><span>{money(v.value)}</span></p>) : <p>Enter a positive amount and check prices.</p>}
          <p className="mt-4 text-sm text-slate-600">A price move changes the dollar value. The token amount stays the same when fees are paid separately. Actual cash-out rates can differ.</p>
        </section>
        <section className={card}>
          <h2 className="mb-4 text-xl font-semibold">Solana network cost</h2>
          {m?.network && m.fee !== null && m.rent !== null ? <>
            <p>Existing token account · {money(m.fee)}</p>
            <p className="mt-3">New token account · {money(m.fee + m.rent)}</p>
            <p className="mt-3 text-sm text-slate-600">Includes {money(m.rent)} in refundable rent for a standard 165-byte account. Estimated using one signature, excluding priority fees, exchange fees and slippage.</p>
            <p className="mt-4 text-xs">Solana RPC · Slot {m.network.slot} · {time(m.network.timestamp)}</p>
          </> : <p>Waiting for a verified SOL price and network fee.</p>}
        </section>
      </div>
      <section className={card}>
        <h2 className="text-xl font-semibold">Watch conditions</h2>
        <p className="my-2 text-sm">In-page alerts refresh about once a minute while this tab is open. Each rule runs independently. No automatic transfers.</p>
        <div className="mt-4 flex flex-wrap items-end gap-4 text-sm">
          <label>Stablecoin deviation ≥ %<input className="mt-1 block w-36 rounded-xl border p-2" type="number" min="0" step="any" value={threshold} onChange={e => setThreshold(e.target.value)} /></label>
          <label>Solana fee ≤ USD<input className="mt-1 block w-36 rounded-xl border p-2" type="number" min="0" step="any" value={feeLimit} onChange={e => setFeeLimit(e.target.value)} /></label>
          <button disabled={!limits && !watch} onClick={() => setWatch(!watch)} className="rounded-full bg-[#5b37b3] px-5 py-3 text-white disabled:opacity-50">{watch ? "Stop watching" : "Start watching"}</button>
        </div>
        <div role="status" className="mt-3 font-medium text-[#5733a0]">{watch && (!limits || !m ? "Paused. Check thresholds and data." :
          <>{alerts.map(line => <p key={line}>{line}</p>)}{!alerts.length && <p>No verified match yet.</p>}{(m.fee === null || m.values.length < 2) && <p>Missing feeds paused.</p>}</>)}</div>
      </section>
      <section className={card}>
        <h2 className="text-xl font-semibold">USDC liquidity pools</h2>
        <div className="my-4 flex flex-wrap gap-2" role="group" aria-label="Pool network">
          {(Object.keys(networks) as Array<keyof typeof networks>).map(n=>
            <button key={n} type="button" aria-pressed={chain===n} onClick={()=>setChain(n)}
              className="rounded-full bg-violet-50 px-4 py-2 text-sm font-medium text-violet-900 transition-colors duration-300 aria-pressed:bg-[#5b37b3] aria-pressed:text-white">
              {networks[n]}
            </button>)}
        </div>
        <p className="my-2 text-sm text-slate-600">{chain==="solana"?"SOL and USDT":"Wrapped ETH"} paired with USDC on {networks[chain]}. Both token addresses are checked. Reserves don’t guarantee an execution price.</p>
        {pools?.rows.length ? <>
          {pools.rows.map(p=><a key={chain+p.address} className="flex flex-wrap items-center justify-between gap-3 border-b border-violet-100 py-4" href={"https://www.geckoterminal.com/"+chain+"/pools/"+p.address} target="_blank" rel="noopener noreferrer">
            <span className="flex items-center gap-4"><span className="flex -space-x-2"><Logo symbol={p.symbol}/><Logo symbol="USDC"/></span>
              <span><strong>{p.symbol} / USDC ↗</strong><span className="block text-sm text-violet-700">{p.name.split(" · ")[1]?.replace(/[-_]/g," ")}</span></span>
            </span>
            <span className="text-sm tabular-nums sm:text-right">{money(Math.round(p.reserve))} liquidity
              <span className="block text-xs text-slate-600">{p.volume===null?"Volume unavailable":money(Math.round(p.volume))+" 24h volume"}</span></span>
          </a>)}
          <p className="mt-3 text-xs">{pools.source} · Retrieved {time(pools.timestamp)}</p>
        </> : <p role="status">{data ? "No verified pools available on "+networks[chain]+" right now." : "Checking pools…"}</p>}
      </section>
      <footer className="text-center text-sm"><a className="underline" href="https://www.coingecko.com/en/api">Data provided by CoinGecko</a> · <a className="underline" href="https://www.geckoterminal.com/solana">GeckoTerminal</a> · Solana RPC</footer>
    </div>
  </main>;
}
