"use client";

import { useState } from "react";
import { Plus } from "lucide-react";

const questions = [
  {
    question: "Can I send real money with Coretta?",
    answer: "This version runs on test networks. Use test tokens to try payments, swaps and bridges. Don’t send real funds to your test wallet.",
  },
  {
    question: "Can Damian send a payment without my approval?",
    answer: "No. Tell Damian the amount, token and recipient. Review the address, network and fees in the preview. If anything looks wrong, cancel and ask Damian to change it.",
  },
  {
    question: "How do I move USDC to another network?",
    answer: "Try “Bridge 5 USDC from Base to Arbitrum.” Damian uses your own wallet on the destination network unless you name another recipient. Check both networks before approving.",
  },
  {
    question: "How does Coretta Guard protect my wallet?",
    answer: "Set spending limits, restrict payments to approved recipients or pause payments. Ask Damian to check your rules before you prepare a transfer.",
  },
  {
    question: "How do I request an exact amount?",
    answer: "Use Smart Arrival to choose the token and amount you want to receive. If funds need to be swapped or bridged first, the sender reviews the costs and approves that step separately. Cancelling the final payment won’t undo a completed swap or bridge.",
  },
  {
    question: "What can I do in Coretta Earn?",
    answer: "Supply test USDC to Aave and track your balance. The annual percentage yield (APY) can change, and withdrawals depend on how much USDC is available in the pool. You can ask Damian to check both.",
  },
  {
    question: "How do I check a token’s price history?",
    answer: "Ask Damian for a token price to see its chart. Say “price only” to skip the chart. Choose 24 hours, 7 days, 30 days or 90 days. If several tokens share a symbol, pick the one you mean before viewing its CoinGecko chart.",
  },
];

export default function HaloFaq() {
  const [open,setOpen] = useState<number[]>([]);
  return (
    <section id="faq" aria-labelledby="faq-title" className="bg-[#F5F5F5] px-6 pb-20">
      <div className="mx-auto grid max-w-[88rem] gap-8 rounded-3xl border border-black/10 bg-white p-6 md:p-12 lg:grid-cols-[1fr_2fr]">
        <h2 id="faq-title" className="max-w-sm text-4xl font-medium tracking-[-0.04em] text-[#2B2644] md:text-5xl">
          Frequently asked questions
        </h2>
        <div className="min-w-0 divide-y divide-black/10">
          {questions.map(({ question, answer }, index) => (
            <div key={question}>
              <h3><button type="button" aria-expanded={open.includes(index)} aria-controls={"answer-"+index}
                onClick={() => setOpen(list => list.includes(index) ? list.filter(n => n !== index) : [...list,index])}
                className="group flex w-full text-left cursor-pointer list-none items-center justify-between gap-4 rounded-lg py-5 text-base font-medium text-[#2B2644] transition-colors hover:text-[#6844bd] focus-visible:outline-2 focus-visible:outline-[#7452cf] md:text-lg [&::-webkit-details-marker]:hidden">
                {question}
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#f6f4fc] text-[#6844bd] transition-transform duration-500 ease-out group-aria-expanded:rotate-45 motion-reduce:transition-none">
                  <Plus size={18} aria-hidden />
                </span>
              </button></h3>
              <div id={"answer-"+index} aria-hidden={!open.includes(index)}
                className={"grid transition-[grid-template-rows,opacity] duration-500 ease-in-out motion-reduce:transition-none " +
                  (open.includes(index) ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
                <div className="overflow-hidden"><p className="max-w-prose pb-6 leading-7 text-[#554d64]">{answer}</p></div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
