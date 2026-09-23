"use client";

import { useEffect, useRef, useState } from "react";
import { useAccount, useSignMessage } from "wagmi";
import { ARC_TESTNET_CHAIN_ID, buildTransactionAuthorizationMessage, CCTP_EVM_TESTNET_DESTINATIONS, supportsCctpScaDestination } from "@coretta/shared";
import { apiFetch, getApiToken } from "@/lib/api";
import { useWalletSession } from "@/hooks/useWalletSession";

type Preview = { id: string; payId: string; amount: string; asset: "USDC" | "EURC"; chain: string; recipientAddress: string;
  senderAddress: string; balance: string; stage: "PREPARATION_REQUIRED" | "FINAL_REVIEW"; message: string;
  quoteToken?: string; expiresAt?: string; executionGasCeiling?: string; gasAsset?: string };
const button = "min-h-11 rounded-full bg-black px-4 py-2 text-sm text-white disabled:opacity-40";
const field = "mt-1 min-h-11 w-full rounded-xl border border-black/15 bg-white px-3 py-2 text-sm";
const chainName = (id: string) => CCTP_EVM_TESTNET_DESTINATIONS.find((chain) => chain.id === id)?.label ?? id;

export default function SmartArrivalPayment({ token }: { token: string }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const generation = useRef(0);
  const [source, setSource] = useState("Arc_Testnet");
  const [sourceAsset, setSourceAsset] = useState<"USDC" | "EURC">("USDC");
  const [prepareAmount, setPrepareAmount] = useState("");
  const { address } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const { requiresWalletSignature, canTransact } = useWalletSession();
  useEffect(() => {
    const reset = () => { generation.current++; setPreview(null); setStatus(""); setError(""); busyRef.current = false; setBusy(false); };
    reset();
    window.addEventListener("coretta-api-session-updated", reset);
    return () => { generation.current++; window.removeEventListener("coretta-api-session-updated", reset); };
  }, [token]);
  useEffect(() => {
    if (!preview?.expiresAt) return;
    const timer = window.setTimeout(() => { setPreview(null); setStatus("The preview expired. Review the payment again before confirming."); }, Math.max(0, Date.parse(preview.expiresAt) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [preview]);

  async function run(task: (current: () => boolean, session: string) => Promise<void>) {
    if (busyRef.current) return;
    const session = getApiToken(), epoch = generation.current;
    if (!session) { setError("Sign in to review or pay a request."); return; }
    const current = () => epoch === generation.current && getApiToken() === session;
    busyRef.current = true; setBusy(true); setError("");
    try { await task(current, session); }
    catch (error) { if (current()) { setPreview(null); setError(error instanceof Error ? error.message : "The request couldn't be checked. No successful payment has been verified."); } }
    finally { if (current()) { busyRef.current = false; setBusy(false); } }
  }
  const requestPath = `/v1/payment-requests/${encodeURIComponent(token)}`;
  const valid = /^[A-Za-z0-9_-]{43}$/.test(token);

  function prepare() {
    if (!preview || !/^\d+(?:\.\d{1,6})?$/.test(prepareAmount) || Number(prepareAmount) <= 0 || Number(prepareAmount) > 100) return;
    let text: string;
    if (sourceAsset === "EURC" && source !== "Arc_Testnet") return;
    if (source === preview.chain) {
      if (source !== "Arc_Testnet" || sourceAsset === preview.asset) { setError("Choose a different funded source network, or add funds to your destination wallet."); return; }
      text = `swap ${prepareAmount} ${sourceAsset} to ${preview.asset}`;
    } else if (sourceAsset === "EURC") {
      text = `swap ${prepareAmount} EURC to USDC and bridge the output to ${chainName(preview.chain)} on my wallet`;
    } else {
      text = `bridge ${prepareAmount} USDC from ${chainName(source)} to ${chainName(preview.chain)} on my wallet`;
    }
    // This only fills Damian's composer. It never submits a message or confirms a payment.
    window.dispatchEvent(new CustomEvent("coretta-draft-message", { detail: { text } }));
  }

  return <div className="space-y-4 border-t border-black/10 pt-4" aria-busy={busy}>
    <h3 className="font-medium">Pay a Smart Arrival request</h3>
    <p className="text-sm text-black/65">First prepare funds if needed, then review and confirm the exact payment separately. You can stop before either confirmation. A completed preparation isn't reversed.</p>
    <div className="flex flex-wrap gap-2">
      <button className={button} disabled={busy || !valid} onClick={() => run(async (current, session) => {
        setPreview(null); setStatus("");
        const result = await apiFetch<Preview>(`${requestPath}/preview`, { method: "POST", auth: false, headers: { Authorization: `Bearer ${session}` } });
        if (current()) setPreview(result);
      })}>Review exact payment</button>
      <button className="min-h-11 px-3 text-sm underline" disabled={busy || !valid} onClick={() => run(async (current, session) => {
        const result = await apiFetch<{ status: string; txHash?: string }>(`${requestPath}/status`, { auth: false, headers: { Authorization: `Bearer ${session}` } });
        if (current()) { setPreview(null); setStatus(`${result.status}${result.txHash ? ` · Transaction ${result.txHash}` : ""}`); }
      })}>Check payment status</button>
    </div>
    {preview && <div className="space-y-3 rounded-xl bg-black/5 p-4 text-sm">
      <p>{preview.payId} receives {preview.amount} {preview.asset} on {chainName(preview.chain)}.</p>
      <p className="break-all">Recipient: {preview.recipientAddress}</p>
      <p>Your verified balance there: {preview.balance} {preview.asset}.</p>
      <p>{preview.message}</p>
      {preview.stage === "PREPARATION_REQUIRED" ? <div className="space-y-3 border-t border-black/10 pt-3">
        <label className="block">Prepare from<select className={field} value={source} onChange={(event) => { setSource(event.target.value); setSourceAsset("USDC"); }}>{CCTP_EVM_TESTNET_DESTINATIONS.filter((chain) => supportsCctpScaDestination(chain.id)).map((chain) => <option key={chain.id} value={chain.id}>{chain.label}</option>)}</select></label>
        <label className="block">Source token<select className={field} value={sourceAsset} onChange={(event) => setSourceAsset(event.target.value as "USDC" | "EURC")}><option>USDC</option>{source === "Arc_Testnet" && <option>EURC</option>}</select></label>
        <label className="block">Amount to prepare<input className={field} inputMode="decimal" value={prepareAmount} onChange={(event) => setPrepareAmount(event.target.value)} /></label>
        <p className="text-xs text-black/65">Choose your input amount. Review Damian's live conversion and bridge fees to leave at least {preview.amount} {preview.asset} plus final gas in your destination wallet. EURC arrival from another chain needs a USDC bridge to Arc, then a separately confirmed swap. Extra funds stay in your wallet.</p>
        <button className={button} disabled={busy || !prepareAmount} onClick={prepare}>Draft preparation with Damian</button>
        <p className="text-xs text-black/65">After preparation completes, return to this request and review the final payment. This request link remains available to reopen it.</p>
      </div> : <>
        <p>Execution gas ceiling: {preview.executionGasCeiling} {preview.gasAsset}.</p>
        <p>Quote expires {new Date(preview.expiresAt!).toLocaleTimeString()}.</p>
        <button className={button} disabled={busy || !canTransact || !preview.quoteToken || Date.parse(preview.expiresAt!) <= Date.now()} onClick={() => run(async (current, session) => {
          if (!preview.quoteToken || Date.parse(preview.expiresAt!) <= Date.now()) throw new Error("Review a fresh quote before confirming.");
          let authorization: { message: string; signature: string } | undefined;
          if (requiresWalletSignature !== false) {
            if (!address) throw new Error("Connect your linked wallet to approve this payment.");
            const message = buildTransactionAuthorizationMessage({ address, chainId: ARC_TESTNET_CHAIN_ID,
              intent: { action: "arrival", requestId: preview.id, quoteToken: preview.quoteToken, nonce: crypto.randomUUID() } });
            authorization = { message, signature: await signMessageAsync({ message }) };
          }
          if (!current()) return;
          const result = await apiFetch<{ message: string }>(`${requestPath}/pay`, { method: "POST", auth: false,
            headers: { Authorization: `Bearer ${session}` }, body: JSON.stringify({ quoteToken: preview.quoteToken, authorization }) });
          if (current()) { setPreview(null); setStatus(result.message); }
        })}>Confirm exact payment</button>
        <button className="min-h-11 px-4 underline" disabled={busy} onClick={() => { setPreview(null); setStatus("Final payment cancelled before submission. Any completed preparation remains in your wallet."); }}>Cancel preview</button>
        {!canTransact && <p>Activate your managed wallet and complete sign-in before confirming.</p>}
      </>}
    </div>}
    {status && <p role="status" className="break-words text-sm">{status}</p>}
    {error && <p role="alert" className="break-words text-sm text-red-700">{error}</p>}
  </div>;
}
