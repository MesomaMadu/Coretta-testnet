"use client";

import { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowUpRight, ArrowLeftRight, Wallet, ShieldCheck, ChartNoAxesCombined, Send, Network, ReceiptText, Sprout, Coins, Check, type LucideIcon } from "lucide-react";

type Template = { title: string; prompt: string; icon: LucideIcon };
const categories: Record<string, Template[]> = {
  Essentials: [
    { title: "Check my wallet balance", prompt: "What is my wallet balance?", icon: Wallet },
    { title: "Send a payment", prompt: "Send ", icon: Send },
    { title: "Review my recent activity", prompt: "Show my recent transactions", icon: ReceiptText },
  ],
  Payments: [
    { title: "Send USDC", prompt: "Send USDC to ", icon: Send },
    { title: "Swap USDC to EURC", prompt: "Swap USDC to EURC on Arc", icon: ArrowLeftRight },
    { title: "Bridge between chains", prompt: "Bridge USDC from ", icon: Network },
  ],
  Wallet: [
    { title: "Check my balances by chain", prompt: "Show my wallet balances on all supported chains", icon: Coins },
    { title: "Review my Guard settings", prompt: "Show my Coretta Guard settings", icon: ShieldCheck },
    { title: "Look up a payment", prompt: "Show my recent transactions", icon: ReceiptText },
  ],
  Earn: [
    { title: "Check the current APY", prompt: "What's my current Coretta Earn APY?", icon: Sprout },
    { title: "My supplied balance", prompt: "Show my Coretta Earn balance", icon: Wallet },
    { title: "Understand the risks", prompt: "What are the risks of Coretta Earn?", icon: ShieldCheck },
  ],
  Markets: [
    { title: "Compare Solana fees", prompt: "Compare Solana fees", icon: ChartNoAxesCombined },
    { title: "Check stablecoin prices", prompt: "Show USDC and USDT prices", icon: Coins },
    { title: "Explore USDC liquidity", prompt: "Show USDC liquidity pools on Solana", icon: Network },
  ],
};

export default function DamianTemplates({name, onPick, selected, disabled, compact}:{
  name?:string; onPick:(prompt:string)=>void; selected:string; disabled:boolean; compact:boolean;
}) {
  const [topic, setTopic] = useState("Essentials");
  const reduce = useReducedMotion();
  return <section className={"prompt-home" + (compact ? " prompt-compact" : "")} aria-label="Damian templates">
    {!compact && <h1>{name ? "Hello, " + name : "Hello there"}<br/><span>How can I help you?</span></h1>}
    <h2>Topics</h2>
    <div className="prompt-filters" role="group" aria-label="Filter templates">
      {Object.keys(categories).map(key =>
        <button key={key} type="button" aria-pressed={key === topic} onClick={() => setTopic(key)}>
          {topic === key && <motion.span layoutId="damian-topic" aria-hidden
            transition={{duration:reduce ? 0 : .56,ease:[.22,1,.36,1]}}/>}
          {key}
        </button>)}
    </div>
    <div className="prompt-tray">
      <h2>Templates</h2>
      <div className="prompt-list" key={topic}>
        {categories[topic].map(({title,prompt,icon:Icon}) =>
          <button key={title} type="button" disabled={disabled} onClick={() => onPick(prompt)}>
            <span><Icon size={19} strokeWidth={1.7}/></span>
            {selected === prompt ? <Check size={15} aria-hidden/> : <ArrowUpRight size={15} aria-hidden/>}
            <strong>{title}</strong>
          </button>)}
      </div>
    </div>
  </section>;
}
