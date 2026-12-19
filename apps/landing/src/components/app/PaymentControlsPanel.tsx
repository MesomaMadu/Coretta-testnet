"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError, apiFetch, getApiToken } from "@/lib/api";
import { CCTP_EVM_TESTNET_DESTINATIONS, supportsCctpScaDestination, formatMicroToUsdc } from "@coretta/shared";
import SmartArrivalPayment from "./SmartArrivalPayment";
import { CHAIN_ICONS } from "./chain-icons";
import { Network } from "lucide-react";
import { useDisplayPreference } from "@/hooks/useDisplayPreference";

type Guard = { version: number; frozen: boolean; dailyUsdcMicro: string; dailyEurcMicro: string;
  perPaymentMicro: string; dailyPaymentCount: number; trustedOnly: boolean; trustedRecipients: string[] };
type Profile = { version: number; payId: string; chain: string; asset: "USDC" | "EURC"; enabled: boolean };
type Operation = { id: string; kind: string; asset: string; amountMicro: string; status: string; createdAt: string; failureCode?: string };
type Gateway = { totalConfirmedBalance: string; totalPendingBalance?: string; checkedAt: string;
  breakdown: { depositor: string; breakdown: { chain: string; confirmedBalance: string; pendingBalance?: string }[] }[] };
type RequestDetails = { payId: string; amount: string; asset: string; chain: string; recipientAddress: string; expiresAt: string };
const field = "mt-1 min-h-11 w-full rounded-xl border border-black/15 bg-white px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-black";
const button = "min-h-11 rounded-full bg-black px-4 py-2 text-sm text-white disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black";
const card = "space-y-4 rounded-2xl border border-black/10 bg-white p-5 shadow-sm";
const units = (value: string) => formatMicroToUsdc(BigInt(value));

export default function PaymentControlsPanel() {
  const [section, setSection] = useState<"guard" | "arrival" | "receipts" | "gateway">("guard");
  const [guard, setGuard] = useState<Guard | null>(null);
  const [profile, setProfile] = useState<Profile>({ version: 0, payId: "", chain: "Arc_Testnet", asset: "USDC", enabled: false });
  const [operations, setOperations] = useState<Operation[] | null>(null);
  const [gateway, setGateway] = useState<Gateway | null>(null);
  const [showAddress] = useDisplayPreference("smartAddr");
  const [receipt, setReceipt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [amount, setAmount] = useState("1");
  const [requestLink, setRequestLink] = useState("");
  const [requestToken, setRequestToken] = useState("");
  const [request, setRequest] = useState<RequestDetails | null>(null);
  const [online, setOnline] = useState(true);
  const epoch = useRef(0);
  const [trustedChain, setTrustedChain] = useState("Arc_Testnet");
  const [trustedAddress, setTrustedAddress] = useState("");

  useEffect(() => {
    const linkedRequest = new URLSearchParams(window.location.hash.slice(1)).get("request");
    if (linkedRequest && /^[A-Za-z0-9_-]{43}$/.test(linkedRequest)) { setSection("arrival"); setRequestToken(linkedRequest); }
    const reset = () => { epoch.current += 1; setGuard(null); setOperations(null); setGateway(null); setReceipt(null);
      setProfile({ version: 0, payId: "", chain: "Arc_Testnet", asset: "USDC", enabled: false });
      setRequest(null); setRequestLink(""); setMessage(""); setError(""); setBusy(false); };
    const connectivity = () => setOnline(navigator.onLine);
    connectivity();
    window.addEventListener("online", connectivity); window.addEventListener("offline", connectivity);
    window.addEventListener("coretta-api-session-updated", reset);
    return () => { epoch.current += 1; window.removeEventListener("online", connectivity);
      window.removeEventListener("offline", connectivity); window.removeEventListener("coretta-api-session-updated", reset); };
  }, []);

  async function run(task: (current: () => boolean) => Promise<void>) {
    if (busy) return;
    const token = getApiToken(), generation = epoch.current;
    if (!token) { setError("Sign in to load your server-side payment controls."); return; }
    const current = () => epoch.current === generation && getApiToken() === token;
    setBusy(true); setError(""); setMessage("");
    try { await task(current); }
    catch (error) { if (current()) setError((error instanceof Error ? error.message : "The request couldn't be completed.") +
      (error instanceof ApiError && error.requestId ? ` Support reference: ${error.requestId}` : "")); }
    finally { if (current()) setBusy(false); }
  }

  const load = () => run(async (current) => {
    const [policy, receive, payments] = await Promise.all([apiFetch<Guard>("/v1/guard"),
      apiFetch<{ profile: Profile | null }>("/v1/receive/profile"), apiFetch<{ operations: Operation[] }>("/v1/payments")]);
    if (!current()) return;
    setGuard(policy); setOperations(payments.operations);
    if (receive.profile) setProfile(receive.profile);
    setMessage("Loaded the current account's saved controls and receipts.");
  });

  return <div className="space-y-5" aria-busy={busy}>
    <section className={card} aria-labelledby="payment-controls-title">
      <h2 id="payment-controls-title" className="font-semibold">Your payment settings</h2>
      <p className="text-sm text-black/65">Protect your wallet, choose how you receive payments, and review receipts.</p>
      <nav aria-label="Payment settings" className="flex flex-wrap gap-2">
        {([ ["guard", "Coretta Guard"], ["arrival", "Smart Arrival"], ["receipts", "Receipts"], ["gateway", "Gateway"] ] as const).map(([id, label]) =>
          <button key={id} type="button" aria-pressed={section === id} className={`min-h-11 rounded-full border px-4 py-2 text-sm ${section === id ? "border-black bg-black text-white" : "border-black/15 text-black"}`} onClick={() => setSection(id)}>{label}</button>)}
      </nav>
      {!online && <p role="alert" className="text-sm text-amber-800">You're offline. Displayed data may be stale. Payment controls can't be saved.</p>}
      <button className={button} disabled={busy || !online} onClick={load}>{guard ? "Refresh saved settings" : "Load my settings"}</button>
      <p role="status" className="text-sm text-black/65">{busy ? "Checking the server..." : message}</p>
      {error && <p role="alert" className="break-words text-sm text-red-700">{error}</p>}
    </section>

    {guard && section === "guard" && <section className={card} aria-labelledby="guard-title">
      <h2 id="guard-title" className="font-semibold">Coretta Guard</h2>
      <p className="text-sm text-black/65">Controls for sends, swaps, and bridges. Changes take effect when you save.</p>
      <form onSubmit={(event) => { event.preventDefault(); void run(async (current) => {
        const form = new FormData(event.currentTarget);
        const saved = await apiFetch<Guard>("/v1/guard", { method: "PATCH", body: JSON.stringify({
          version: guard.version, frozen: guard.frozen, trustedOnly: guard.trustedOnly,
          dailyUsdc: form.get("dailyUsdc"), dailyEurc: form.get("dailyEurc"), perPayment: form.get("perPayment"),
          dailyPaymentCount: Number(form.get("dailyPaymentCount")), trustedRecipients: guard.trustedRecipients.map((entry) => {
            const [chain, address] = entry.split(":"); return { chain, address }; }),
        }) });
        if (current()) { setGuard(saved); setMessage("Guard saved. These controls are checked by the server before submission."); }
      }); }} className="space-y-4">
        <fieldset disabled={busy || !online} className="space-y-4 disabled:opacity-60">
          <div className="rounded-xl bg-black/5 p-4">
            <h3 className="text-sm font-semibold">Payment access</h3>
            <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={guard.frozen} onChange={(e) => setGuard({ ...guard, frozen: e.target.checked })} />Pause new outgoing payments</label>
            <p className="text-xs text-black/60">Pausing doesn't reverse payments already submitted.</p>
          </div>
          <h3 className="text-sm font-semibold">Spending limits</h3>
          <div className="grid gap-4 sm:grid-cols-2" key={guard.version}>
            {[ ["dailyUsdc", "USDC daily limit", guard.dailyUsdcMicro], ["dailyEurc", "EURC daily limit", guard.dailyEurcMicro], ["perPayment", "Per-payment token limit", guard.perPaymentMicro] ].map(([name, label, value]) =>
              <label key={name} className="text-sm">{label}<input className={field} name={name} defaultValue={units(value)} inputMode="decimal" pattern="[0-9]+(\.[0-9]{1,6})?" required /></label>)}
            <label className="text-sm">Payments per day<input className={field} name="dailyPaymentCount" type="number" min="1" max="50" defaultValue={guard.dailyPaymentCount} required /></label>
          </div>
          <p className="text-xs text-black/60">USDC and EURC are counted separately. The per-payment limit applies in units of the token you spend, not its dollar value.</p>
          <details className="text-xs text-black/60"><summary className="min-h-11 cursor-pointer py-3">How limits and sign-in checks work</summary><p>Daily limits reset at midnight UTC. Pending and uncertain payments remain reserved. Raising limits, unpausing, or approving a destination requires a sign-in from the last five minutes. Server limits still apply.</p></details>
          <h3 className="text-sm font-semibold">Approved destinations</h3>
          <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={guard.trustedOnly} onChange={(e) => setGuard({ ...guard, trustedOnly: e.target.checked })} />Only send to my wallets and approved destinations</label>
          <ul className="space-y-2">{guard.trustedRecipients.map((entry) => { const [network, address] = entry.split(":"); return <li key={entry} className="flex items-center gap-2 rounded-xl bg-black/5 p-3 text-xs"><span className="min-w-0 flex-1"><span className="block font-medium">{CCTP_EVM_TESTNET_DESTINATIONS.find((chain) => chain.id === network)?.label ?? network}</span><span className="break-all">{address}</span></span><button className="min-h-11 px-2 underline" type="button" aria-label={`Remove ${entry}`} onClick={() => setGuard({ ...guard, trustedRecipients: guard.trustedRecipients.filter((r) => r !== entry) })}>Remove</button></li>; })}</ul>
          <label className="block text-sm">Recipient network<select className={field} value={trustedChain} onChange={(e) => setTrustedChain(e.target.value)}>{CCTP_EVM_TESTNET_DESTINATIONS.map((chain) => <option key={chain.id} value={chain.id}>{chain.label}</option>)}</select></label>
          <label className="block text-sm">Recipient wallet address<input className={field} value={trustedAddress} onChange={(e) => setTrustedAddress(e.target.value)} placeholder="0x..." autoComplete="off" spellCheck={false} /></label>
          <button type="button" className="min-h-11 px-2 text-sm underline" disabled={!/^0x[0-9a-fA-F]{40}$/.test(trustedAddress)} onClick={() => { setGuard({ ...guard, trustedRecipients: [...new Set([...guard.trustedRecipients, `${trustedChain}:${trustedAddress.toLowerCase()}`])] }); setTrustedAddress(""); }}>Add to draft</button>
          <button className={button} type="submit">Save Guard changes</button>
        </fieldset>
      </form>
    </section>}

    {operations && section === "receipts" && <section className={card} aria-labelledby="receipts-title">
      <h2 id="receipts-title" className="font-semibold">Continuity and receipts</h2>
      <p className="text-sm text-black/65">These are server-saved operations. Unknown means funds may have moved. Don't submit a replacement. Only unsubmitted reservations can be cancelled.</p>
      {!operations.length && <p className="text-sm">No guarded payments recorded for this account.</p>}
      <ul className="divide-y divide-black/10">{operations.map((op) => <li key={op.id} className="space-y-2 py-3 text-sm">
        <p>{op.kind} · {units(op.amountMicro)} {op.asset} · {op.status}</p><p className="break-all text-xs text-black/60">{op.id}</p>
        <button className="min-h-11 pr-4 underline" disabled={busy} onClick={() => run(async (current) => { const detail = await apiFetch(`/v1/payments/${encodeURIComponent(op.id)}/receipt`); if (current()) setReceipt(JSON.stringify(detail, null, 2)); })}>View support receipt</button>
        {op.status === "RESERVED" && <button className="min-h-11 underline" disabled={busy || !online} onClick={() => run(async (current) => { await apiFetch(`/v1/payments/${encodeURIComponent(op.id)}/cancel`, { method: "POST" }); if (current()) { setOperations(operations.map((entry) => entry.id === op.id ? { ...entry, status: "CANCELLED" } : entry)); setMessage("Unsubmitted reservation cancelled. No provider transaction was cancelled or reversed."); } })}>Cancel reservation</button>}
      </li>)}</ul>
      {receipt && <details open><summary className="min-h-11 cursor-pointer text-sm">Support receipt</summary><p className="text-xs text-black/60">Contains amounts, status, operation references and transaction hashes. Review before sharing.</p><pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-black/5 p-3 text-xs">{receipt}</pre><button className="min-h-11 text-sm underline" onClick={() => { const blob = new Blob([receipt], { type: "application/json" }); const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = "coretta-payment-receipt.json"; link.click(); URL.revokeObjectURL(url); }}>Download receipt</button></details>}
    </section>}

    {section === "arrival" && <section className={card} aria-labelledby="arrival-title">
      <h2 id="arrival-title" className="font-semibold">Smart Arrival preferences</h2>
      <p className="text-sm text-black/65">Choose your Pay ID, receiving network, and token. A request fixes the exact amount you receive. Requests expire after 24 hours and become invalid when you change this profile.</p>
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void run(async (current) => { const saved = await apiFetch<Profile>("/v1/receive/profile", { method: "PATCH", body: JSON.stringify(profile) }); if (current()) { setProfile(saved); setRequestLink(""); setMessage("Receive preferences saved."); } }); }}>
        <fieldset disabled={busy || !online} className="space-y-4">
          <label className="block text-sm">Pay ID<input className={field} value={profile.payId} pattern="[a-z][a-z0-9-]{2,31}" required onChange={(e) => setProfile({ ...profile, payId: e.target.value })} /></label>
          <label className="block text-sm">Receive network<select className={field} value={profile.chain} onChange={(e) => setProfile({ ...profile, chain: e.target.value, asset: "USDC" })}>{CCTP_EVM_TESTNET_DESTINATIONS.filter((chain) => supportsCctpScaDestination(chain.id)).map((chain) => <option key={chain.id} value={chain.id}>{chain.label}</option>)}</select></label>
          <label className="block text-sm">Receive asset<select className={field} value={profile.asset} onChange={(e) => setProfile({ ...profile, asset: e.target.value as "USDC" | "EURC" })}><option>USDC</option>{profile.chain === "Arc_Testnet" && <option>EURC</option>}</select></label>
          <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={profile.enabled} onChange={(e) => setProfile({ ...profile, enabled: e.target.checked })} />Enable request references</label>
          <button className={button}>Save receive preferences</button>
        </fieldset>
      </form>
      <label className="block text-sm">Request amount<input className={field} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <button className={button} disabled={busy || !online || !profile.enabled || !profile.version} onClick={() => run(async (current) => { const created = await apiFetch<{ token: string }>("/v1/payment-requests", { method: "POST", body: JSON.stringify({ amount }) }); if (current()) { setRequestLink(`${window.location.origin}/app#request=${created.token}`); setMessage("Request created. Share only with the intended sender. They review preparation and final payment separately."); } })}>Create payment request</button>
      {requestLink && <label className="block text-sm">Shareable request reference<input className={field} value={requestLink} readOnly onFocus={(e) => e.currentTarget.select()} /></label>}
      <label className="block text-sm">Request link or reference<input className={field} value={requestToken} onChange={(e) => { const value = e.target.value.trim(); const match = /#request=([A-Za-z0-9_-]{43})$/.exec(value); const next = match?.[1] ?? value; setRequestToken(next); setRequest(null); if (/^[A-Za-z0-9_-]{43}$/.test(next)) window.history.replaceState(null, "", `/app#request=${next}`); }} autoComplete="off" spellCheck={false} /></label>
      <button className={button} disabled={busy || !online || !/^[A-Za-z0-9_-]{43}$/.test(requestToken)} onClick={() => run(async (current) => { setRequest(null); const detail = await apiFetch<RequestDetails>(`/v1/payment-requests/${encodeURIComponent(requestToken)}`); if (current()) setRequest(detail); })}>Check request</button>
      {request && <div className="space-y-1 rounded-xl bg-black/5 p-3 text-sm"><p>{request.payId} requests {request.amount} {request.asset} on {request.chain}.</p><p className="break-all">{request.recipientAddress}</p><p>Expires {new Date(request.expiresAt).toLocaleString()}.</p><p>No payment has been prepared or submitted.</p></div>}
      <SmartArrivalPayment token={requestToken} />
    </section>}

    {section === "gateway" && <section className={card} aria-labelledby="gateway-title">
      <h2 id="gateway-title" className="font-semibold">Gateway balance · read-only testnet</h2>
      <p className="text-sm text-black/65">Gateway deposits are separate from wallet balances. Depositing and spending are disabled until the approved fee ceiling can be enforced. Gateway's standard fund-removal process has a seven-day delay.</p>
      <button className={button} disabled={busy || !online} onClick={() => run(async (current) => { setGateway(null); const value = await apiFetch<Gateway>("/v1/gateway/balances"); if (current()) setGateway(value); })}>Check Gateway balances</button>
      {gateway ? <div className="space-y-4 text-sm">
        <dl className="grid grid-cols-2 gap-2 rounded-2xl bg-violet-50 p-4">
          <div><dt className="text-xs text-violet-900">Confirmed</dt><dd className="mt-1 break-words font-semibold tabular-nums">{gateway.totalConfirmedBalance} USDC</dd></div>
          <div><dt className="text-xs text-violet-900">Pending</dt><dd className="mt-1 break-words font-semibold tabular-nums">{gateway.totalPendingBalance == null ? "Unavailable" : gateway.totalPendingBalance + " USDC"}</dd></div>
        </dl>
        {gateway.breakdown.map((account, index) => <div key={account.depositor}>
          <p className="mb-3 break-all text-xs text-slate-600">{showAddress ? account.depositor : "Wallet " + (index + 1)}</p>
          <table className="w-full table-fixed text-left text-xs">
            <caption className="sr-only">Gateway balances in USDC by network</caption>
            <thead className="text-slate-600"><tr><th className="w-[45%] py-2 font-medium">Network</th>
              <th className="text-right font-medium">Confirmed<br/>USDC</th><th className="text-right font-medium">Pending<br/>USDC</th></tr></thead>
            <tbody>{account.breakdown.map(chain => {
              const Icon = CHAIN_ICONS[chain.chain] ?? Network;
              const label = chain.chain.replaceAll("_", " ").replace(/\b(Sepolia|Testnet|Amoy|Fuji)\b/g, word => word.toLowerCase());
              return <tr key={chain.chain} className="border-t border-violet-100">
                <th scope="row" className="py-3 pr-1 font-medium"><span className="flex items-center gap-2"><Icon aria-hidden className="size-5 shrink-0"/><span className="break-words">{label}</span></span></th>
                <td className="break-all text-right tabular-nums">{chain.confirmedBalance}</td>
                <td className="break-words text-right tabular-nums">{chain.pendingBalance ?? "Unavailable"}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>)}
        <p className="text-xs text-black/60">Checked {new Date(gateway.checkedAt).toLocaleString()}</p></div> : <p className="text-sm text-black/60">Balance not verified. This doesn't mean zero.</p>}
    </section>}
  </div>;
}
