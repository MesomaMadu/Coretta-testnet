"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, MessageCircle, X } from "lucide-react";
import { askEarn, type EarnAnswer } from "@/lib/agent/earn";
import { getApiToken } from "@/lib/api";

const suggestions = ["What's my APY?", "My balance", "How do I withdraw?", "What are the risks?"];

export default function EarnDamian() {
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Array<EarnAnswer & { question: string }>>([]);
  const [waiting, setWaiting] = useState(false);
  const active = useRef<AbortController | null>(null);
  const log = useRef<HTMLDivElement>(null);

  function clear() {
    active.current?.abort();
    active.current = null;
    setTurns([]);
    setWaiting(false);
    setQuestion("");
  }
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key === null || event.key === "Coretta_api_token") clear();
    };
    window.addEventListener("coretta-api-session-updated", clear);
    window.addEventListener("coretta-wallet-disconnect", clear);
    window.addEventListener("storage", changed);
    return () => {
      active.current?.abort();
      window.removeEventListener("coretta-api-session-updated", clear);
      window.removeEventListener("coretta-wallet-disconnect", clear);
      window.removeEventListener("storage", changed);
    };
  }, []);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [turns, waiting]);

  async function ask(value: string) {
    const prompt = value.trim();
    if (!prompt || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const session = getApiToken();
    setWaiting(true);
    setQuestion("");
    try {
      const reply = await askEarn(prompt, turns.at(-1)?.topic, controller.signal);
      if (controller.signal.aborted || session !== getApiToken()) return;
      setTurns(items => [...items.slice(-5), { ...reply, question: prompt }]);
    } finally {
      if (active.current === controller) {
        active.current = null;
        setWaiting(false);
      }
    }
  }

  return <section aria-label="Ask Damian about Earn" className="rounded-3xl border border-[#e6e0ef] bg-white p-4 sm:p-5">
    <div className="flex items-center gap-2">
      <span className="grid size-8 place-items-center rounded-full bg-[#eee9fa] text-[#5733a0]">
        <MessageCircle size={17} aria-hidden />
      </span>
      <h2 className="font-semibold">Ask Damian</h2>
      {(waiting || turns.length > 0) && <button type="button" onClick={clear} aria-label="Clear Earn conversation"
        className="ml-auto rounded-full p-2 hover:bg-[#f4f1fa]"><X size={16} aria-hidden /></button>}
    </div>
    <div ref={log} role="log" aria-label="Earn conversation" aria-live="polite"
      className="max-h-64 space-y-3 overflow-y-auto text-sm leading-relaxed [overflow-wrap:anywhere]">
      {turns.map((turn, i) => <div className="mt-3 space-y-2" key={i}>
        <p className="ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-sm bg-[#34274f] px-3 py-2 text-white">{turn.question}</p>
        <p className="whitespace-pre-line pr-3"><span className="sr-only">Damian. </span>{turn.text}</p>
      </div>)}
      {waiting && <p className="pt-2 text-[#65597a]">Checking Earn…</p>}
    </div>
    <div className="my-3 flex flex-wrap gap-2">
      {suggestions.map(text => <button key={text} type="button" disabled={waiting} onClick={() => void ask(text)}
        className="rounded-full bg-[#f4f1fa] px-3 py-2 text-xs font-medium text-[#543b81] hover:bg-[#ece6fa]">{text}</button>)}
    </div>
    <form className="flex items-center gap-2 rounded-2xl border border-[#ded8e9] py-1.5 pl-3 pr-1.5 focus-within:border-[#7855c4]"
      onSubmit={event => { event.preventDefault(); void ask(question); }}>
      <input type="text" aria-label="Question for Damian about Earn" maxLength={350} autoComplete="off"
        placeholder="Ask about Earn…" value={question} onChange={e => setQuestion(e.target.value)}
        className="min-w-0 flex-1 bg-transparent text-base outline-none sm:text-sm" />
      <button type="submit" aria-label="Ask Damian" disabled={waiting || !question.trim()}
        className="grid size-9 place-items-center rounded-xl bg-[#492f79] text-white disabled:opacity-40">
        <ArrowUp size={18} aria-hidden />
      </button>
    </form>
  </section>;
}
