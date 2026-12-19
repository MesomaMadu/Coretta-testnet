import { apiFetch, ApiError, getApiToken } from "@/lib/api";
import { z } from "zod";

const decimal = z.string().regex(/^\d+(?:\.\d+)?$/);
const snapshot = z.object({
  block: z.string().regex(/^[1-9]\d*$/),
  available: decimal, supplied: decimal, allowance: decimal, liquidity: decimal, gas: decimal,
  apy: decimal.nullable(), canSupply: z.boolean(), canWithdraw: z.boolean(),
  operation: z.object({ status: z.string(), kind: z.string() }).nullable(),
});

const topics = ["rate", "position", "approval", "supply", "withdraw", "fees", "status"] as const;
export type EarnTopic = typeof topics[number];
export type EarnAnswer = { text: string; topic?: EarnTopic };
const intro = "Coretta Earn supplies Aave test USDC to a lending pool on Ethereum Sepolia. Borrowers pay interest, so the amount supplied can grow. Test tokens have no cash value.";
const risk = "The rate can fall, smart contracts can fail and withdrawals depend on pool liquidity. Aave may enable collateral automatically. Coretta Earn has no borrowing controls.";
const guide = {
  rate: "APY means annual percentage yield. It estimates how much your supply could grow over a year if the rate held. The rate changes as people supply and borrow.",
  position: "Available is the Aave test USDC in your wallet. Supplied is what you currently hold in the pool, including any accrued interest.",
  approval: "An approval lets the pool use a specific amount. It stays active until used or revoked. Review revocation in Earn to remove an unused allowance.",
  supply: "In Earn, enter up to 100 Aave test USDC and review the risks. Approve the exact amount first. After the receipt is verified, refresh and review supply separately.",
  withdraw: "In Earn, enter an amount up to 100 test USDC and choose Review withdrawal. Funds return to your own wallet if the pool has enough liquidity.",
  fees: "Each Earn action needs Sepolia ETH for gas. The review shows the maximum network fee before you confirm.",
  status: "Refresh Earn to check the latest receipt. Wait for verification before trying an action again.",
};

export function earnTopic(input: string, previous?: EarnTopic): EarnTopic | undefined {
  if (/\b(?:receipt|status|pending|stuck|went through|did it work)\b/i.test(input)) return "status";
  if (/\b(?:fee[s]?|gas|eth|network cost)\b/i.test(input)) return "fees";
  if (/\b(?:revoke|revocation|allowance|approv(?:al|e|ed|ing))\b/i.test(input)) return "approval";
  if (/\b(?:withdraw\w*|take out|pull out|cash out|liquidity|get (?:it|my money) back)\b/i.test(input)) return "withdraw";
  if (/\b(?:apy|interest|rate[s]?|yield|returns?|earned|earnings|how much (?:can|will|would|could) i earn)\b/i.test(input)) return "rate";
  if (/\b(?:balance[s]?|position|supplied|deposited|available|how much do i have|holdings)\b/i.test(input)) return "position";
  if (/\b(?:supply|supplying|deposit|top up|put in|start earning|get started)\b/i.test(input)) return "supply";
  if (/^(?:and |so |what about )?(?:mine|my own|how much|right now|now|today|why|how about mine|what about me)[?.! ]*$/i.test(input)) return previous;
}

export async function askEarn(question: string, previous?: EarnTopic, signal?: AbortSignal): Promise<EarnAnswer> {
  const input = question.trim().replace(/\s+/g, " ");
  if (/\b(?:bridge|swap|send|transfer|pay|trade)\b/i.test(input))
    return { text: "Use Chat for payments, swaps and bridges. I can explain Earn here. Your payment and review settings haven't changed." };
  if (/\b(?:borrow(?:ing)?|loans?|leverage)\b/i.test(input))
    return { text: "Coretta Earn doesn't offer loans or borrowing. Supplying makes your test tokens available to borrowers in Aave's pool." };
  if (/\b(?:risk\w*|safe\w*|loss|lose|guarantee\w*|collateral)\b/i.test(input))
    return { text: risk + " Only test tokens are supported here." };
  if (/\b(?:circle|eurc|mainnet|real money|which token|what token|which network|what network|on arc|on base)\b/i.test(input))
    return { text: "This reserve accepts only Aave test USDC on Ethereum Sepolia. Circle USDC, EURC and tokens on other networks won't work. You also need Sepolia ETH for gas." };
  if (/\b(?:confirm|execute|sign|cancel)\b/i.test(input) && !/\b(?:why|how|what)\b/i.test(input))
    return { text: "Use the controls on your Earn preview to confirm or cancel. Asking here won't change the preview." };
  const topic = earnTopic(input, previous);
  if (!topic) return { text: /\b(?:aave|coretta earn|what is earn|how does earn work)\b/i.test(input)
    ? intro + " " + risk
    : "I can help with Earn rates, risks, balances, approvals, withdrawals and receipts. Which one do you mean?" };
  const explain = guide[topic];
  if (/\b(?:earned|earnings|interest (?:have i|so far|earned))\b/i.test(input))
    return { topic, text: "I can check the current supplied balance and APY. The balance alone doesn't tell me how much interest you've earned." };
  if (/^(?:explain |what (?:is|does) (?:an? )?(?:apy|approval|allowance|supply|withdrawal)\b|how (?:do i|does|to) )/i.test(input)
      && !/\b(?:now|today|currently|my|current|right now|latest)\b/i.test(input))
    return { topic, text: explain };
  const session = getApiToken();
  if (!session) return { topic, text: explain + " Sign in to check your position and the current rate." };
  try {
    const data = snapshot.parse(await apiFetch<unknown>("/v1/earn", { signal }));
    if (session !== getApiToken() || signal?.aborted) return { text: "Ask again in your current session." };
    const rate = data.apy === null ? "The current supply APY is unavailable." : "Variable supply APY is " + data.apy + "%.";
    const operation = data.operation;
    const pending = operation && !["FAILED", "COMPLETE"].includes(operation.status);
    const details = {
      rate,
      position: data.available + " available and " + data.supplied + " supplied, in Aave test USDC. " + rate,
      approval: "Your current allowance is " + data.allowance + " Aave test USDC.",
      fees: "Your wallet holds " + data.gas + " Sepolia ETH.",
      supply: data.canSupply ? data.available + " Aave test USDC available. Approved amount is " + data.allowance + "." : "Supply is currently unavailable.",
      withdraw: data.canWithdraw ? "You have " + data.supplied + " supplied. The pool has " + data.liquidity + " available, in Aave test USDC." : "Withdrawals are currently unavailable for this account or reserve.",
      status: !operation ? "No Earn action is recorded." : pending ? "Your last action still needs verification." :
        operation.status === "COMPLETE" ? "Your latest Earn action was verified." : "Your latest Earn action failed.",
    };
    const hint = pending && topic !== "status" ? "An action is pending. Check the receipt before trying again." : explain;
    return { topic, text: details[topic] + " " + hint + "\n\nEthereum Sepolia · Block " + data.block };
  } catch (error) {
    return { topic, text: explain + (error instanceof ApiError && error.status === 401
      ? " Sign in again to check the current figures." : " I couldn't verify the live figures. Please try again shortly.") };
  }
}
