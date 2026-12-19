type Coin = {id:string; symbol:string; name:string};
export type PriceResult = {coin:Coin; usd:number; change:number|null; timestamp:number} | {choices:Coin[]; more:boolean; suggested?:boolean};
export type PriceContext = {token:string; id?:string; choices?:Coin[]; updated:number; hideChart?:boolean; suggested?:boolean};
type Query = {token:string; id?:string};
export const priceHelp = "Ask about one token at a time, for example “What’s Bitcoin worth in USD today?”";
export const unavailablePrice = "I couldn’t verify a recent price from CoinGecko. Try again in a minute.";

function priceLead(input:string) {
  return input.trim().replace(/^(?:(?:oh|ah|ok(?:ay)?|nice|cool|great|thanks?(?: damian)?|thank you|awesome|perfect|alright|got it|interesting|wow|sure|hey|damian|please|abeg|well|so|good|sweet|right|i see)(?:[.,!?:;]+ *|\s+))+(?=\S)/i,"");
}

export function pricePreference(input:string, prior?:PriceContext) {
  const stripped = priceLead(input).replace(/\b(?:without (?:a |the )?(?:price )?(?:chart|graph)|no (?:price )?(?:chart|graph)s?|(?:don['’]?t|do not) (?:show|include|open|draw|display)(?: me)? (?:a |the )?(?:price )?(?:chart|graph)|skip (?:the )?(?:chart|graph))\b/gi," ")
    .replace(/\b(?:just|only) (?:give me |show me |tell me )?(?:the )?price\b|\bprice only\b/gi,"price")
    .replace(/\b(?:text only|no visuals?)\b/gi," ").replace(/^[, .]+|[, .]+$/g,"").replace(/,\s*([?!])/g,"$1").trim();
  const text = stripped.replace(/\?[,]?\s+price$/i,"?").replace(/(?:,?\s+price)$/i, match=>/\bprice\b/i.test(stripped.slice(0,-match.length)) ? "" : match);
  const excluded = /\b(?:charts?|graphs?|text only|no visuals?|price only|(?:just|only) (?:give me |show me |tell me )?(?:the )?price)\b/i.test(input);
  const explicitChart = /\b(?:chart|graph)s?\b/i.test(text);
  return {text,hideChart:!explicitChart && (excluded || Boolean(prior?.hideChart && /^(?:what (?:about|of)|how about|and |refresh|again)/i.test(text)))};
}

export function parsePrice(input:string, previous?:PriceContext, now = Date.now()):Query|string|null {
  const prior = previous && now >= previous.updated && now - previous.updated < 10 * 60_000 ? previous : undefined;
  const raw=priceLead(input).replace(/[?!.]+$/g,"").trim().replace(/\s+/g," ");
  const text = raw.toLowerCase().replace(/[’‘]/g,"'").replace(/[?!.]+$/g,"").trim()
    .replace(/\s+/g," ").replace(/^(?:hey[,]? )?(?:damian[,]? )?(?:please |abeg[,]? )?/,"");
  if (prior?.choices) {
    if (prior.suggested) {
      if (/^(?:no|nope|no thanks|not that one|none of (?:them|those))$/.test(text))
        return "Which token did you mean? Send its full name or ask for the price using its CoinGecko ID.";
      const yes=/^(?:yes|yeah|yep|correct|that's right|that's the one|sure)(?:,? please)?$/.test(text);
      if (yes && prior.choices.length!==1) return "Which one? Reply with the number or CoinGecko ID.";
      const matches=prior.choices.filter(c=>[c.id,c.symbol,c.name].some(s=>s.toLowerCase()===text));
      if (matches.length>1) return "More than one token matches. Reply with the number or CoinGecko ID.";
      const chosen=yes ? prior.choices[0] : matches[0];
      if (chosen) return {token:chosen.id,id:chosen.id};
    }
    const selection = /^(?:(?:option|number|the) )?(\d{1,2}|first|second|third|fourth|fifth)(?: one)?$/.exec(text);
    const n = selection ? Number(selection[1]) || ["","first","second","third","fourth","fifth"].indexOf(selection[1]) : 0;
    const match = selection ? prior.choices[n-1] : prior.choices.find(c => c.id === text);
    if (match) return {token:prior.suggested ? match.id : prior.token,id:match.id};
    if (selection) return "Choose one of the listed CoinGecko IDs or ask for the price again.";
  }
  const direct = /^(?:what(?:'s| is) (?:the )?)?price (?:of |for )?coingecko id[: ]+([a-z0-9][a-z0-9-]{0,99})$/.exec(text);
  if (direct) return {token:direct[1],id:direct[1]};
  const prose = text.replace(/[\w.+-]+@[\w.-]+\.\w+|@[\w.-]+/g," ");
  const follow = /^(?:and )?(?:(?:what|how) about|what of|and) (.+)$/.exec(text);
  const ticker = /^(?:\$[a-zA-Z0-9]{2,16}|[A-Z0-9]{2,16})$/;
  const namedTicker=follow && !previous && ticker.test(raw.slice(-follow[1].length)) &&
    !/^(?:it|me|you|us|them|that|this|him|her|now|later|today|please|tomorrow|yes|no|ok|done|thanks|why|who|what|where|when|there|here|\d+)$/i.test(follow[1]);
  const nextTicker=prior && !prior.choices && ticker.test(raw) && !/^(?:yes|no|ok|stop|cancel|help|thanks|hi|hey|nice|cool|why|how|what|when|where|who|got|again|now|refresh|update|it|send|earn|swap|bridge|us|me|you|and|hello|bye|done|good|great|\d+)$/i.test(raw);
  const explicit = /\b(?:prices?|priced|worth|trading (?:at|for)|going for|value of|cost of|quote for)\b/.test(prose);
  const howMuch = /^how much(?:'s| is| does| for) /.test(text);
  if (!explicit && !howMuch && !namedTicker && !nextTicker && !(prior && (follow || /^(?:refresh|again|now|update it)$/.test(text)))) return null;
  if (/\b(?:charts?|graphs?|plot|history|trend|alerts?|peg|depeg|liquidity|pools?|fees?|apy|balance|wallet|my|portfolio|spending|transaction|recipient|coretta|receipt|settings|cancel|smart arrival|gas fees?|payment request)\b/.test(prose)) return null;
  if (/\b(?:send|pay|swap|transfer|bridge|buy|sell|approve|withdraw|deposit|supply|wire|remit|convert|exchange|split|move|give|forward|dispatch|deliver)\b/.test(prose.replace(/^give me /,""))) {
    return explicit ? "Please ask for a price separately from a payment." : null;
  }
  if (/@|https?:|0x[a-f0-9]{6,}/.test(text)) return explicit ? priceHelp : null;
  if (/\b(?:yesterday|tomorrow|future|last|ago|next|predict|prediction|will|forecast|historical|week|month|year)\b/.test(text))
    return "I can check the latest USD price or show a historical chart. Try “Show the BTC chart for 7 days”.";
  if (/\b(?:eur|ngn|gbp|cad|aud|jpy|inr|naira|pounds?|euros?)\b/.test(text)) return "I can check current prices in US dollars. Which token should I look up?";
  const clean = (follow?.[1] ?? text)
    .replace(/^(?:(?:can|could|would) you (?:please )?)?(?:(?:give|tell|show|get|check|look up|find|fetch|pull up)(?: me)? )?/,"")
    .replace(/^(?:what(?:'s| is)|where(?:'s| is)|how much(?:'s| is| does| for)) /,"")
    .replace(/^(?:(?:the|today's|current|latest|live|market|spot|usd(?= price)|coingecko|right now) )+/,"")
    .replace(/^(?:price|cost|quote|value)(?: of| for| on)? /,"")
    .replace(/^(?:one|1) (?=[a-z$])/,"")
    .replace(/(?: +(?:today|now|please|currently|at the moment|right now|as of now|as of today|in usd|in dollars|in us dollars|on coingecko|usd|in the market))+$/,"")
    .replace(/(?:'s)? (?:(?:current|latest|live|market|spot|usd|trading) )*(?:price|priced at|worth|cost|trading at|trading for|going for)$/,"")
    .replace(/^(?:the )?(?:(?:token|coin) called )?\$?/,"").trim();
  if (prior && (/^(?:it|refresh|again|update it|now|price now)$/.test(clean) || /^(?:now|what about now|and now)$/.test(text))) {
    if (prior.choices) return "Which CoinGecko ID from the list do you mean?";
    return {token:prior.token,...(prior.id ? {id:prior.id} : {})};
  }
  if (!explicit && /\b(?:i|have|owe|available|left|receive|spend|there|sent|spent|paid|earned|total|locked|pending|earn|guard|status|help|gas fee)\b/.test(clean)) return null;
  if (!/^[\p{L}\d][\p{L}\d ._'-]{0,99}$/u.test(clean) || /^\d+(?:\.\d+)?(?: |$)/.test(clean) ||
      /\b(?:it|that|and|or|vs|versus|if|then|when|from|this|about|them|they|did|was|can|more|less|do|your|price|prices|worth|for)\b/.test(clean)) return priceHelp;
  return {token:clean};
}

export function priceAnswer(query:Query,data:PriceResult,now = Date.now()):{text:string;context?:PriceContext} {
  if ("choices" in data) {
    if (!data.choices.length) return {text:"I couldn’t match “"+query.token+"” on CoinGecko. Check the spelling or try the full token name, ticker or CoinGecko ID."};
    const choices = data.choices.slice(0,5);
    const context={token:query.token,choices,updated:now,suggested:data.suggested};
    if (data.suggested && choices.length===1) {
      const c=choices[0];
      return {text:"Did you mean "+c.name+" ("+c.symbol.toUpperCase()+")? Reply yes to check the price or no to decline.\nCoinGecko ID · "+c.id,context};
    }
    return {text:(data.suggested ? "I found similar spellings. " : "")+"Which token did you mean? Reply with the number or CoinGecko ID.\n"+
      choices.map((c,i)=>(i+1)+". "+c.name+" ("+c.symbol.toUpperCase()+") · "+c.id).join("\n") +
      (data.more || data.choices.length > 5 ? "\nMore matches exist. Ask using the full CoinGecko ID." : ""),
      context};
  }
  if (!(data.usd > 0) || !Number.isFinite(data.usd) || !Number.isFinite(data.timestamp) ||
      now-data.timestamp > 300000 || data.timestamp>now+30000) return {text:unavailablePrice};
  const price=data.usd.toLocaleString("en-US",data.usd>=1?{minimumFractionDigits:2,maximumFractionDigits:6}:{maximumSignificantDigits:7});
  const change=data.change != null && Number.isFinite(data.change) ? " · "+(data.change>0?"+":"")+data.change.toFixed(2)+"% over 24 hours" : "";
  const stamp=new Date(data.timestamp).toLocaleString("en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"});
  return {text:data.coin.name+" ("+data.coin.symbol.toUpperCase()+") is $"+price+" USD"+change+".\nCoinGecko · "+stamp,
    context:{token:query.token,id:data.coin.id,updated:now}};
}
