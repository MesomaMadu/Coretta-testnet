import assert from "node:assert/strict";
import test from "node:test";
import { chartHelp, parseChart } from "../apps/landing/src/lib/agent/token-chart";
import { chartMatches, chartPoints, chartRequest } from "../apps/api/src/services/token-chart";
import { pricePreference, parsePrice, priceAnswer, unavailablePrice } from "../apps/landing/src/lib/agent/token-price";
import { priceRequest, spotPrice } from "../apps/api/src/services/token-chart";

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
