import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { setImmediate as flush } from "node:timers/promises";
import { advanceConversation, recoverConversation } from "../apps/landing/src/lib/agent/conversation";
import { buildRemitTargets, resolveRemitPayload } from "../apps/landing/src/lib/agent/remit-targets";
import { parseUserIntent } from "../apps/landing/src/lib/agent/intent-parser";
import { buildLockedPreview, verifyPreviewIntegrity } from "../apps/landing/src/lib/agent/preview-lock";
import { groundedSuggestion } from "../apps/api/src/services/damian-intelligence";

test("50,400 combinations preserve corrections across network replies", () => {
  let count = 0;
  for (const name of ["Ada","John","Zara","Femi","Tunde","Kemi","Obi","Uche","Bola","Emeka"])
    for (const next of ["Grace","Grace Obi","Ola","Ngozi","John Paul","Ada Okafor","Felix"])
      for (const amount of ["0.000001","1","2.75","5","10","100"])
        for (const asset of ["USDC","EURC"])
          for (const change of ["change the recipient to ", "I meant ", "send it to ", "replace the recipient with ", "use "])
            for (const prefix of ["make it ", "I meant ", "actually, ", "change the amount to "])
              for (const network of ["Arc", "on Arc", "use Arc"]) {
                let state = advanceConversation("send " + name).state;
                state = advanceConversation("4 " + (asset === "USDC" ? "EURC" : "USDC"), state).state;
                state = advanceConversation(change + next, state).state;
                state = advanceConversation(prefix + amount, state).state;
                state = advanceConversation("I meant " + asset, state).state;
                assert.equal(advanceConversation(network, state).instruction, "send " + amount + " " + asset + " to " + next + " on Arc Testnet", change+next+" "+prefix+amount);
                count++;
              }
  assert.equal(count, 50400);
});

test("informal commands, interruptions, cancellations and combined answers", () => {
  for (const asset of ["USDC","EURC"]) {
    for (const phrase of ["Abeg run Ada 5", "Let Ada have 5", "Credit Ada with 5", "I want Ada to get 5", "Make Ada receive 5", "Get 5"]) {
      const result = parseUserIntent(phrase + " " + asset + (phrase === "Get 5" ? " over to Ada" : "") + " on Arc.");
      assert.ok(result.ok, phrase);
      assert.deepEqual([result.preview.amount,result.preview.asset,result.preview.recipient], ["5",asset,"Ada"]);
    }
    const turns = ["send Ada", ...Array(100).fill("What's my balance?"), "change the recipient to Grace"];
    const state = recoverConversation(turns.map(content => ({ role: "user", content, createdAt: new Date().toISOString() })));
    assert.equal(advanceConversation("5 " + asset + " on Arc", state).instruction, "send 5 " + asset + " to Grace on Arc Testnet");
    for (const stop of ["abeg leave am", "no need again", "hold on", "not now", "I changed my mind", "wait", "please don't bother"])
      assert.equal(advanceConversation(stop, state).state, undefined, stop);
    for (const suffix of ["but wait", "at the end of the month", "as an example", "if I get paid", "but not today", "or Bob", "and Bob", "?"])
      assert.equal(parseUserIntent("send 5 " + asset + " to Ada " + suffix).ok, false, suffix);
  }
});

test("expired and modified previews and mismatched model fields fail verification", async () => {
  const result = parseUserIntent("send 5 USDC to Ada Okafor on Arc");
  assert.ok(result.ok);
  assert.equal(result.preview.recipient, "Ada Okafor");
  const locked = await buildLockedPreview(result.preview);
  assert.ok(await verifyPreviewIntegrity(locked));
  for (const edit of [{ network:"Base Sepolia" }, { createdAt: Date.now()+500 }, { bridgeBatchId: "different" }])
    assert.equal(await verifyPreviewIntegrity({ ...locked, ...edit }), false);
  assert.equal(await verifyPreviewIntegrity(await buildLockedPreview({ ...result.preview, quoteExpiresAt: new Date(0).toISOString() })), false);
  assert.equal(parseUserIntent("bridge 5 USDC", result.preview).ok, false);
  const proposal = { intent: "send", recipient:"Ada", amount:"5", asset:"USDC", output:"", source:"Arc", destination:"" };
  for (const [prompt,recipient] of [["Send 5 USDC to Ada Okafor on Arc","Ada"], ["Send 5 USDC to Ada on Arc","Send"],
    ["Send 5 USDC to Ada on Arc","on"], ["Maybe send 5 USDC to Ada on Arc","Ada"], ["Send 5 USDC to Ada on Arc later","Ada"],
    ["Show Ada 5 USDC on Arc","Ada"], ["Credit Ada with 5 USDC on Arc","credit"]])
    assert.equal(groundedSuggestion(prompt,{ ...proposal, recipient }), null, prompt);
});

// Run the real chat callback using a minimal hook host and offline API fixtures.
test("chat preserves the whole action, scopes history, and never submits a transfer", async t => {
  const ada = "0x" + "1".repeat(40);
  const grace = "0x" + "2".repeat(40);
  const okafor = "0x" + "3".repeat(40);
  const appRequire = createRequire(process.cwd() + "/apps/landing/package.json");
  const react = appRequire("react");
  const wagmi = appRequire.resolve("wagmi");
  const oldModule = require.cache[wagmi];
  require.cache[wagmi] = { exports: { useAccount: () => ({}) } } as NodeModule;
  t.after(() => { if (oldModule) require.cache[wagmi] = oldModule; else delete require.cache[wagmi]; });
  const storage = new Map([["Coretta_api_token","session"]]);
  const globals = { window: Object.assign(new EventTarget(), { setInterval: () => 0 }), document: { visibilityState: "hidden" },
    localStorage: { getItem: (key:string) => storage.get(key), setItem: (k:string,v:string) => storage.set(k,v), removeItem: (k:string) => storage.delete(k) } };
  for (const [key,value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{ configurable:true, value });
    t.after(() => { if (old) Object.defineProperty(globalThis,key,old); else Reflect.deleteProperty(globalThis,key); });
  }
  const states: unknown[] = [];
  const effects: (()=>void)[] = [];
  let index = 0;
  let mounted = false;
  function slot(initial: unknown) {
    const i = index++;
    if (i >= states.length) states.push(initial);
    return i;
  }
  t.mock.method(react,"useRef",(current:unknown) => states[slot({current})]);
  t.mock.method(react,"useState",(initial:unknown) => {
    const i = slot(initial);
    return [states[i], (value:unknown) => { states[i] = typeof value === "function" ? value(states[i]) : value; }];
  });
  t.mock.method(react,"useCallback",(fn:unknown) => fn);
  t.mock.method(react,"useEffect",(fn:()=>void) => { if (!mounted) effects.push(fn); });
  const calls: string[] = [];
  let failWrite = false, quota = false;
  const messages: object[] = [];
  t.mock.method(globalThis,"fetch",async (url:string, init:RequestInit) => {
    const { pathname, search } = new URL(url);
    calls.push(pathname + search);
    const body = JSON.parse(String(init?.body ?? "{}"));
    switch (pathname) {
      case "/v1/ai/session": return Response.json({ memoryEnabled:true, transactionHistoryEnabled:true, savedRecipientsEnabled:true, conversations:[] });
      case "/v1/ai/conversations": return Response.json({conversationId:"chat"});
      case "/v1/ai/conversations/chat/messages": return Response.json({ conversation:{ id:"chat",status:"ACTIVE" }, messages });
      case "/v1/ai/messages": {
        if (failWrite) return new Response("",{status:503});
        const id = String(messages.length);
        messages.push({ ...body,id,createdAt:new Date().toISOString() });
        return Response.json({ messageId:id });
      }
      case "/v1/ai/transactions/last-settled": return Response.json({ transfer:{ direction:"sent",state:"SETTLED",destinationAddress:ada,asset:"USDC" } });
      case "/v1/ai/transactions/summary": return Response.json({ totals:[{ amount:"8",asset:"EURC" }] });
      case "/v1/ai/saved-recipients/resolve": {
        const label = body.label === "Ada" ? "Adanna" : body.label;
        return Response.json({status:"resolved",matches:[{ label,address:label === "Grace" ? grace : okafor }]});
      }
      case "/v1/sends/preview": return Response.json({ recipientAddress: body.recipient, executionGasCeiling:"1",gasAsset:"ETH",quoteToken:"test",expiresAt:new Date(Date.now()+60000).toISOString() });
      case "/v1/swap/estimate": return Response.json({ amountOut:"4", minimumOutput:"3.95",quoteToken:"test",expiresAt:new Date(Date.now()+60000).toISOString() });
      case "/v1/security/recipients/check": return Response.json({allowed:true, assessments:body.addresses.map((address:string)=>({address,allowed:true}))});
      case "/v1/ai/respond":
        if (body.message === "Please get 5 EURC directly to Grace on Arc")
          return Response.json({ available:true, reply:"Check the details", suggestion:"Send 5 EURC to Grace on Arc" });
        return new Response("{}",{status:quota?429:503});
      case "/v1/auth/email-status": return new Response("",{status:503});
      default: throw new Error("Unexpected call " + pathname);
    }
  });
  const { useAgentChat } = require("../apps/landing/src/hooks/useAgentChat") as typeof import("../apps/landing/src/hooks/useAgentChat");
  function render() { index = 0; return useAgentChat(); }
  render();
  mounted = true;
  effects.forEach(run => run());
  await flush();
  const turn = async (text:string) => {
    await render().submitUserMessage(text);
    await flush();
    return render();
  };
  for (const prompt of ["For invoice 42, send 5 EURC to the previous recipient.", "I paid 2 USDC yesterday. Please send 5 EURC to the previous recipient."]) {
    const {preview} = await turn(prompt);
    assert.deepEqual([preview?.amount,preview?.asset,preview?.recipient],["5","EURC",ada],prompt);
    assert.ok(!calls.some(path => path.includes("period=yesterday")));
  }
  const swap = await turn("Swap 5 EURC to USDC and send the output to the same recipient.");
  assert.equal(swap.preview?.action,"swapAndSend");
  assert.equal(swap.preview?.totalAmount,"4");
  assert.ok(calls.includes("/v1/swap/estimate"));
  const list = await turn("Send 5 EURC to the previous recipient and send 2 USDC to Grace.");
  assert.equal(list.preview,null);
  assert.match(list.messages.at(-1)!.content,/2 separate actions/);
  assert.equal((await turn("first")).preview?.recipient,ada);
  assert.equal((await turn("second")).preview?.recipient,grace);
  assert.equal((await turn("Send 5 USDC to Ada Okafor")).preview?.recipient,okafor);
  assert.equal((await turn("Send 5 USDC to Ada")).preview,null);
  for (const prompt of ["Send Ada","5 EURC","I meant USDC","Change the recipient to Grace"]) await turn(prompt);
  await render().loadConversation("chat");
  const edited = await turn("Arc");
  assert.deepEqual([edited.preview?.asset,edited.preview?.recipient],["USDC",grace]);
  const old = edited.preview!.id;
  await turn("cancel");
  assert.equal(await render().confirmAndSign(old),false);
  await turn("Send Grace");
  await turn("5 EURC");
  failWrite = true;
  await turn("abeg leave am");
  failWrite = false;
  await render().loadConversation("chat");
  assert.equal((await turn("Arc")).preview,null);
  assert.equal((await turn("Make Grace receive 5 USDC on Arc")).preview?.recipient,grace);
  assert.ok(!calls.includes("/v1/auth/email-status"));
  assert.match((await turn("How much did I spend yesterday?")).messages.at(-1)!.content,/8 EURC/);
  assert.match((await turn("I didn't get my OTP")).messages.at(-1)!.content,/couldn't check email delivery/);
  assert.match((await turn("tell me something unusual")).messages.at(-1)!.content,/temporarily unavailable/);
  const proposal = await turn("Please get 5 EURC directly to Grace on Arc");
  assert.equal(proposal.preview,null);
  assert.equal((await turn("preview that")).preview?.recipient,grace);
  assert.equal((await turn("preview that")).preview,null);
  quota = true;
  assert.match((await turn("tell me something unusual")).messages.at(-1)!.content,/request limit/);
  const base = await turn("Send 5 USDC to the previous recipient on Base");
  assert.equal(base.preview?.network, "Base Sepolia");
  base.completeExecution(undefined, "fixture-pending", { outcome:"pending" });
  assert.equal(render().txCards[0].network,"Base Sepolia");
  const failed = await turn("Send 5 USDC to the previous recipient on Base");
  failed.failExecution("fixture-other", "Offline failure");
  assert.equal(render().txCards[0].network,"Base Sepolia");
  const valid = await turn("send 5 USDC to Grace on Arc");
  const confirmations = await Promise.all([valid.confirmAndSign(valid.preview!.id), valid.confirmAndSign(valid.preview!.id)]);
  assert.equal(confirmations.filter(Boolean).length, 1);
  valid.failExecution("fixture-failure", "Offline failure");
  await turn("How much did I spend yesterday?");
  assert.equal((await turn("retry the failed payment")).preview,null);
  const fresh = await turn("send 5 USDC to Grace on Arc");
  const now = Date.now();
  const clock = t.mock.method(Date, "now", () => now + 86400000);
  assert.equal(await fresh.confirmAndSign(fresh.preview!.id),false);
  assert.equal((await turn("make it 10")).preview,null);
  clock.mock.restore();
  assert.ok(!calls.some(path => /execute|approve|submit|remit|confirm/.test(path)));
});

test("a resolved batch uses the reviewed wallet and never drops duplicated amounts", () => {
  const wallet = "0x" + "a".repeat(40);
  const entry = { name: "ada@example.com", amount: "5", identityType: "email" as const, displayAddress: wallet };
  const plan = { batch: [entry], recipient: "Ada", amount: "5" };
  const targets = buildRemitTargets(plan);
  assert.ok(targets.ok);
  assert.deepEqual(targets.targets[0].payload, { type: "wallet", value: wallet });
  assert.equal(buildRemitTargets({ ...plan, batch: [entry, { ...entry, name:"john@example.com", amount:"2" }] }).ok,false);
  assert.equal(resolveRemitPayload(wallet+"1"),null);
  assert.equal(resolveRemitPayload("send to " + wallet),null);
});
