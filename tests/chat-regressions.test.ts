import test from "node:test";
import assert from "node:assert/strict";
import { externalRecipientSaveCandidate } from "../apps/landing/src/lib/agent/recipient-save";
import {
  formatDamianWalletSummary,
  isDamianBalanceQuestion,
  balanceChainName,
  summarizeVerifiedUsdc,
  type DamianAccountBalance,
  type DamianChainBalances,
} from "../apps/landing/src/lib/agent/balance-summary";
import { BOUND_MAIN_WALLET, BOUND_SMART_WALLET } from "../apps/landing/src/lib/agent/wallet-recipient";
import { answerDamianProductQuestion, isDamianRouteQuestion } from "../apps/landing/src/lib/agent/capabilities";

const smart = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const linked = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const external = "0xcccccccccccccccccccccccccccccccccccccccc";
const bindings = { smartWalletAddress: smart, boundPrimaryWallet: linked };

test("save prompts exclude self bridges, swaps, bound and connected wallets", () => {
  for (const recipient of [smart, `0x${"A".repeat(40)}`, linked, BOUND_SMART_WALLET, BOUND_MAIN_WALLET]) {
    assert.equal(externalRecipientSaveCandidate({ action: "bridgeUSDC", recipient, destinationChain: "Arc_Testnet" }, bindings), null);
  }
  for (const action of ["swapUSDCtoEURC", "swapEURCtoUSDC"] as const) {
    assert.equal(externalRecipientSaveCandidate({ action, recipient: external }, bindings), null);
  }
  assert.equal(externalRecipientSaveCandidate({ action: "sendUSDC", recipient: external }, bindings, external), null);
  assert.equal(externalRecipientSaveCandidate({ action: "sendUSDC", recipient: external }, {}), null);
});

test("external recipients can be offered after resolution, without guessing addresses or networks", () => {
  for (const action of ["sendUSDC", "sendEURC", "swapAndSend", "bridgeUSDC", "swapAndBridge"] as const) {
    assert.equal(externalRecipientSaveCandidate({ action, recipient: external, destinationChain: "Arc_Testnet" }, bindings), external);
  }
  for (const recipient of ["@alice", "alice@example.com", "Alice", "0xabc"]) {
    assert.equal(externalRecipientSaveCandidate({ action: "sendUSDC", recipient }, bindings), null);
  }
  assert.equal(externalRecipientSaveCandidate({ action: "bridgeUSDC", recipient: external, destinationChain: "Base_Sepolia" }, bindings), null);
  assert.equal(externalRecipientSaveCandidate({ action: "bridgeUSDC", recipient: external, batch: [{ name: external, amount: "1", identityType: "address" }] }, bindings), null);
});

const account: DamianAccountBalance = {
  walletAddress: smart,
  balanceUsdc: "10.000001",
  balanceEurc: "3.25",
  balanceStatus: "ready",
  balanceUpdatedAt: "2026-09-05T11:00:00.000Z",
};
const snapshot: DamianChainBalances = {
  walletAddress: smart,
  token: "USDC",
  updatedAt: "2026-09-05T10:59:50.000Z",
  chains: [
    { id: "Arc_Testnet", label: "Arc Testnet", chainId: 5042002, balance: "10.000001", status: "ready" },
    { id: "Base_Sepolia", label: "Base Sepolia", chainId: 84532, balance: "2.000002", status: "ready" },
    { id: "Ethereum_Sepolia", label: "Ethereum Sepolia", chainId: 11155111, balance: "0", status: "ready" },
  ],
};

test("balance questions include plural and smart-wallet wording", () => {
  for (const prompt of ["show my balances", "check my CCTP chain balances", "what is my smart wallet balance?", "how much USDC do I have?", "wallet summary", "show me my wallet"]) {
    assert.equal(isDamianBalanceQuestion(prompt), true, prompt);
  }
  for (const prompt of ["my smart wallet address", "split 20 USDC on Base in half to Avalanche and Ethereum"]) {
    assert.equal(isDamianBalanceQuestion(prompt), false, prompt);
  }
  for (const prompt of ["show my CCTP supported chain balances", "check my CCTP chain balance", "balances on supported networks"]) {
    assert.equal(isDamianBalanceQuestion(prompt), true, prompt);
    assert.equal(isDamianRouteQuestion(prompt), false, prompt);
    assert.equal(answerDamianProductQuestion(prompt), null, prompt);
  }
});

test("balance replies use plain names, retain zero reads, and count Arc USDC exactly once", () => {
  const text = formatDamianWalletSummary(account, snapshot);
  assert.match(text, /EURC: 3\.25/);
  assert.match(text, /Base: 2\.000002 USDC/);
  assert.match(text, /Ethereum: 0 USDC/);
  assert.match(text, /Total USDC: 12\.000003 USDC/);
  assert.match(text, /Verified balances: 3 of 3 chains/);
  assert.doesNotMatch(text, /testnet|sepolia|chain \d|balance check|2026-09-/i);
  assert.equal((text.match(/^Arc$/gm) ?? []).length, 1);
});

test("partial or failed balance reads never masquerade as zero or a complete total", () => {
  const partial = { ...snapshot, chains: snapshot.chains.map((chain) => chain.id === "Ethereum_Sepolia" ? { ...chain, status: "unavailable" as const, balance: null } : chain) };
  const text = formatDamianWalletSummary(account, partial);
  assert.match(text, /Ethereum: Unavailable/);
  assert.match(text, /Known USDC subtotal: 12\.000003 USDC/);
  assert.doesNotMatch(text, /Total USDC:/);
  const failedAccount = { ...account, balanceStatus: "unavailable" as const, balanceUsdc: "0", balanceEurc: "0" };
  const failed = { ...snapshot, chains: snapshot.chains.map((chain) => ({ ...chain, status: "unavailable" as const, balance: null })) };
  const failedText = formatDamianWalletSummary(failedAccount, failed);
  assert.match(failedText, /USDC total: unavailable/);
  assert.match(failedText, /EURC: Unavailable/);
  assert.doesNotMatch(failedText, /: 0 USDC|USDC: 0|EURC: 0/);
  // Another verified Arc read can recover USDC independently of the EURC read.
  assert.match(formatDamianWalletSummary(failedAccount, snapshot), /USDC: 10\.000001/);
});

test("missing or wrong-account chain snapshots leave the verified Arc balance intact", () => {
  for (const missing of [null, { ...snapshot, walletAddress: external }]) {
    const text = formatDamianWalletSummary(account, missing);
    assert.match(text, /USDC: 10\.000001/);
    assert.match(text, /EURC: 3\.25/);
    assert.match(text, /Cross-chain balances are unavailable/);
    assert.match(text, /Known USDC subtotal: 10\.000001 USDC/);
    assert.doesNotMatch(text, /Base:/);
  }
});

test("newly verified chains update both shared dashboard totals and chat totals", () => {
  const partial = { ...snapshot, chains: snapshot.chains.map((chain) => chain.id === "Base_Sepolia" ? { ...chain, status: "unavailable" as const, balance: "900" } : chain) };
  assert.deepEqual(summarizeVerifiedUsdc(partial.chains), { total: "10.000001", readyCount: 2, chainCount: 3, complete: false });
  assert.match(formatDamianWalletSummary(account, partial), /Known USDC subtotal: 10\.000001 USDC/);
  assert.deepEqual(summarizeVerifiedUsdc(snapshot.chains), { total: "12.000003", readyCount: 3, chainCount: 3, complete: true });
  assert.match(formatDamianWalletSummary(account, snapshot), /Total USDC: 12\.000003 USDC/);
});

test("invalid reads and duplicate rows cannot inflate a verified total", () => {
  for (const invalid of ["NaN", "-1", "Infinity", "1.0000001", "2 USDC", ""]) {
    const chains = [...snapshot.chains, snapshot.chains[0], { ...snapshot.chains[1], balance: invalid }];
    assert.deepEqual(summarizeVerifiedUsdc(chains), { total: "10.000001", readyCount: 2, chainCount: 3, complete: false });
  }
  assert.deepEqual(summarizeVerifiedUsdc([]), { total: null, readyCount: 0, chainCount: 0, complete: false });
});

test("a newer verified Arc snapshot replaces the older account balance without double counting", () => {
  const fresh = { ...snapshot, updatedAt: "2026-09-05T11:01:00.000Z", chains: snapshot.chains.map((chain) => chain.id === "Arc_Testnet" ? { ...chain, balance: "5" } : chain) };
  const text = formatDamianWalletSummary(account, fresh);
  assert.match(text, /USDC: 5/);
  assert.match(text, /Total USDC: 7\.000002 USDC/);
});

test("balance labels remove network suffixes without changing the chain catalogue", () => {
  for (const [label, expected] of [["Avalanche Fuji", "Avalanche"], ["Polygon Amoy", "Polygon"], ["Morph Hoodi Testnet", "Morph"], ["Pharos Atlantic Testnet", "Pharos"], ["XDC Apothem", "XDC"], ["OP Sepolia", "Optimism"], ["World Chain Sepolia", "World Chain"], ["Ink Sepolia", "Ink"]]) {
    assert.equal(balanceChainName(label), expected);
  }
  assert.equal(snapshot.chains[0].label, "Arc Testnet");
  assert.equal(balanceChainName("Apothem Network"), "XDC");
});
