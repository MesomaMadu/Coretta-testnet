import assert from "node:assert/strict";
import test from "node:test";
import { chartHelp, parseChart } from "../apps/landing/src/lib/agent/token-chart";
import { chartMatches, chartPoints, chartRequest } from "../apps/api/src/services/token-chart";
import { pricePreference, parsePrice, priceAnswer, unavailablePrice } from "../apps/landing/src/lib/agent/token-price";
import { priceRequest, spotPrice, spellingChoices, tokenPrice, tokenChart } from "../apps/api/src/services/token-chart";

test("a typo gets suggestions only, followed by an explicit price or chart choice", async t=>{
  const eth={id:"ethereum",symbol:"ETH",name:"Ethereum"};
  const uni={id:"uniswap",symbol:"UNI",name:"Uniswap"};
  const now=Date.now();
  const requests:string[]=[];
  t.mock.method(globalThis,"fetch",async (url:string)=>{
    requests.push(url);
    if (url.endsWith("/coins/list")) return Response.json([eth,uni,{id:"../bad",symbol:"BAD",name:"Unisswap"}]);
    if (url.includes("search?")) return Response.json({coins:url.endsWith("=uniswap") ? [uni] : []});
    if (url.includes("simple/price?")) return Response.json({ethereum:{usd:2000,last_updated_at:Math.floor(now/1000)}});
    if (url.includes("coins/uniswap/market_chart?")) return Response.json({prices:[[now-30000,4],[now,5]]});
    throw new Error("Unexpected market request");
  });
  const q=priceRequest.parse(parsePrice("what's the price of ethereun now?"));
  const answer=priceAnswer(q,await tokenPrice(q),now);
  assert.match(answer.text,/Did you mean Ethereum \(ETH\)/);
  assert.ok(answer.context?.suggested);
  assert.equal(answer.context.id,undefined);
  assert.match(String(parsePrice("no",answer.context,now)),/Which token/);
  assert.equal(parsePrice("yes",answer.context,now+600000),null);
  assert.equal(parsePrice("send 2 USDC to Alex",answer.context,now),null);
  assert.equal(parsePrice("cancel payment",answer.context,now),null);
  const chart=await tokenChart({token:"unisswap",days:7});
  assert.ok("choices" in chart);
  assert.deepEqual(chart.choices,[uni]);
  assert.ok(!requests.some(s=>s.includes("simple/price") || s.includes("market_chart")));
  for(const reply of ["yes","Yes, please","1","ETH","Ethereum"])
    assert.deepEqual(parsePrice(reply,answer.context,now),{token:"ethereum",id:"ethereum"});
  const confirmed=priceRequest.parse(parsePrice("yes",answer.context,now));
  const quote=priceAnswer(confirmed,await tokenPrice(confirmed),now);
  assert.equal(quote.context?.id,"ethereum");
  const history=await tokenChart({token:uni.id,id:uni.id,days:7});
  assert.ok("prices" in history && history.coin.id===uni.id && history.days===7);
});

test("spelling across tokens preserves exact hits, ambiguous choices and unrelated misses",()=>{
  const coins=["Bitcoin","Cardano","Dogecoin","Solana","Uniswap","Shiba Inu","Ethereum","Etherex"]
    .map(name=>({name,id:name.toLowerCase().replace(" ","-"),symbol:name.slice(0,3)}));
  for(const [query,id] of [["bitcion","bitcoin"],["cardno","cardano"],["dogecion","dogecoin"],["solnaa","solana"],
    ["unisswap","uniswap"],["shbia inu","shiba-inu"],["ethereun","ethereum"]]){
    const matches=spellingChoices(query,coins);
    assert.equal(matches.suggested,true);
    assert.deepEqual(matches.choices.map(c=>c.id),[id]);
  }
  const exact={id:"different",symbol:"BITCION",name:"Another token"};
  assert.deepEqual(spellingChoices("bitcion",[...coins,exact]).choices,[exact]);
  for(const query of ["et","xyzzzzzz","bbc"]) assert.deepEqual(spellingChoices(query,coins).choices,[]);
  const multi=priceAnswer({token:"etherem"},spellingChoices("etherem",coins));
  assert.equal(multi.context?.choices?.length,2);
  assert.equal(typeof parsePrice("yes",multi.context),"string");
  assert.deepEqual(parsePrice("second",multi.context),{token:"etherex",id:"etherex"});
  assert.doesNotMatch(priceAnswer({token:"xyzzzzzz"},{choices:[],more:false}).text,/bitcoin/i);
});

test("casual price follow-ups preserve ticker choices across conversation openers",()=>{
  const prior={token:"ethereum",id:"ethereum",updated:Date.now(),hideChart:true};
  for (const intro of ["Nice. ","cool, ","thanks! ","OK. So ","Great! ","Thanks Damian, ","Alright ","Got it. ","Oh, ",""]) {
    for (const ask of ["what about ","how about ","and what about ","what of ","and "]) {
      for (const coin of ["GRASS","$GRASS","ONDO","1INCH","JUP","HYPE","WIF","TAO","RAY","ENA"]) {
        const prompt=intro+ask+coin+"?";
        const pref=pricePreference(prompt,prior);
        const expected={token:coin.replace("$","").toLowerCase()};
        assert.deepEqual(parsePrice(pref.text,prior),expected,prompt);
        assert.deepEqual(parsePrice(prompt),expected,prompt);
      }
    }
  }
  assert.ok(pricePreference("nice. what about GRASS?",prior).hideChart);
  assert.deepEqual(parsePrice("nice. what about grass?",prior),{token:"grass"});
  assert.deepEqual(parsePrice("GRASS?",prior),{token:"grass"});
  for (const text of ["nice. what about my balance?", "what about my swap?", "how about send 10 USDC to Alice","what about my wallet?","OK","NO","YES","STOP","CANCEL"])
    assert.equal(parsePrice(text,prior),null,text);
});

test("Damian recognizes 200,000 USD quote questions across symbols, names and IDs", () => {
  const tokens = ["Bitcoin","BTC","ETH","ethereum","sol","Solana","USDC","USD Coin","tether","EURC",
    "dogecoin","XRP","LINK","chainlink","POL","ADA","Arbitrum","dogwifhat","Pepe","Bonk",
    "Shiba Inu","1inch","Wrapped Bitcoin","bitcoin-cash","staked-ether","Avalanche","TON","NEAR","Aptos","SUI",
    "Aave","Uniswap","PancakeSwap","Render","Quant","Hedera","Worldcoin","Filecoin","Litecoin","TRX",
    "Stellar","BNB","DAI","Cardano","DOT","BCH","Jupiter","Raydium","Cosmos Hub","GALA"];
  let checked=0;
  for (const lead of ["","please ","Damian, ","Hey Damian, ","abeg "])
    for (const question of ["what's the price of %","what is the price of %","what’s % worth","how much is %","how much does % cost",
      "show me the price of %","give me the price of %","tell me the current price of %","check the price of %","what is % trading at",
      "what's % going for","what's %'s price","what's the value of %","price of %","% price",
      "price for %","can you check the price of %","what's the latest price for %","could you show me the price of %","what is the spot price of %"])
      for (const coin of tokens) for (const prefix of ["","$"])
        for (const suffix of [""," today"," now"," right now"," at the moment"," in USD"," in dollars"," currently"," please"," on CoinGecko"])
          for (const end of ["","?"]) {
            const prompt=lead+question.replace("%",prefix+coin)+suffix+end;
            assert.deepEqual(parsePrice(prompt),{token:coin.toLowerCase()},prompt);
            checked++;
          }
  assert.equal(checked,200000);
});

test("price lookup is scoped to a recent topic, never treats a transfer as a price and rejects stale prices", () => {
  const now=1800000000000;
  const first={token:"bitcoin",id:"bitcoin",updated:now};
  assert.deepEqual(parsePrice("what's the price of bitcoin today?"),{token:"bitcoin"});
  assert.deepEqual(parsePrice("what about ETH?",first,now),{token:"eth"});
  assert.deepEqual(parsePrice("How much is it worth?",first,now),{token:"bitcoin",id:"bitcoin"});
  assert.equal(parsePrice("what about ETH?",first,now+600000),null);
  for(const text of ["send 2 USDC to price@example.com","what is my wallet balance","SOL price chart","how much is in my wallet","how much is the gas fee","check my Coretta Guard settings","what is the APY for Coretta Earn"])
    assert.equal(parsePrice(text,first,now),null,text);
  for(const text of ["BTC price and send 1 USDC to Bob","price of ETH or BTC","how much is BTC in NGN","what will BTC be worth tomorrow?"])
    assert.equal(typeof parsePrice(text),"string",text);
  for(const token of ["1INCH","Shiba Inu","dogwifhat","staked-ether","币安币"]) assert.ok(priceRequest.safeParse({token}).success);
  assert.ok(!priceRequest.safeParse({token:"btc",amount:3}).success);
  const coin={id:"bitcoin",symbol:"btc",name:"Bitcoin"};
  const result=priceAnswer({token:"abc"},{choices:[{...coin,id:"alpha"},{...coin,id:"beta"}],more:false},now);
  assert.deepEqual(parsePrice("the second one",result.context,now),{token:"abc",id:"beta"});
  assert.equal(typeof parsePrice("3",result.context,now),"string");
  const price=spotPrice({bitcoin:{usd:123.45,last_updated_at:now/1000}},"bitcoin",now);
  const reply=priceAnswer(first,{coin,...price},now);
  assert.match(reply.text,/Bitcoin .*123\.45 USD/);
  assert.match(reply.text,/CoinGecko/);
  assert.equal(priceAnswer(first,{coin,...price},now+300001).text,unavailablePrice);
  for(const row of [{usd:1,last_updated_at:now/1000-301},{usd:1,last_updated_at:now/1000+31},{usd:0,last_updated_at:now/1000}])
    assert.throws(()=>spotPrice({bitcoin:row},"bitcoin",now));
});

test("price chart prompts preserve symbol and time frame", () => {
  for (const [prompt,token,days] of [
    ["Damian, show me the SOL chart for 7 days","sol",7],
    ["BTC live chart","btc",1],
    ["ETH price history over the past month","eth",30],
    ["plot $USDC for 90 days","usdc",90],
    ["Can I see the graph of Polygon for 24h?","polygon",1],
    ["show the price chart for dogwifhat","dogwifhat",1],
    ["Show me a 7-day chart of USD Coin","usdc",7],
    ["Show me a seven-day chart of USD Coin","usdc",7],
    ["Graph SOL over the last twenty-four hours","sol",1],
    ["ETH chart over ninety days","eth",90],
    ["BTC chart for thirty days","btc",30],
  ]) assert.deepEqual(parseChart(String(prompt)),{token,days});
  for (const prompt of ["chart","show SOL and BTC charts","ETH chart 2 days"]) assert.equal(parseChart(prompt),chartHelp);
  for (const prompt of ["show my wallet balance","send 10 usdc to chart@example.com","swap 5 EURC to USDC","bridge 1 USDC from Base to Arc"]) assert.equal(parseChart(prompt),null);
  assert.match(String(parseChart("show SOL chart and send 5 USDC")),/separately/);
});

test("CoinGecko matches are exact, distinct and scoped to the query", () => {
  const first = {id:"coin-one",name:"Coin One",symbol:"XYZ"};
  const second = {id:"coin-two",name:"Coin Two",symbol:"xyz"};
  assert.deepEqual(chartMatches("XYZ",{coins:[first,second,first,{...first,id:"../bad"},{...first,id:"other",symbol:"XYZZ"}]}),[first,second]);
  for (const token of ["../bad","name@example.com","", "a".repeat(49)]) assert.equal(chartRequest.safeParse({token,days:1}).success,false);
  assert.equal(chartRequest.safeParse({token:"sol",days:900}).success,false);
});

test("CoinGecko chart rejects stale, future, unsafe and unordered points", () => {
  const now = Date.now();
  const points = [[now-100000,1.01],[now,1]];
  assert.deepEqual(chartPoints({prices:points},1,now),points);
  for (const prices of [[],points.slice().reverse(),[[now,1],[now,1]],[[now-1,1],[now,0]],[[now-1,1],[now,Infinity]],
    [[now-1,1],[now+60000,1]],[[now-9000000,1],[now-7000000,1]]]) assert.throws(()=>chartPoints({prices},1,now));
});
test("price questions default to charts and respect opt-outs and follow-ups",()=>{
  for (const q of ["what's the price of BTC?", "what about ETH?", "show the chart for BTC."])
    assert.equal(pricePreference(q).hideChart,false,q);
  for (const q of ["BTC price only","just the price of BTC","what's the price of BTC, no chart?","BTC price without a graph","price of btc, don't show me a chart","price of BTC, text only"]) {
    const p=pricePreference(q);
    assert.equal(p.hideChart,true,q);
    assert.deepEqual(parsePrice(p.text),{token:"btc"},q);
  }
  const prior={token:"btc",updated:Date.now(),hideChart:true};
  assert.ok(pricePreference("what about ETH?",prior).hideChart);
  assert.ok(!pricePreference("show me the ETH chart",prior).hideChart);
});
