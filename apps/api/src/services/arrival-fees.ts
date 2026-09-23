import { formatUnits, parseUnits } from "viem";

export type ArrivalFee = { type: "absolute"; config: { gasLimit: string; maxFee: string; priorityFee: string } } |
  { type: "gas"; config: { gasLimit: string; gasPrice: string } };

/** Circle's transaction API expresses prices in gwei, and gasLimit in gas units. */
export function lockArrivalFee(estimate: { gasLimit?: string; maxFee?: string; priorityFee?: string; gasPrice?: string }) {
  const decimal = (value: unknown): value is string => typeof value === "string" && /^\d+(?:\.\d{1,9})?$/.test(value);
  if (!estimate.gasLimit || !/^\d+$/.test(estimate.gasLimit) || BigInt(estimate.gasLimit) <= 0n) throw new Error("ARRIVAL_FEE_UNAVAILABLE");
  let fee: ArrivalFee;
  if (decimal(estimate.maxFee) && decimal(estimate.priorityFee)) {
    if (parseUnits(estimate.priorityFee, 9) > parseUnits(estimate.maxFee, 9)) throw new Error("ARRIVAL_FEE_UNAVAILABLE");
    fee = { type: "absolute", config: { gasLimit: estimate.gasLimit, maxFee: estimate.maxFee, priorityFee: estimate.priorityFee } };
  } else if (decimal(estimate.gasPrice)) {
    fee = { type: "gas", config: { gasLimit: estimate.gasLimit, gasPrice: estimate.gasPrice } };
  } else throw new Error("ARRIVAL_FEE_UNAVAILABLE");
  const price = fee.type === "absolute" ? fee.config.maxFee : fee.config.gasPrice;
  const ceilingWei = BigInt(fee.config.gasLimit) * parseUnits(price, 9);
  if (ceilingWei <= 0n) throw new Error("ARRIVAL_FEE_UNAVAILABLE");
  return { fee, ceilingWei, executionGasCeiling: formatUnits(ceilingWei, 18) };
}
