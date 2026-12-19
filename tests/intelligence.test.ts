import assert from "node:assert/strict";
import test from "node:test";
import { advanceConversation, recoverConversation } from "../apps/landing/src/lib/agent/conversation";
import { parseUserIntent } from "../apps/landing/src/lib/agent/intent-parser";
import { insightTopic, assessMarket } from "../apps/landing/src/lib/remittance-intelligence";
import { checkPrivySession } from "../apps/landing/src/lib/privy/recheck";
import { groundedSuggestion, summarizeTopics } from "../apps/api/src/services/damian-intelligence";
import { pricesFrom, verifiedPools } from "../apps/api/src/services/remittance-market";
import { askEarn, earnTopic } from "../apps/landing/src/lib/agent/earn";

test("Coretta Markets keeps the original phrase and Earn stays distinct from payment recipients", () => {
  assert.equal(insightTopic("show me Coretta Markets"), "market");
  assert.equal(insightTopic("remittance intelligence"), "market");
  assert.equal(insightTopic("what is my Earn allowance?"), "earn");
  assert.equal(insightTopic("send 5 USDC to Markets"), null);
  assert.equal(insightTopic("pay 5 USDC to earn@example.org"), null);
  assert.equal(earnTopic("what is my APY?"), "rate");
  assert.equal(earnTopic("what about mine?", "rate"), "rate");
  assert.equal(earnTopic("how much have I supplied?"), "position");
  assert.equal(earnTopic("how do I withdraw?"), "withdraw");
  assert.equal(earnTopic("can I revoke that approval?"), "approval");
  assert.equal(earnTopic("is my withdrawal pending?"), "status");
});
test("EVM market pools bind chain, USDC and WETH in either direction",()=>{
  const a="base_0x4200000000000000000000000000000000000006";
  const b="base_0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
  const row=(base:string,quote:string)=>({attributes:{address:"0x"+"a".repeat(40),reserve_in_usd:"200",volume_usd:{h24:"10"}},
    relationships:{base_token:{data:{id:base}},quote_token:{data:{id:quote}},dex:{data:{id:"example"}}}});
  assert.equal(verifiedPools({data:[row(a,b),row(b,a)]},"base").length,1);
  assert.equal(verifiedPools({data:[row(a,b)]},"eth").length,0);
  assert.equal(verifiedPools({data:[row(b,a+"a"),row(a,b+"a")]},"base").length,0);
});

test("Earn explanations work signed out and never initiate a payment", async () => {
  assert.match((await askEarn("What are the risks?")).text, /liquidity/);
  assert.match((await askEarn("How do I withdraw?")).text, /Review withdrawal/);
  assert.match((await askEarn("Can I borrow?")).text, /doesn't offer/);
  assert.match((await askEarn("Can I use Circle USDC?")).text, /won't work/);
  assert.match((await askEarn("What is my APY?")).text, /Sign in/);
  assert.match((await askEarn("How much interest have I earned?")).text, /balance alone/);
  assert.match((await askEarn("confirm my withdrawal")).text, /won't change/);
});

test("Earn questions read verified fields, discard changed sessions and reject missing data", async () => {
  const before = globalThis.fetch;
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let token = "test-session";
  let changeSession = false;
  let reads = 0;
  const market = { block: "1024", supplied: "25", available: "40", gas: "0.01", liquidity: "500",
    allowance: "10", apy: "3.20" as string | null, canSupply: true, canWithdraw: true, operation: null };
  try {
    Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => token } });
    globalThis.fetch = async (url, init) => {
      assert.equal(new URL(String(url)).pathname, "/v1/earn");
      assert.equal(init?.method ?? "GET", "GET");
      assert.equal(init?.body, undefined);
      reads++;
      if (changeSession) token = "new-session";
      return Response.json(market);
    };
    assert.match((await askEarn("What is my APY?")).text, /3\.20%.*\n\n.*1024/);
    assert.match((await askEarn("My balance")).text, /40 available and 25 supplied/);
    assert.match((await askEarn("how much?", "approval")).text, /10 Aave test USDC/);
    assert.match((await askEarn("withdraw 5")).text, /25 supplied/);
    assert.match((await askEarn("approve 20")).text, /10 Aave test USDC/);
    assert.match((await askEarn("supply 10")).text, /40 Aave test USDC/);
    assert.equal(reads, 6);
    market.apy = null;
    assert.match((await askEarn("my APY")).text, /unavailable/);
    changeSession = true;
    assert.doesNotMatch((await askEarn("my balance")).text, /40|25|1024/);
    changeSession = false;
    market.available = "wrong";
    assert.match((await askEarn("my balance")).text, /couldn't verify/);
    globalThis.fetch = async () => new Response("unavailable", { status: 503 });
    assert.match((await askEarn("my APY")).text, /couldn't verify/);
  } finally {
    globalThis.fetch = before;
    for (const [name, descriptor] of [["window", windowDescriptor], ["localStorage", storageDescriptor]] as const) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});

test("Solana pools require both mint identities in either order, ignoring names and duplicate pools", () => {
  const usdc = "solana_EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const sol = "solana_So11111111111111111111111111111111111111112";
  const usdt = "solana_Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
  const row = (base: string, quote: string, address: string) => ({
    attributes: { name: "SOL / USDC", address, reserve_in_usd: "100", volume_usd: { h24: "-1" } },
    relationships: { base_token: { data: { id: base } }, quote_token: { data: { id: quote } },
      dex: { data: { id: "example" } } },
  });
  const a = "1".repeat(32);
  const b = "1".repeat(31) + "2";
  assert.deepEqual(verifiedPools({ data: [row(usdc, sol + "x", a), row(usdt, sol, b),
    row(sol, usdc.slice(7), a), row(usdc, usdc, b), row(usdc, sol, "bad"), {}] }), []);
  const result = verifiedPools({ data: [row(sol, usdc, a), row(usdc, usdt, b), row(sol, usdc, a)] });
  assert.deepEqual(result.map(p => p.name), ["SOL / USDC · example", "USDT / USDC · example"]);
  assert.equal(result[0].volume, null);
});

test("John survives interruptions, reload and edit, never resurrecting completed or cancelled instructions", () => {
  const now = Date.now();
  const messages = ["I want to send John some money.", "50 USDC.", "Wait, what's my balance?",
    "How much did I spend yesterday?", "Okay, make it 70 instead."].map(content =>
      ({ role: "user", content, createdAt: new Date(now).toISOString() }));
  const previous = recoverConversation([...messages, { ...messages[0], role: "assistant", content: "send Bob 5 USDC" }], now);
  assert.deepEqual(previous?.slots, { recipient: "John", amount: "70", asset: "USDC" });
  assert.equal(advanceConversation("confirm", previous, now).instruction, undefined);
  const next = advanceConversation("Arc", previous, now);
  assert.equal(next.instruction, "send 70 USDC to John on Arc Testnet");
  const preview = parseUserIntent(next.instruction!);
  assert.ok(preview.ok && preview.preview.recipient === "John" && preview.preview.amount === "70");
  assert.equal(next.state, undefined);
  assert.equal(recoverConversation(messages, now + 1800001), undefined);
  for (const content of ["cancel", "Arc", "swap 5 USDC to EURC"]) {
    assert.equal(recoverConversation([...messages, { ...messages[0], content }], now), undefined);
  }
  assert.equal(advanceConversation("swap", advanceConversation("send 1 usdc").state).instruction, undefined);
  assert.equal(advanceConversation("EURC", advanceConversation("swap 1 usdc").state).instruction?.toLowerCase(), "swap 1 usdc to eurc");
});

test("informal sends keep the named recipient", () => {
  for (const phrase of ["Abeg help me send that my guy John 50 USDC.", "Abeg, send John 50 USDC",
    "Make John receive 50 USDC", "Give John 50 USDC", "Help me move 50 USDC to John", "Transfer 50 USDC to John"]) {
    const result = parseUserIntent(phrase);
    assert.ok(result.ok && result.preview.recipient === "John" && result.preview.amount === "50", phrase);
  }
  for (const phrase of ["do not send John 50 USDC", "what if I give John 50 USDC", "don't send John 50 USDC"]) {
    assert.equal(advanceConversation(phrase).state, undefined);
    assert.equal(parseUserIntent(phrase).ok, false);
  }
});

test("model proposals require literal evidence and safe summary vocabulary", () => {
  const text = "Kindly get 5 USDC across to Alex";
  const proposed = { intent: "send", recipient: "Alex", amount: "5", asset: "USDC", source: "", destination: "", output: "" };
  assert.equal(groundedSuggestion(text, proposed), "Send 5 USDC to Alex");
  for (const other of [{ amount: "9" }, { recipient: "Jane" }, { source: "Base" }, { execute: true }, { asset: "EURC" }])
    assert.equal(groundedSuggestion(text, { ...proposed, ...other }), null);
  assert.equal(groundedSuggestion("don't " + text, proposed), null);
  assert.equal(summarizeTopics(["send 8 USDC to alex@example.com", "bridge to Base", "check my balance"]), "sends, bridges, balances");
});

test("APY and Aave calls bind amounts, owner and reserve with no borrow path", async () => {
  const { annualYield, earnCall, token, pool } = await import("../apps/api/src/services/earn");
  const owner = "0x1111111111111111111111111111111111111111";
  const market = { available: 500n, allowance: 0n, supplied: 300n, liquidity: 200n, gas: 1n, block: "1", apy: "2.5", canSupply: true, canWithdraw: true };
  assert.equal(annualYield(50_000_000_000_000_000_000_000_000n), "5.13");
  assert.deepEqual(earnCall("approve", 100n, owner, market).abiParameters, [pool, "100"]);
  assert.throws(() => earnCall("supply", 100n, owner, market));
  assert.deepEqual(earnCall("supply", 100n, owner, { ...market, allowance: 100n }).abiParameters, [token, "100", owner, "0"]);
  assert.deepEqual(earnCall("revoke", 100n, owner, { ...market, allowance: 100n }).abiParameters, [pool, "0"]);
  assert.deepEqual(earnCall("withdraw", 100n, owner, market).abiParameters, [token, "100", owner]);
  assert.throws(() => earnCall("withdraw", 201n, owner, market));
  assert.throws(() => earnCall("borrow" as never, 1n, owner, market));
  assert.throws(() => earnCall("approve", 1n, owner, { ...market, canSupply: false }));
});

test("market fees, deviations, missing and stale values", () => {
  const now = 1000000;
  const prices = pricesFrom({ solana: { usd: 100, last_updated_at: 1000 }, "usd-coin": { usd: 0.98, last_updated_at: 999 },
    tether: { usd: 1.02, last_updated_at: 600 } }, now);
  const data = { prices, network: { feeSol: 0.000005, slot: 12, accountRentSol: 0.002, timestamp: now }, liquidity: null, checkedAt: now };
  const m = assessMarket(data, 100, 1, now);
  assert.equal(m.values[0].value, 98);
  assert.equal(m.fee, 0.0005);
  assert.equal(m.deviations.length, 1);
  assert.equal(assessMarket(data, 100, 1, now + 121000).fee, null);
  assert.equal(assessMarket(data, 100, 1, now + 301000).deviations.length, 0);
  assert.equal(assessMarket({ ...data, prices: [] }, 100, 1, now).rent, null);
  assert.equal(insightTopic("compare solana fees"), "market");
  assert.equal(insightTopic("send 1 USDC to John"), null);
  assert.equal(insightTopic("send 1 USDC to yield@example.com"), null);
  assert.equal(insightTopic("send 1 USDC to Price"), null);
});

test("10,000 generated Earn questions route to verified data, with no automatic execution", () => {
  const samples = new Set<string>();
  for (const lead of ["please", "hey", "Damian", "could you", "can you", "kindly", "abeg", "would you", "help me", "I want to"])
    for (const verb of ["check", "explain", "show", "review", "look up", "verify", "tell me about", "find", "describe", "summarize"])
      for (const topic of ["Coretta Earn", "Aave", "APY", "supply rate", "yield", "interest rate", "Earn balance", "Earn position", "passive income", "earning interest"])
        for (const suffix of ["", " today", " now", " on Sepolia", " for USDC", " for my account", " in detail", " please", " before I supply", " before I withdraw"]) {
          const prompt = [lead, verb, topic].join(" ") + suffix;
          samples.add(prompt);
          assert.equal(insightTopic(prompt), "earn", prompt);
        }
  assert.equal(samples.size, 10000);
});

test("Privy refresh only repeats the read with a changed token, and preserves database errors", async () => {
  const { privyFailure } = await import("../apps/api/src/services/privy");
  const failure = Object.assign(new Error("rejected"), { code: "PRIVY_AUTH_FAILED" });
  const attempts: string[] = [];
  const tokens = ["old", "new"];
  const result = await checkPrivySession("old", async token => {
    attempts.push(token);
    if (token === "old") throw failure;
    return "ok";
  }, async () => tokens.shift() ?? null, async () => {});
  assert.deepEqual(attempts, ["old", "new"]);
  assert.equal(result.token, "new");
  await assert.rejects(checkPrivySession("old", async () => { throw failure; }, async () => "old", async () => {}));
  assert.equal(privyFailure({ code: "P2024" }).code, "DATABASE_UNAVAILABLE");
  assert.equal(privyFailure(new Error("PRIVY_PROFILE_UNAVAILABLE")).status, 503);
  assert.equal(privyFailure(new Error("unrelated")).status, 503);
  assert.equal(privyFailure(new Error("PRIVY_AUTH_FAILED")).status, 401);
});
