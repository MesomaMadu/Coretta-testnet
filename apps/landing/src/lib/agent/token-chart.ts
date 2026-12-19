export type ChartQuery = { token: string; days: 1 | 7 | 30 | 90 };
const periods = {
  "24h":1, "24hours":1, "1d":1, "1day":1, day:1, today:1,
  "7d":7, "7days":7, week:7, "1w":7, "1week":7,
  "30d":30, "30days":30, month:30, "1m":30, "1month":30,
  "90d":90, "90days":90, "3months":90, "3m":90,
} as const;
export const chartHelp = "Name one token and a range, for example “Show the SOL chart for 7 days”. I can show USD prices for 24 hours, 7, 30 or 90 days.";

export function parseChart(text:string): ChartQuery | string | null {
  if (!/\b(?:charts?|graphs?|plot|price history|price trend|price action)\b/i.test(text)) return null;
  const prose = text.replace(/[\w.+-]+@[\w.-]+\.\w+|@[\w.-]+/g, " ");
  if (!/\b(?:charts?|graphs?|plot|price history|price trend|price action)\b/i.test(prose)) return null;
  const command = prose.trim().replace(/^(?:please )?send me (?=(?:the |a )?(?:live )?(?:price )?(?:chart|graph)\b)/i, "");
  if (/\b(?:send|pay|swap|transfer|bridge|supply|buy|sell|withdraw|approve|deposit)\b/i.test(command)) {
    if (!/\b(?:show|display|view|plot|and|then|charts?|graphs?)\b/i.test(command)) return null;
    return "Ask for a price chart separately from a payment. No payment was prepared.";
  }
  if (/@|https?:|0x[a-f0-9]{6,}|\b(?:my|wallet|transactions?|activity|earnings?|balances?|volume|apy|spending|portfolio)\b/i.test(text)) return null;
  const ranges: ChartQuery["days"][] = [];
  const token = text.toLowerCase().replace(/['’]s\b/g,"")
    .replace(/\bseven(?=[ -]days?\b)/g,"7")
    .replace(/\bthirty(?=[ -]days?\b)/g,"30")
    .replace(/\bninety(?=[ -]days?\b)/g,"90")
    .replace(/\btwenty[ -]four(?=[ -]hours?\b)/g,"24")
    .replace(/\busd[ -]coin\b/g,"usdc").replace(/\beuro[ -]coin\b/g,"eurc")
    .replace(/\b(?:24[ -]?(?:hours?|h)|(?:1|7|30|90)[ -]?(?:days?|d)|(?:1[ -]?)?(?:week|month|day)|3[ -]?months|1w|today)\b/g, value => {
    const key = value.replace(/[ -]/g,"").replace(/^24hour$/,"24hours").replace(/^(7|30|90)day$/,"$1days") as keyof typeof periods;
    if (!Object.hasOwn(periods,key)) return value;
    ranges.push(periods[key]);
    return " ";
  }).replace(/\b(?:damian|please|abeg|can|could|would|you|i|want|see|to|show|me|send|check|give|pull|up|get|draw|display|view|open|the|a|an|live|current|historical|price|prices|market|token|coin|coingecko|charts?|graphs?|plot|history|trend|action|of|for|over|last|past|in|usd|on|from|this|now|vs|against)\b/g," ")
    .replace(/[?!.,$]/g," ").trim().replace(/\s+/g," ");
  if (!/^[a-z0-9][a-z0-9-]*(?: [a-z0-9-]+){0,3}$/.test(token) || token.length > 48 ||
      /\b(?:and|or|versus|days?|hours?|months?|years?|weeks?|\d+[hdwmy]|eur|ngn|gbp|cad|aud|jpy)\b/.test(token) || ranges.length > 1) return chartHelp;
  return {token, days:ranges[0] ?? 1};
}

export function chartCaption({token,days}:ChartQuery) {
  return token.toUpperCase() + " price chart in USD · " + (days === 1 ? "24 hours" : days + " days");
}
