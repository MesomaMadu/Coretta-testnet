import { createPublicClient, erc20Abi, fallback, formatUnits, http, parseAbi, parseEventLogs, type Address, type Hex } from "viem";
import { sepolia } from "viem/chains";
import { paymentError } from "./payment-guard.js";

// Aave DAO address book, AaveV3Sepolia. This reserve uses Aave's mock USDC.
export const pool = "0x6Ae43d3271ff6888e7Fc43Fd7321a503ff738951";
export const token = "0x94a9D9AC8a22534E3FaCa9F4e7F2E2cf85d5E4C8";
const receiptToken = "0x16dA4541aD1807f4443d92D26044C1147406EB80";
const providers = Array.from(new Set([
  process.env.EARN_SEPOLIA_RPC_URL?.trim(),
  "https://sepolia.drpc.org", "https://ethereum-sepolia-rpc.publicnode.com",
].filter((url): url is string => Boolean(url && url.startsWith("https://")))));
const transport = (url: string) => http(url, { timeout: 9500, retryCount: 0 });
const client = createPublicClient({chain:sepolia,transport:fallback(providers.map(transport),{retryCount:0})});
const abi = parseAbi([
  "function getReserveData(address asset) view returns (uint256 configuration,uint128 liquidityIndex,uint128 currentLiquidityRate,uint128 variableBorrowIndex,uint128 currentVariableBorrowRate,uint128 currentStableBorrowRate,uint40 lastUpdateTimestamp,uint16 id,address aTokenAddress,address stableDebtTokenAddress,address variableDebtTokenAddress,address interestRateStrategyAddress,uint128 accruedToTreasury,uint128 unbacked,uint128 isolationModeTotalDebt)",
  "function getUserAccountData(address user) view returns (uint256,uint256,uint256,uint256,uint256,uint256)",
  "event Supply(address indexed reserve,address user,address indexed onBehalfOf,uint256 amount,uint16 indexed referralCode)",
  "event Withdraw(address indexed reserve,address indexed user,address indexed to,uint256 amount)",
]);
export type EarnAction = "approve" | "supply" | "withdraw" | "revoke";
export function annualYield(rate: bigint) {
  const seconds = 31_536_000;
  const result = 100 * Math.expm1(seconds * Math.log1p(Number(rate) / 1e27 / seconds));
  return Number.isFinite(result) && result < 1e9 ? result.toFixed(2) : null;
}
export function readMarket(owner: Address) {
  // Each candidate must verify the complete snapshot on the same provider.
  return Promise.any(providers.map(url => readFromProvider(owner, url)));
}
async function readFromProvider(owner: Address, url: string) {
  const client = createPublicClient({ chain: sepolia, transport: transport(url), batch: {multicall:{batchSize:4096}} });
  const [chainId,blockNumber] = await Promise.all([client.getChainId(),client.getBlockNumber({cacheTime:0})]);
  if (chainId !== sepolia.id) throw new Error("EARN_NETWORK");
  const balance = (address: Address, wallet: Address) => client.readContract({
    address, abi: erc20Abi, functionName: "balanceOf", args: [wallet], blockNumber,
  });
  const [reserve, account, available, supplied, liquidity, allowance, gas, decimals] = await Promise.all([
    client.readContract({ address: pool, abi, functionName: "getReserveData", args: [token], blockNumber }),
    client.readContract({ address: pool, abi, functionName: "getUserAccountData", args: [owner], blockNumber }),
    balance(token, owner), balance(receiptToken, owner), balance(token, receiptToken),
    client.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [owner, pool], blockNumber }),
    client.getBalance({ address: owner, blockNumber }),
    client.readContract({ address: token, abi: erc20Abi, functionName: "decimals", blockNumber }),
  ]);
  if (decimals !== 6 || reserve[8].toLowerCase() !== receiptToken.toLowerCase()) throw new Error("EARN_RESERVE");
  const flag = (bit: bigint) => Boolean(reserve[0] & (1n << bit));
  const active = flag(56n) && !flag(60n) && account[1] === 0n;
  return { available, supplied, liquidity, allowance, gas, apy: annualYield(reserve[2]),
    canSupply: active && !flag(57n), canWithdraw: active, block: blockNumber.toString() };
}
export function displayMarket(market: Awaited<ReturnType<typeof readMarket>>, owner: Address) {
  const { available, supplied, liquidity, allowance, gas, ...state } = market;
  return { ...state, owner, token, pool, available: formatUnits(available, 6), supplied: formatUnits(supplied, 6),
    liquidity: formatUnits(liquidity, 6), allowance: formatUnits(allowance, 6), gas: formatUnits(gas, 18) };
}
export function earnCall(action: EarnAction, amount: bigint, owner: Address, market: Awaited<ReturnType<typeof readMarket>>) {
  const reject = (message: string): never => { throw paymentError("EARN_REVIEW_REQUIRED", message); };
  if (amount <= 0n || amount > 100_000_000n) reject("Use between 0.000001 and 100 test USDC.");
  const units = amount.toString();
  if (action === "withdraw") {
    if (!market.canWithdraw || amount > market.supplied || amount > market.liquidity) reject("Check your supplied balance and available pool liquidity.");
    return { contractAddress: pool, abiFunctionSignature: "withdraw(address,uint256,address)", abiParameters: [token, units, owner] };
  }
  if (action === "revoke") {
    if (amount !== market.allowance) reject("Refresh the current allowance before revoking.");
    return { contractAddress: token, abiFunctionSignature: "approve(address,uint256)", abiParameters: [pool, "0"] };
  }
  if (!market.canSupply || market.apy === null || amount > market.available) reject("Check market availability and your Aave test USDC balance.");
  if (action === "approve" && market.allowance === 0n) {
    return { contractAddress: token, abiFunctionSignature: "approve(address,uint256)", abiParameters: [pool, units] };
  }
  if (action !== "supply" || market.allowance !== amount) reject("Approve the exact amount first. Revoke a different allowance before starting over.");
  return { contractAddress: pool, abiFunctionSignature: "supply(address,uint256,address,uint16)", abiParameters: [token, units, owner, "0"] };
}

export async function verifiedEarnReceipt(hash: Hex, kind: string, owner: string, amount: bigint) {
  const receipt = await client.getTransactionReceipt({ hash });
  if (receipt.status !== "success") return false;
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  if (kind === "earn-approve" || kind === "earn-revoke") {
    return parseEventLogs({ abi: erc20Abi, eventName: "Approval", logs: receipt.logs }).some(({ address, args }) =>
      same(address, token) && same(args.owner, owner) && same(args.spender, pool) && args.value === (kind === "earn-revoke" ? 0n : amount));
  }
  return parseEventLogs({ abi, logs: receipt.logs }).some(({ address, eventName, args }) =>
    same(address, pool) && same(args.reserve, token) && same(args.user, owner) && args.amount === amount &&
    (eventName === "Supply" ? kind === "earn-supply" && same(args.onBehalfOf, owner) : kind === "earn-withdraw" && same(args.to, owner)));
}
