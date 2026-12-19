"use client";

import Link from "next/link";
import { ArrowRight, ChartNoAxesCombined, ShieldCheck, Sprout, ScanLine } from "lucide-react";
import { AGENT_NAME, BRAND_NAME } from "@/lib/brand";

/**
 * Short Damian introduction for the landing page.
 */
export default function HaloDamianSection() {
  return (
    <section id="damian" className="bg-[#F5F5F5] px-6 py-20">
      <div className="mx-auto max-w-[88rem]">
        <div className="grid grid-cols-1 items-center gap-10 rounded-3xl border border-black/10 bg-white p-8 md:grid-cols-2 md:p-12">
          <div>
            <p className="text-sm font-medium uppercase tracking-widest text-black/45">
              Meet {AGENT_NAME}
            </p>
            <h2
              className="mt-3 text-4xl font-medium leading-tight text-black md:text-5xl"
              style={{ letterSpacing: "-0.03em" }}
            >
              Move money in your own words
            </h2>
            <p className="mt-5 max-w-md text-base leading-relaxed text-black/65">
              Ask {AGENT_NAME} to check your balance, swap tokens, bridge across networks
              or split a payment. Review the amount, route and fees before you approve.
            </p>
            <p className="mt-4 max-w-md text-base leading-relaxed text-black/65">
              Find a receipt, check a pending transfer or ask how to retry a failed payment.
              {BRAND_NAME} asks for wallet authorization when required.
            </p>
            <Link
              href="/app"
              className="mt-8 inline-flex items-center gap-3 rounded-full bg-black py-2 pl-8 pr-2 text-base font-medium text-white transition-colors duration-200 hover:bg-gray-800"
            >
              Chat with {AGENT_NAME}
              <span className="rounded-full bg-white p-2">
                <ArrowRight className="h-5 w-5 text-black" />
              </span>
            </Link>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2">
            {[
              { Icon: ChartNoAxesCombined, title: "Token charts", text: "Ask for a CoinGecko price chart. See how a token moved over 24 hours or up to 90 days." },
              { Icon: ShieldCheck, title: "Coretta Guard", text: "Set spending limits, restrict recipients or pause payments. Ask Damian to check your rules." },
              { Icon: Sprout, title: "Coretta Earn", text: "Explore Aave with test USDC. Ask about the variable APY, your balance and withdrawal risks." },
              { Icon: ScanLine, title: "Smart Arrival", text: "Request the exact amount you need. The sender reviews any conversion and fees before paying." },
            ].map(({ Icon, title, text }) => (
              <li key={title} className="rounded-2xl bg-[#f6f4fc] p-5">
                <span className="mb-5 inline-flex rounded-xl bg-white p-3 text-[#7452cf] shadow-sm"><Icon size={21} aria-hidden /></span>
                <h3 className="text-base font-semibold text-[#302541]">{title}</h3>
                <p className="mt-2 text-sm leading-6 text-[#554d64]">{text}</p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
