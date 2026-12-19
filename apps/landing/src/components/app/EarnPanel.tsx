"use client";

import { useEffect, useState } from "react";
import { useAccount, useSignMessage } from "wagmi";
import EarnDamian from "./EarnDamian";
import NetworkEthereum from "@web3icons/react/icons/networks/NetworkEthereum";
import TokenUSDC from "@web3icons/react/icons/tokens/TokenUSDC";
import TokenAAVE from "@web3icons/react/icons/tokens/TokenAAVE";
import { Wallet } from "lucide-react";
import { useDisplayPreference } from "@/hooks/useDisplayPreference";
import { ARC_TESTNET_CHAIN_ID, buildTransactionAuthorizationMessage } from "@coretta/shared";
import { apiFetch, getApiToken, ApiError } from "@/lib/api";

type Market = {
  owner: string; token: string; pool: string; supplied: string; available: string;
  allowance: string; gas: string; liquidity: string; apy: string | null; block: string;
  canSupply: boolean; canWithdraw: boolean;
  operation: { id: string; status: string; kind: string; txHash?: string } | null;
};
type Action = "approve" | "supply" | "withdraw" | "revoke";
function displayLiquidity(amount: string) {
  const [whole, fraction] = amount.split(".");
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (fraction ? "." + fraction : "");
}
type Quote = Pick<Market, "owner" | "pool" | "token"> & {
  quoteToken: string; signatureRequired: boolean; expiresAt: string;
  action: Action; amount: string; gasCeiling: string;
};
const labels = { approve: "Approve allowance", supply: "Supply", withdraw: "Withdraw", revoke: "Revoke allowance" };
const button = "rounded-full bg-[#372751] px-5 py-3 text-sm font-semibold text-white disabled:opacity-45";

export default function EarnPanel() {
  const [showAddress] = useDisplayPreference("smartAddr");
  const [market, setMarket] = useState<Market | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [amount, setAmount] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const { address } = useAccount();
  const { signMessageAsync } = useSignMessage();

  async function refresh(signal?: AbortSignal) {
    const session = getApiToken();
    setBusy(true); setQuote(null); setMessage("");
    if (!session) {
      setMarket(null);
      setBusy(false);
      setMessage("Sign in to see your current rate, balance and Earn actions.");
      return;
    }
    try {
      const data = await apiFetch<Market>("/v1/earn", { signal });
      if (!signal?.aborted && session === getApiToken()) setMarket(data);
    } catch (error) {
      if (!signal?.aborted && session === getApiToken()) {
        setMarket(null);
        setMessage(error instanceof ApiError && error.status === 401
          ? "Your session expired. Sign in again to view Earn."
          : error instanceof ApiError && error.code === "EARN_WALLET_REQUIRED"
          ? "Earn needs an active Coretta managed wallet."
          : "Aave’s Sepolia data is unavailable. Refresh to check the rate and your balance again.");
      }
    } finally { if (!signal?.aborted) setBusy(false); }
  }
  useEffect(() => {
    const controller = new AbortController();
    const reset = () => {
      setMarket(null); setQuote(null); setAccepted(false); setAmount("");
      void refresh(controller.signal);
    };
    reset();
    window.addEventListener("coretta-api-session-updated", reset);
    window.addEventListener("coretta-wallet-disconnect", reset);
    return () => {
      controller.abort();
      window.removeEventListener("coretta-api-session-updated", reset);
      window.removeEventListener("coretta-wallet-disconnect", reset);
    };
  }, []);

  async function review(action: Action) {
    if (busy || !market || !accepted) return;
    const session = getApiToken();
    setBusy(true); setMessage("");
    try {
      const next = await apiFetch<Quote>("/v1/earn/preview", { method: "POST",
        body: JSON.stringify({ action, amount: action === "revoke" ? market.allowance : amount, riskAccepted: true }) });
      if (session === getApiToken() && market.owner === next.owner) setQuote(next);
    } catch (error) {
      setMessage(error instanceof ApiError ? error.message : "Couldn't prepare a preview. Try refreshing.");
    } finally { setBusy(false); }
  }

  async function confirm() {
    if (!quote || busy || !accepted) return;
    const session = getApiToken();
    setBusy(true); setMessage("");
    let submitting = false;
    try {
      let authorization;
      if (quote.signatureRequired) {
        if (!address) throw new Error("Connect your linked wallet first.");
        const message = buildTransactionAuthorizationMessage({ address, chainId: ARC_TESTNET_CHAIN_ID,
          intent: { action: "earn", quoteToken: quote.quoteToken, nonce: crypto.randomUUID() } });
        authorization = { message, signature: await signMessageAsync({ message }) };
      }
      if (!session || getApiToken() !== session || Date.parse(quote.expiresAt) <= Date.now()) throw new Error("Review the action again.");
      submitting = true;
      await apiFetch("/v1/earn/confirm", { method: "POST", body: JSON.stringify({
        action: quote.action, amount: quote.amount, quoteToken: quote.quoteToken, riskAccepted: true, authorization }) });
      setMarket(null);
      setMessage("Submitted. Refresh to verify the receipt before continuing.");
    } catch (error) {
      if (submitting) setMarket(null);
      setMessage(error instanceof ApiError ? error.message : submitting
        ? "Outcome unknown. Refresh to check your receipt. Don't resubmit." : "Check your wallet connection and review again.");
    } finally { setQuote(null); setBusy(false); }
  }

  const pending = market?.operation && !["COMPLETE", "FAILED"].includes(market.operation.status);
  const locked = busy || !accepted || Boolean(pending);
  return <section className="h-full overflow-y-auto p-5 md:p-10">
    <div className="mx-auto max-w-2xl space-y-5 pb-10 text-[#302942]">
      <div className="flex items-center justify-between gap-3">
        <div><p className="text-sm">Powered by Aave V3 · Ethereum Sepolia</p>
          <h1 className="flex items-center gap-2 text-3xl font-semibold"><TokenAAVE className="size-8 shrink-0"/>Coretta Earn</h1></div>
        <button className="rounded-full border px-4 py-2" disabled={busy} onClick={() => void refresh()}>Refresh</button>
      </div>
      <p>Supply Aave test USDC to a lending pool. Borrowers pay interest, and your supplied balance grows at a variable rate. APY estimates a year of growth if today's rate holds.</p>
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm">
        Test tokens have no cash value. Circle USDC can't be supplied to this reserve. Rates can fall, contracts can fail and withdrawals depend on liquidity. Aave may enable collateral automatically. Earn offers no borrowing. Each action needs Sepolia ETH and counts toward Guard limits.
      </div>
      <EarnDamian />
      <p role="status" className="text-sm">{busy ? "Checking…" : message}</p>
      {market && <>
        <div className="rounded-3xl bg-[#34274f] p-6 text-white">
          <p>Variable supply APY</p><p className="my-2 text-4xl font-semibold">{market.apy === null ? "Unavailable" : market.apy + "%"}</p>
          <div className="grid grid-cols-2 gap-4 border-t border-white/20 pt-4">
            <p>Available<br/>{market.available} USDC</p><p>Supplied<br/>{market.supplied} USDC</p>
          </div>
          <p className="mt-4 text-xs text-white/80">Verified at block {market.block} · {market.gas} Sepolia ETH</p>
        </div>
        <details className="rounded-2xl border border-violet-100 bg-white p-5 text-sm">
          <summary className="cursor-pointer font-semibold">Wallet and market details</summary>
          <div className="mt-4 flex items-center gap-2 rounded-xl bg-[#f5f3fc] px-3 py-2">
            <NetworkEthereum className="size-6" /> Ethereum Sepolia
          </div>
          <dl className="divide-y divide-violet-50">
            {[
              { title: "Smart wallet", value: showAddress ? market.owner : "Address hidden", Icon: Wallet },
              { title: "Aave test USDC", value: market.token, Icon: TokenUSDC },
              { title: "Aave pool", value: market.pool, Icon: TokenAAVE },
            ].map(({title, value, Icon}) => <div key={title} className="grid gap-2 py-4 sm:grid-cols-[10rem_1fr] sm:items-center">
              <dt className="flex items-center gap-2 font-medium"><Icon className="size-6 shrink-0" />{title}</dt>
              <dd className="select-all break-all font-mono text-xs leading-5 text-slate-600 sm:text-right">{value}</dd>
            </div>)}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-4">
              <dt>Available pool liquidity</dt>
              <dd className="flex items-center gap-2 font-semibold tabular-nums"><TokenUSDC className="size-5"/>{displayLiquidity(market.liquidity)} USDC</dd>
            </div>
          </dl>
        </details>
        {market.operation && <p role="status">{market.operation.kind} · {market.operation.status} · {market.operation.txHash ?
          <a className="underline" href={"https://sepolia.etherscan.io/tx/" + market.operation.txHash}>View receipt</a> : market.operation.id}</p>}
        <div className="space-y-4 rounded-3xl bg-white p-5">
          <p>Approved allowance · {market.allowance} test USDC</p>
          <p className="text-sm">First approve an exact amount, then refresh and review supply separately. Approval stays active until spent or revoked.</p>
          {!quote ? <>
            <label className="block">Amount in Aave test USDC
              <input value={amount} inputMode="decimal" onChange={e => setAmount(e.target.value.trim())}
                className="mt-2 w-full rounded-xl border p-3" placeholder="0.00" />
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input className="mt-1" type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)} />
              I understand the risks and the test token restriction.
            </label>
            <div className="flex flex-wrap gap-2">
              <button className={button} disabled={locked || !market.canSupply || !amount} onClick={() => void review(market.allowance === "0" ? "approve" : "supply")}>
                Review {market.allowance === "0" ? "approval" : "supply"}</button>
              <button className={button} disabled={locked || !market.canWithdraw || !amount} onClick={() => void review("withdraw")}>Review withdrawal</button>
              {market.allowance !== "0" && <button className={button} disabled={locked} onClick={() => void review("revoke")}>Review revocation</button>}
            </div>
          </> : <div className="space-y-3 break-all">
            <h2 className="font-semibold">{labels[quote.action]} · {quote.amount} Aave test USDC</h2>
            <p>Ethereum Sepolia · Wallet {quote.owner}</p><p>Pool {quote.pool}</p>
            <p>Maximum network fee {quote.gasCeiling} ETH · Expires {new Date(quote.expiresAt).toLocaleTimeString()}</p>
            <button className={button} disabled={locked} onClick={() => void confirm()}>Confirm {labels[quote.action].toLowerCase()}</button>
            <button className="ml-4" disabled={busy} onClick={() => setQuote(null)}>Cancel</button>
          </div>}
        </div>
      </>}
    </div>
  </section>;
}
