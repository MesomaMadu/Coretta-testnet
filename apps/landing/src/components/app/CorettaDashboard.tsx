"use client";

import { useDisplayPreference } from "@/hooks/useDisplayPreference";
import { ProfilePhoto, useProfilePhoto } from "./ProfilePhoto";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import CRLogo from "@/components/shared/CRLogo";
import "./dashboard.css";
import {
  ArrowDownLeft, Bell, Check, Copy, ReceiptText, UserRound,
  ArrowUpRight,
  ChartNoAxesCombined,
  CheckCircle2,
  Clock3,
  RefreshCw,
  Search,
  XCircle,
} from "lucide-react";
import { CHAIN_ICONS } from "./chain-icons";
import { apiFetch, getApiToken } from "@/lib/api";
import { useActivityFeed, type ActivityItem } from "@/hooks/useActivityFeed";
import { useProfile } from "@/hooks/useProfile";
import { useWalletSession } from "@/hooks/useWalletSession";
import { useWalletBalances } from "./SmartWalletBalanceBubble";
import { CCTP_EVM_TESTNET_DESTINATIONS } from "@coretta/shared";
import { balanceChainName, newestVerifiedBalance, summarizeVerifiedUsdc, verifiedAmount } from "@/lib/agent/balance-summary";

type ChainBalance = {
  id: string;
  label: string;
  chainId: number;
  explorerUrl: string;
  balance: string | null;
  status: "ready" | "unavailable";
};

type ChainBalanceResult = {
  walletAddress: string;
  totalBalance: string;
  availableChainCount: number;
  unavailableChainCount: number;
  chains: ChainBalance[];
  updatedAt: string;
};

const CHAIN_COLORS: Record<string, string> = {
  Arc_Testnet: "#7C4DFF",
  Arbitrum_Sepolia: "#28A0F0",
  Avalanche_Fuji: "#E84142",
  Base_Sepolia: "#0052FF",
  Codex_Testnet: "#111111",
  Edge_Testnet: "#F27649",
  Ethereum_Sepolia: "#627EEA",
  HyperEVM_Testnet: "#2ED3B7",
  Injective_Testnet: "#00A3FF",
  Ink_Testnet: "#FA4EE5",
  Linea_Sepolia: "#61DFFF",
  Monad_Testnet: "#836EF9",
  Morph_Testnet: "#77EACB",
  Optimism_Sepolia: "#FF0420",
  Pharos_Testnet: "#FFB547",
  Plume_Testnet: "#E9A6FF",
  Polygon_Amoy_Testnet: "#8247E5",
  Sei_Testnet: "#9A1C1F",
  Sonic_Testnet: "#1C90FF",
  Unichain_Sepolia: "#FF2D78",
  World_Chain_Sepolia: "#171717",
  XDC_Apothem: "#1C8A9E",
};


function displayBalance(value: string | null | undefined) {
  if (value == null) return "Unavailable";
  const number = Number.parseFloat(value);
  if (!Number.isFinite(number)) return value;
  return number.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  });
}

function activityAmount(item: ActivityItem) {
  const number = Number.parseFloat(item.amount ?? "0");
  return Number.isFinite(number) ? number : 0;
}

interface DashboardProps {
  onOpen: (view: "settings" | "account" | "activity" | "approvals" | "chat") => void;
  onConnect: () => void;
  unreadCount: number;
}

export default function CorettaDashboard({onOpen,onConnect,unreadCount}:DashboardProps) {
  const [query, setQuery] = useState("");
  const [chainSnapshot, setChainBalances] = useState<ChainBalanceResult | null>(null);
  const chainRequest = useRef(0);
  const [chainLoading, setChainLoading] = useState(false);
  const { profile } = useProfile();
  const { smartWalletAddress, smartWalletActive, identityConnected } = useWalletSession();
  const [showAddress] = useDisplayPreference("smartAddr");
  const photo = useProfilePhoto(identityConnected);
  const chainBalances = chainSnapshot?.walletAddress.toLowerCase() === smartWalletAddress?.toLowerCase()
    ? chainSnapshot : null;
  const { usdc, eurc, updatedAt: arcUpdatedAt, refresh: refreshArcBalances } = useWalletBalances();
  const { items, loading: activityLoading, refresh: refreshActivity, loadError, canShowHistory } = useActivityFeed();

  const refreshChains = useCallback(async () => {
    const sequence = ++chainRequest.current;
    const token = getApiToken();
    if (!smartWalletAddress || !token) {
      setChainLoading(false);
      setChainBalances(null);
      return;
    }
    setChainLoading(true);
    try {
      const snapshot = await apiFetch<ChainBalanceResult>("/v1/balances/chains");
      if (sequence !== chainRequest.current || token !== getApiToken()) return;
      setChainBalances(snapshot.walletAddress.toLowerCase() === smartWalletAddress.toLowerCase() ? snapshot : null);
    } catch {
      if (sequence === chainRequest.current) setChainBalances(null);
    } finally {
      if (sequence === chainRequest.current) setChainLoading(false);
    }
  }, [smartWalletAddress]);

  useEffect(() => {
    void refreshChains();
    if (!smartWalletAddress) return;
    const timer = window.setInterval(() => void refreshChains(), 60_000);
    return () => { window.clearInterval(timer); chainRequest.current++; };
  }, [refreshChains, smartWalletAddress]);

  const chains = useMemo(() => {
    const defaults: ChainBalance[] = [
      {
        id: "Arc_Testnet",
        label: "Arc Testnet",
        chainId: 5042002,
        explorerUrl: "https://testnet.arcscan.app",
        balance: usdc,
        status: usdc === null ? "unavailable" as const : "ready" as const,
      },
      ...CCTP_EVM_TESTNET_DESTINATIONS.filter((chain) => chain.id !== "Arc_Testnet").map((chain) => ({
        id: chain.id,
        label: chain.label,
        chainId: 0,
        explorerUrl: "",
        balance: null,
        status: "unavailable" as const,
      })),
    ];
    const rows = new Map([...defaults, ...(chainBalances?.chains ?? [])].map((chain) => [chain.id, chain]));
    const arc = rows.get("Arc_Testnet")!;
    const arcBalance = newestVerifiedBalance(
      verifiedAmount(usdc, usdc !== null), arcUpdatedAt,
      verifiedAmount(arc.balance, arc.status === "ready"), chainBalances?.updatedAt,
    );
    rows.set("Arc_Testnet", { ...arc, balance: arcBalance });
    return [...rows.values()].map((chain) => {
      const balance = verifiedAmount(chain.balance, chain.id === "Arc_Testnet" || chain.status === "ready");
      return { ...chain, balance, status: balance === null ? "unavailable" as const : "ready" as const };
    });
  }, [chainBalances, usdc, arcUpdatedAt]);

  const { readyCount, complete: fullBalance, total: knownUsdc } = summarizeVerifiedUsdc(chains);
  const ring = useMemo(() => {
    const step = 100 / Math.max(chains.length, 1);
    return `conic-gradient(${chains
      .map((chain, index) => {
        const start = (index * step).toFixed(3);
        const end = ((index + 1) * step - 0.35).toFixed(3);
        return `${CHAIN_COLORS[chain.id] ?? "#B6ADC9"} ${start}% ${end}%, transparent ${end}% ${(index + 1) * step}%`;
      })
      .join(", ")})`;
  }, [chains]);

  const [period, setPeriod] = useState(7);
  const [sort, setSort] = useState("recent");
  const [copied, setCopied] = useState(false);
  const normalized = query.trim().toLowerCase();
  const activity = items.filter(item => [item.label, item.asset, item.amount, item.recipient, item.network, item.status]
    .some(value => value?.toLowerCase().includes(normalized)));
  if (sort === "oldest") activity.sort((a,b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
  if (sort === "amount") activity.sort((a,b) => activityAmount(b) - activityAmount(a));
  const recent = activity.slice(0, 5);
  const days = Array.from({ length: period }, (_, index) => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - period + index + 1);
    return date;
  });
  const periodItems = items.filter(item => (item.timestamp ?? 0) >= days[0].getTime());
  const completed = periodItems.filter(item => item.status === "complete").length;
  const terminal = periodItems.filter(item => item.status !== "pending").length;
  const settled = terminal ? Math.round(completed / terminal * 100) + "%" : "—";
  const volumes = days.map((day,i) => periodItems.reduce((sum,item) =>
    item.asset === "USDC" && item.status === "complete" && item.timestamp &&
      item.timestamp >= day.getTime() && (!days[i+1] || item.timestamp < days[i+1].getTime())
      ? sum + activityAmount(item) : sum, 0));
  const volume = volumes.reduce((sum,value) => sum + value, 0);
  const name = profile.preferredName?.trim();
  const hasFeed = canShowHistory && !loadError && (!activityLoading || items.length > 0);
  const refreshAll = () => {
    void Promise.all([refreshArcBalances(), refreshChains()]);
    refreshActivity();
  };
  const [copyError, setCopyError] = useState(false);
  async function copyWallet() {
    if (!smartWalletAddress) return;
    try {
      await navigator.clipboard.writeText(smartWalletAddress);
      setCopyError(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { setCopyError(true); }
  }
  return <div className="dashboard-view h-full overflow-y-auto">
    <div className="dash-frame">
      <header className="dash-tools">
        <label>
          <Search size={17} aria-hidden />
          <input type="search" aria-label="Search activity" placeholder="Search activity" value={query}
            onChange={event => setQuery(event.target.value)} />
        </label>
        <div className="dash-profile">
          <button type="button" aria-label="Refresh wallet balances" title="Refresh balances" onClick={refreshAll}>
            <RefreshCw size={17} className={chainLoading || activityLoading ? "animate-spin" : ""}/>
          </button>
          <button type="button" aria-label="Open approvals" title="Approvals" onClick={() => onOpen("approvals")}>
            <Bell size={18} />{unreadCount > 0 && <i />}
          </button>
          <button className="dash-avatar" type="button" onClick={() => identityConnected ? onOpen("account") : onConnect()}
            title={identityConnected ? "Profile" : "Log in or connect"} aria-label={identityConnected ? "Profile" : "Log in or connect"}>
            {photo ? <ProfilePhoto pixels={photo}/> : name ? name.slice(0,2).toUpperCase() : <UserRound size={19} />}
          </button>
        </div>
      </header>
      <div className="dash-sheet">
        <div className="dash-primary">
          <div className="dash-top">
            <section>
              <h1>Dashboard</h1>
              <article className="smart-pass">
                <svg className="pass-art" aria-hidden viewBox="0 0 320 200" preserveAspectRatio="none">
                  <circle cx="304" cy="16" r="137" fill="#dcceff" opacity=".21"/>
                  <circle cx="278" cy="218" r="137" fill="#bf92ff" opacity=".48"/>
                  <path d="M70 222 Q170 -17 346 20 L362 237Z" fill="#5732ae" opacity=".28"/>
                  {Array.from({length:28}, (_,i) => <path key={i} fill="none" stroke="white" opacity=".26" strokeWidth=".62"
                    d={`M${105+i*4} 208 C ${255+i*2} ${143-i*5}, ${180+i*6} ${35+i*3}, 338 ${8+i*4}`} />)}
                </svg>
                <div className="pass-brand"><CRLogo size="sm" animate={false}/>Coretta
                  <span>{smartWalletActive ? "Active" : smartWalletAddress ? "Preparing" : "Not connected"}</span>
                </div>
                <div className="pass-title">{name ? name + "’s smart wallet" : "Coretta smart wallet"}</div>
                {smartWalletAddress && !showAddress ? <span className="pass-copy">Address hidden</span> :
                 smartWalletAddress ? <button className="pass-copy" onClick={copyWallet} title={smartWalletAddress} aria-label="Copy smart wallet address">
                  <span>{copied ? "Address copied" : smartWalletAddress.slice(0,8) + " ···· " + smartWalletAddress.slice(-6)}</span>
                  {copied ? <Check size={15}/> : <Copy size={15}/>}</button> :
                  <button className="pass-copy" onClick={identityConnected ? () => onOpen("settings") : onConnect}>
                    {identityConnected ? "Wallet not ready" : "Log in or connect"} <ArrowUpRight size={16}/>
                  </button>}
              </article>
              {copyError && showAddress && smartWalletAddress && <p role="status" className="text-xs">
                Copy failed. Select the address manually. <code className="select-all break-all">{smartWalletAddress}</code>
              </p>}
            </section>
            <section className="dash-assets">
              <h2>Assets</h2>
              <div>
                {[
                  {token:"USDC", value:knownUsdc, label:fullBalance ? "All supported chains" : "Known USDC subtotal"},
                  {token:"EURC", value:eurc, label:"EURC on Arc"},
                ].map(asset => <article key={asset.token}>
                  <Image src={"/tokens/" + asset.token.toLowerCase() + ".svg"} alt={asset.token} width={34} height={34}/>
                  <div><span>{asset.label}</span><strong>{displayBalance(asset.value)}{asset.value != null && " " + asset.token}</strong></div>
                </article>)}
              </div>
            </section>
          </div>
          <section className="dash-payments">
            <div className="dash-heading"><h2>Recent payments</h2>
              <select aria-label="Sort recent payments" value={sort} onChange={event => setSort(event.target.value)}>
                <option value="recent">Newest first</option><option value="oldest">Oldest first</option><option value="amount">By amount</option>
              </select>
              <button onClick={() => onOpen("activity")}>View all <ArrowUpRight size={14}/></button>
            </div>
            {recent.map(item => <DashboardActivityRow key={item.id} item={item}/>)}
            {!recent.length && <div className="payments-empty">
              <span><ReceiptText size={23} strokeWidth={1.6}/></span>
              <p>{activityLoading ? "Loading activity" : loadError ? "Activity unavailable" : !canShowHistory ? "Sign in to view activity" : normalized ? "No matching activity" : "No payments yet"}</p>
              {!activityLoading && <button onClick={loadError ? refreshActivity : !canShowHistory ? onConnect : normalized ? () => setQuery("") : () => onOpen("chat")}>
                {loadError ? "Try again" : !canShowHistory ? "Log in or connect" : normalized ? "Clear search" : "Ask Damian"} <ArrowUpRight size={14}/>
              </button>}
            </div>}
          </section>
          <a className="dash-markets" href="/intelligence" target="_blank" rel="noopener noreferrer">
            <span><ChartNoAxesCombined size={21}/></span>
            <div><strong>Coretta Markets</strong><small>Token prices, pools and alerts</small></div><ArrowUpRight size={18}/>
          </a>
        </div>
        <aside className="dash-insights">
          <section>
            <div className="dash-heading">
              <h2>USDC volume</h2>
              <select aria-label="Activity period" value={period} onChange={e => setPeriod(Number(e.target.value))}>
                <option value="7">7 days</option><option value="30">30 days</option>
              </select>
            </div>
            <p className="volume-total">{hasFeed ? displayBalance(String(volume)) : "—"} <span>USDC</span></p>
            <p className="dash-note">Completed payments · Latest 50 records</p>
            <VolumeChart key={period} days={days} values={volumes} ready={hasFeed}/>
            <div className="dash-stats">
              <div><strong>{hasFeed ? periodItems.length : "—"}</strong><span>Transfers</span></div>
              <div><strong>{hasFeed ? settled : "—"}</strong><span>Settled</span></div>
            </div>
          </section>
          <section className="dash-networks">
            <div className="dash-heading">
              <h2>Supported chains</h2><span>CCTP</span>
            </div>
            <div className="dash-coverage">
              <div style={{background:ring}}><strong>{chains.length}</strong></div>
              <p>{readyCount} of {chains.length} balances verified</p>
            </div>
            <div className="network-list" role="region" aria-label="USDC balances by chain" tabIndex={0}>
              {chains.map(chain => {
                const Icon = CHAIN_ICONS[chain.id];
                const color = CHAIN_COLORS[chain.id] ?? "#947fc6";
                const label = balanceChainName(chain.label);
                return <div key={chain.id}>
                  <span style={{backgroundColor:color + "16"}}>{Icon ? <Icon className="size-4"/> : label[0]}</span>
                  <strong>{label}</strong><small>{chain.balance === null ? "Unavailable" : displayBalance(chain.balance) + " USDC"}</small>
                </div>;
              })}
            </div>
          </section>
        </aside>
      </div>
    </div>
  </div>;
}

function VolumeChart({days, values, ready}: {days: Date[]; values: number[]; ready:boolean}) {
  const [selected, select] = useState<number | null>(null);
  const peak = Math.max(...values, 0.000001);
  const points = values.map((value,i) => ({x: 6 + 268*i/(values.length-1), y: 97 - 86*value/peak}));
  const curve = points.reduce((line,point,i) => {
    if (i===0) return "M " + point.x + " " + point.y;
    const prev = points[i-1];
    const mid = (point.x + prev.x)/2;
    return line + " C " + mid + " " + prev.y + " " + mid + " " + point.y + " " + point.x + " " + point.y;
  }, "");
  const dayLabel = (i:number) => days[i].toLocaleDateString(undefined, {day:"numeric",month:"short"});
  return <div className="volume-chart">
    <svg viewBox="0 0 280 108" preserveAspectRatio="none" aria-hidden>
      <defs><linearGradient id="volume-fill" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#9567f4" stopOpacity=".32"/><stop offset="1" stopColor="#9567f4" stopOpacity="0"/></linearGradient></defs>
      {[11,40,69,98].map(y=><path key={y} stroke="#ded8ef" strokeDasharray="3 3" d={"M0 " + y + " H280"}/>)}
      {ready && <>
        <path fill="url(#volume-fill)" d={curve + " V108 H6 Z"}/>
        <path className="chart-line" pathLength={1} fill="none" stroke="#7856ce" strokeWidth={2.4} d={curve}/>
        {selected !== null && <circle cx={points[selected].x} cy={points[selected].y} fill="#6548c7" stroke="white" strokeWidth="2" r={5}/>}
      </>}
    </svg>
    {ready ? <div className="volume-targets" onMouseLeave={()=>select(null)}>
      {values.map((value,i) => <button key={i} aria-label={dayLabel(i) + ", " + displayBalance(String(value)) + " USDC"}
        onMouseEnter={()=>select(i)} onFocus={()=>select(i)} onClick={()=>select(i)} onBlur={()=>select(null)} />)}
      {selected !== null && <output>{dayLabel(selected)} · {displayBalance(String(values[selected]))} USDC</output>}
    </div> : <p>Activity unavailable</p>}
    <div className="volume-axis">{[0,Math.floor(days.length/2),days.length-1].map(i=><span key={i}>{dayLabel(i)}</span>)}</div>
  </div>;
}

function DashboardActivityRow({ item }: { item: ActivityItem }) {
  const StatusIcon = item.status === "complete" ? CheckCircle2 : item.status === "failed" ? XCircle : Clock3;
  const statusClass = item.status === "complete" ? "bg-[#DDF5E8] text-[#17734D]" : item.status === "failed" ? "bg-[#FFE2E4] text-[#B32631]" : "bg-[#F2EFF5] text-[#716978]";
  const direction = /receive/i.test(item.label) ? "received" : "sent";
  return (
    <div className="dash-transaction">
      <div className="flex min-w-0 items-center gap-3">
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${direction === "received" ? "bg-[#E7F7F0] text-[#17734D]" : "bg-[#EEE9FF] text-[#603ADB]"}`}>
          {direction === "received" ? <ArrowDownLeft className="h-4 w-4" /> : <ArrowUpRight className="h-4 w-4" />}
        </span>
        <div className="min-w-0">
          <p className="truncate font-semibold text-[#302A3B]">{item.label}</p>
          <p className="mt-0.5 truncate text-[10px] text-[#91899D]">{item.network ?? "Arc Testnet"}</p>
        </div>
      </div>
      <span className="text-[10px] text-[#81798C]">{item.time}</span>
      <span className={`inline-flex w-fit items-center gap-1 rounded-full px-2 py-1 text-[10px] font-semibold ${statusClass}`}>
        <StatusIcon className="h-3 w-3" /> {item.status}
      </span>
      <span className="text-right font-semibold text-[#302A3B] [overflow-wrap:anywhere]">{item.amount ?? "—"} {item.asset ?? ""}</span>
    </div>
  );
}
