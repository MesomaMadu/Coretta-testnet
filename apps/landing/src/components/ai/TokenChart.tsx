"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";
import type { ChartQuery } from "@/lib/agent/token-chart";
import { RefreshCw } from "lucide-react";

type Coin = { image?:string; name:string; symbol:string; id:string };
type History = { coin:Coin; days:number; prices:[number,number][] };
type Response = History | { choices:Coin[]; more:boolean; suggested?:boolean };
const ranges = [1,7,30,90] as const;
const usd = (n:number) => "$" + n.toLocaleString("en-US",{maximumSignificantDigits:7});
const stamp = (t:number) => new Date(t).toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"});

function Plot({data}:{data:History}) {
  const [cursor, setCursor] = useState<number | null>(null);
  const points = data.prices;
  const [start,open] = points[0];
  const [end,last] = points[points.length - 1];
  const prices = points.map(p => p[1]);
  const low = Math.min(...prices), high = Math.max(...prices);
  const x = (t:number) => 6 + 488 * (t - start) / (end - start);
  const y = (n:number) => high === low ? 80 : 150 - 140 * (n - low) / (high - low);
  const path = points.map(([t,n],i) => (i ? "L" : "M") + x(t).toFixed(2) + " " + y(n).toFixed(2)).join(" ");
  const change = (last / open - 1) * 100;
  const [time,price] = points[cursor ?? points.length - 1] ?? points[points.length - 1];
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
      <strong className="text-2xl tracking-tight">{usd(last)}</strong>
      <span className={change >= 0 ? "text-emerald-700" : "text-rose-700"}>{change > 0 ? "+" : ""}{change.toFixed(2)}% over {data.days === 1 ? "24h" : data.days + "d"}</span>
    </div>
    <p className="text-xs text-slate-600">Last price · {stamp(end)}</p>
    <div className="relative my-3 rounded-xl bg-violet-50 px-2 py-3">
      <svg viewBox="0 0 500 160" className="w-full" role="img" aria-label={"USD price from " + usd(open) + " to " + usd(last)}>
        {[10,80,150].map(h => <path key={h} d={"M6 " + h + "h488"} stroke="#ded8ee" strokeDasharray="4 4"/>)}
        <path d={path + " L494 154 H6 Z"} fill="#8159da" opacity=".1"/>
        <path d={path} fill="none" stroke="#7045ce" strokeWidth="2.5" strokeLinejoin="round"/>
        <path d={"M" + x(time) + " 5v150"} stroke="#8771b5" strokeDasharray="3 4"/>
        <circle cx={x(time)} cy={y(price)} r="5" fill="#7045ce"/>
      </svg>
      <input type="range" min={0} max={points.length - 1} value={cursor ?? points.length - 1}
        aria-label="Explore historical prices" aria-valuetext={stamp(time) + " " + usd(price)}
        className="w-full accent-violet-600" onChange={e=>setCursor(Number(e.target.value))}/>
      <p className="text-center text-xs tabular-nums">{stamp(time)} · {usd(price)}</p>
    </div>
    <div className="flex flex-wrap justify-between gap-1 text-xs"><span>Low {usd(low)}</span><span>High {usd(high)}</span></div>
  </>;
}

export default function TokenChart({query:{token:initialToken,days:initial,id:initialId}}:{query:ChartQuery & {id?:string}}) {
  const root = useRef<HTMLElement>(null);
  const [token,setToken] = useState(initialToken);
  const [days,setDays] = useState(initial);
  const [id,setId] = useState<string | undefined>(initialId);
  const [response,setResponse] = useState<Response>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(false);
  const [refresh,setRefresh] = useState(0);
  const [visible,setVisible] = useState(false);
  useEffect(() => {
    let inView = false;
    const update = () => setVisible(inView && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; update(); });
    observer.observe(root.current!);
    document.addEventListener("visibilitychange",update);
    return () => { observer.disconnect(); document.removeEventListener("visibilitychange",update); };
  },[]);
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      setBusy(true);
      try {
        const data = await apiFetch<Response>("/v1/market/chart", {
          method:"POST", auth:false, body:JSON.stringify({token,days,id}),
          signal:AbortSignal.any([controller.signal,AbortSignal.timeout(18000)]),
        });
        if (controller.signal.aborted) return;
        setResponse(data);
        setError(false);
        if ("prices" in data) timer = setTimeout(load,60000);
      } catch {
        if (!controller.signal.aborted) {
          setError(true);
          timer = setTimeout(load,60000);
        }
      } finally { if (!controller.signal.aborted) setBusy(false); }
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  },[token,days,id,visible,refresh]);
  const data = response && "prices" in response ? response : undefined;
  return <section ref={root} aria-label="CoinGecko price chart" className="my-2 w-full max-w-lg rounded-3xl border border-violet-100 bg-white p-4 text-sm text-slate-800 shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong className="flex items-center gap-2">{data?.coin.image && <img src={data.coin.image} width={26} height={26} alt="" referrerPolicy="no-referrer" className="rounded-full"/>}{data ? data.coin.name + " · " + data.coin.symbol.toUpperCase() : token.toUpperCase()}</strong>
      <button type="button" disabled={busy} onClick={()=>setRefresh(n=>n+1)} aria-label="Refresh chart" className="rounded-full bg-violet-50 p-2 text-violet-800">
        <RefreshCw size={16} className={busy ? "motion-safe:animate-spin" : ""}/>
      </button>
    </div>
    {error && <p role="alert" className="py-2 text-amber-900">CoinGecko couldn't refresh this chart. {data ? "Showing the last available prices." : "Try again in a minute."}</p>}
    {!response && !error && <p role="status">Checking CoinGecko prices…</p>}
    {response && "choices" in response && <>
      <p>{response.suggested ? "Did you mean one of these? Choose a token to view its chart." : response.choices.length ? "Which token did you mean?" : "No exact match. Try the full token name or CoinGecko ID."}</p>
      {response.choices.map(c => <button key={c.id} type="button" className="mt-2 block w-full rounded-xl bg-violet-50 p-3 text-left hover:bg-violet-100"
        onClick={()=>{setResponse(undefined);if (response.suggested) setToken(c.id);setId(c.id);}}>{c.name} · {c.symbol.toUpperCase()} · {c.id}</button>)}
      {response.more && <p>For more matches, ask using the CoinGecko ID.</p>}
    </>}
    {data && <>
      <div className="mt-2 flex gap-1">{ranges.map(n=><button type="button" key={n} aria-pressed={days === n}
        onClick={()=>{if (n !== days) { setResponse(undefined);setDays(n); }}}
        className="flex-1 rounded-full py-2 text-xs text-violet-900 aria-pressed:bg-violet-600 aria-pressed:text-white">{n===1?"24H":n+"D"}</button>)}</div>
      <Plot data={data}/>
    </>}
    <div className="mt-3 flex flex-wrap justify-between gap-1 text-xs text-slate-600">
      <a href={"https://www.coingecko.com/en" + (data ? "/coins/" + data.coin.id : "")} target="_blank" rel="noopener noreferrer" className="underline">Data provided by CoinGecko</a>
      {data && <span>Checks every minute</span>}
    </div>
  </section>;
}
