"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Wallet } from "lucide-react";
import { getApiToken } from "@/lib/api";
import { readContract } from "viem/actions";
import { createPublicClient, http, formatUnits, type Address } from "viem";
import { useAccount } from "wagmi";
import { useWalletSession } from "@/hooks/useWalletSession";
import { arcTestnet, USDC_ADDRESS, EURC_ADDRESS } from "@/lib/chains";
import { cn } from "@/lib/utils";

const client = createPublicClient({
  chain: arcTestnet,
  transport: http(),
});

const ERC20_BALANCE_ABI = [
  {
    name: "balanceOf",
    type: "function",
    inputs: [{ type: "address" }],
    outputs: [{ type: "uint256" }],
    stateMutability: "view",
  },
] as const;

async function readTokenBalance(token: Address, holder: Address) {
  const raw = await readContract(client, {
    address: token,
    abi: ERC20_BALANCE_ABI,
    functionName: "balanceOf",
    args: [holder],
  });
  return formatUnits(raw as bigint, 6);
}

export function useWalletBalances() {
  const { address, isConnected } = useAccount();
  const { emailOnlyMode, smartWalletAddress } = useWalletSession();
  const [usdc, setUsdc] = useState<string | null>(null);
  const [eurc, setEurc] = useState<string | null>(null);
  const [smartAddress, setSmartAddress] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [balanceOwner, setBalanceOwner] = useState<string | null>(null);
  const requestSequence = useRef(0);
  const owner = smartWalletAddress?.toLowerCase() ?? null;

  const clear = useCallback(() => {
    setUsdc(null);
    setEurc(null);
    setSmartAddress(null);
    setUpdatedAt(null);
    setBalanceOwner(null);
  }, []);

  const refresh = useCallback(async () => {
    const sequence = ++requestSequence.current;
    const token = getApiToken();
    if (!smartWalletAddress || !token || (!emailOnlyMode && (!isConnected || !address))) {
      clear();
      return;
    }

    const holder = smartWalletAddress as Address;
    const [usdcBal, eurcBal] = await Promise.allSettled([
      readTokenBalance(USDC_ADDRESS, holder),
      readTokenBalance(EURC_ADDRESS, holder),
    ]);
    if (sequence !== requestSequence.current || token !== getApiToken()) return;
    setUsdc(usdcBal.status === "fulfilled" ? usdcBal.value : null);
    setEurc(eurcBal.status === "fulfilled" ? eurcBal.value : null);
    setSmartAddress(holder);
    setBalanceOwner(holder.toLowerCase());
    setUpdatedAt(usdcBal.status === "fulfilled" || eurcBal.status === "fulfilled" ? Date.now() : null);
  }, [address, isConnected, emailOnlyMode, smartWalletAddress, clear]);

  useEffect(() => {
    void refresh();
    if (!emailOnlyMode && (!isConnected || !address)) return;
    const id = window.setInterval(() => void refresh(), 15_000);
    return () => { window.clearInterval(id); requestSequence.current++; };
  }, [refresh, isConnected, address, emailOnlyMode]);

  return {
    usdc: owner && balanceOwner === owner ? usdc : null,
    eurc: owner && balanceOwner === owner ? eurc : null,
    smartAddress: owner && balanceOwner === owner ? smartAddress : null,
    updatedAt: owner && balanceOwner === owner ? updatedAt : null,
    refresh,
    isConnected: emailOnlyMode || isConnected,
  };
}

/**
 * Compact wallet icon (placed beside chatbot name).
 * Click → total balance, wallet address, USDC, EURC.
 */
export function SmartWalletBalanceBubble({
  className,
}: {
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const { usdc, eurc, smartAddress, updatedAt, isConnected, refresh } =
    useWalletBalances();

  useEffect(() => {
    if (!open) return;
    void refresh();
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open, refresh]);

  if (!isConnected) return null;

  const usdcDisplay = usdc ?? "Unavailable";
  const eurcDisplay = eurc ?? "Unavailable";

  return (
    <div ref={rootRef} className={cn("relative inline-flex", className)}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "inline-flex h-8 w-8 items-center justify-center rounded-full border border-black/15 bg-white text-black shadow-sm transition hover:border-black/30 hover:bg-black/[0.03]",
          open && "border-black/40 bg-black/[0.04]",
        )}
        aria-label="Smart wallet balance"
        aria-expanded={open}
      >
        <Wallet className="h-4 w-4" />
      </button>

      {open && (
        <div className="absolute left-1/2 top-full z-40 mt-2 w-64 -translate-x-1/2 rounded-xl border border-black/10 bg-white p-3 text-left shadow-lg md:left-0 md:translate-x-0">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-black/45">
            Smart wallet
          </p>
          <p className="mt-1 text-sm font-semibold text-black">
            Arc balances
          </p>
          {smartAddress && (
            <p className="mt-2 break-all font-mono text-[10px] text-black/55">
              {smartAddress}
            </p>
          )}
          <div className="mt-2 space-y-1 text-xs text-black">
            <p>
              <span className="text-black/50">USDC:</span> {usdcDisplay}
            </p>
            <p>
              <span className="text-black/50">EURC:</span> {eurcDisplay}
            </p>
          </div>
          <p className="mt-2 text-[10px] text-black/40">
            Updated{" "}
            {updatedAt ? new Date(updatedAt).toLocaleTimeString() : "n/a"}
          </p>
        </div>
      )}
    </div>
  );
}
