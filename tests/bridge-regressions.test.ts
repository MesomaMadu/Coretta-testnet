import test from "node:test";
import assert from "node:assert/strict";
import { parseUserIntent } from "../apps/landing/src/lib/agent/intent-parser";
import { BOUND_SMART_WALLET } from "../apps/landing/src/lib/agent/wallet-recipient";
import { CCTP_EVM_TESTNET_DESTINATIONS, CCTP_SCA_TESTNET_DESTINATION_IDS } from "@coretta/shared";
import { decimalToMicro } from "../apps/landing/src/lib/agent/multi-send";

test("USDC on Base is the source, with two halves going to the two named destinations", () => {
  for (const prompt of [
    "split 20 usdc on base in half and bridge to avalanche and ethereum",
    "split 20 USDC in Base equally and bridge to Avalanche and Ethereum",
    "split 20 USDC held on Base equally to Avalanche and Ethereum",
    "bridge and split 20 USDC Base to Avalanche and Ethereum equally",
  ]) {
    const result = parseUserIntent(prompt);
    assert.ok(result.ok, `${prompt}: ${JSON.stringify(result)}`);
    assert.equal(result.preview.sourceChain, "Base_Sepolia", prompt);
    assert.equal(result.preview.recipientCount, 2, prompt);
    assert.equal(result.preview.amount, "20", prompt);
    assert.deepEqual(result.preview.batch?.map((leg) => [leg.destinationChain, leg.amount, leg.name]), [
      ["Avalanche_Fuji", "10", BOUND_SMART_WALLET],
      ["Ethereum_Sepolia", "10", BOUND_SMART_WALLET],
    ], prompt);
  }
});

test("funding-chain wording does not turn a recipient's network into the source", () => {
  const result = parseUserIntent("bridge 2 USDC to my wallet on Base");
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(result.preview.sourceChain, "Arc_Testnet");
  assert.equal(result.preview.destinationChain, "Base_Sepolia");
  for (const prompt of [
    "split 20 USDC on Mars equally to Avalanche and Ethereum",
    "split 20 USDC on Base from Optimism equally to Avalanche and Ethereum",
    "split 20 USDC on Base in half to Avalanche, Ethereum and Arbitrum",
    "split 20 USDC on Base across 10 chains equally to Avalanche and Ethereum",
    "split 20 USDC on Base, 5 USDC to Avalanche and 10 USDC to Ethereum",
  ]) assert.equal(parseUserIntent(prompt).ok, false, prompt);
});

test("large bridge drafts preserve all 10 or 20 destinations and every micro-USDC", () => {
  const destinations = CCTP_EVM_TESTNET_DESTINATIONS.filter((chain) => chain.id !== "Base_Sepolia");
  // Parsing supports 20 legs. Execution still checks the installed wallet/chain capabilities.
  for (const count of [10, 20]) {
    const chosen = destinations.slice(0, count);
    const result = parseUserIntent(`split 20.000001 USDC on Base equally across ${count} chains: ${chosen.map((chain) => chain.label).join(", ")}`);
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(result.preview.sourceChain, "Base_Sepolia");
    assert.equal(result.preview.recipientCount, count);
    assert.deepEqual(result.preview.batch?.map((leg) => leg.destinationChain), chosen.map((chain) => chain.id));
    assert.equal(result.preview.batch?.reduce((sum, leg) => sum + decimalToMicro(leg.amount)!, 0n), 20_000_001n);
  }
  const excessive = parseUserIntent(`split 21 USDC on Base equally across these chains: ${destinations.map((chain) => chain.label).join(", ")}`);
  assert.equal(excessive.ok, false);
});

test("screenshot direction, reverse direction, and non-Arc routes retain the requested roles", () => {
  for (const [prompt, source, destination] of [
    ["i want to bridge 1 usdc from base to arc on my wallet", "Base_Sepolia", "Arc_Testnet"],
    ["bridge 10 USDC from Arc to Arbitrum", "Arc_Testnet", "Arbitrum_Sepolia"],
    ["transfer 3 USDC to Base from Optimism", "Optimism_Sepolia", "Base_Sepolia"],
    ["move 1 USDC Base -> Arc", "Base_Sepolia", "Arc_Testnet"],
  ]) {
    const result = parseUserIntent(prompt);
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(result.preview.sourceChain, source);
    assert.equal(result.preview.destinationChain, destination);
    assert.equal(result.preview.recipient, BOUND_SMART_WALLET);
    assert.equal(result.preview.batch, undefined);
  }
});

test("more than twenty thousand varied bridge instructions preserve amount, source, destination and self recipient", () => {
  const chains = CCTP_EVM_TESTNET_DESTINATIONS.filter((chain) => (CCTP_SCA_TESTNET_DESTINATION_IDS as readonly string[]).includes(chain.id));
  const verbs = ["bridge", "send", "transfer", "move", "route", "forward", "shift", "relocate", "migrate", "transport", "deliver", "bring", "take", "port", "push", "pull"];
  let count = 0;
  for (const source of chains) for (const destination of chains) {
    if (source.id === destination.id) continue;
    for (const verb of verbs) for (const prefix of ["", "Please ", "I would like to "]) {
      const from = source.aliases[0], to = destination.aliases[0];
      const routes = [`from ${from} to ${to}`, `to ${to} from ${from}`, `out of ${from} into ${to}`, `leaving ${from} onto ${to}`, `${from} to ${to}`, `from the ${source.label} to ${destination.label}`, `from ${from} over to ${to}`];
      for (const route of routes) {
        const prompt = `${prefix}${verb} 12.345678 USDC ${route}`;
        const result = parseUserIntent(prompt);
        assert.ok(result.ok, `${prompt}: ${JSON.stringify(result)}`);
        assert.equal(result.preview.sourceChain, source.id, prompt);
        assert.equal(result.preview.destinationChain, destination.id, prompt);
        assert.equal(result.preview.amount, "12.345678", prompt);
        assert.equal(result.preview.recipient, BOUND_SMART_WALLET, prompt);
        assert.equal(result.preview.batch, undefined, prompt);
        count++;
      }
    }
  }
  assert.equal(count, 24192);
});

test("explicit external identities beat self wording and chain names aren't recipients", () => {
  const address = "0x1234567890123456789012345678901234567890";
  for (const identity of [address, "alice@example.com", "@alice", "Alice"]) {
    const result = parseUserIntent(`bridge 2 USDC from Base to Arc and send to ${identity}`);
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(result.preview.recipient, identity);
  }
  const result = parseUserIntent(`bridge 2 USDC from my wallet on Base to ${address} on Arc`);
  assert.ok(result.ok);
  assert.equal(result.preview.recipient, address);
});

test("ambiguous direction, invalid amounts and unsupported EURC do not produce executable previews", () => {
  for (const prompt of ["bridge 1 USDC from Base from Arc", "bridge 1 USDC from Base to Base", "bridge 1 USDC from Mars to Arc", "bridge 1 USDC from my Solana wallet to Base", "bridge 1 USDC from Base not to Arc", "bridge -1 USDC from Base to Arc", "bridge 0.0000001 USDC from Base to Arc", "bridge 101 USDC from Base to Arc", "bridge 2 EURC from Base to Arc"]) {
    const result = parseUserIntent(prompt);
    assert.equal(result.ok, false, prompt);
  }
});

test("word amounts and source exclusion from multi-destination plans", () => {
  const word = parseUserIntent("move twenty-five USDC from Base to Arc");
  assert.ok(word.ok);
  assert.equal(word.preview.amount, "25");
  const batch = parseUserIntent("split 10 USDC equally from Base to Arc and Arbitrum");
  assert.ok(batch.ok, JSON.stringify(batch));
  assert.equal(batch.preview.sourceChain, "Base_Sepolia");
  assert.deepEqual(batch.preview.batch?.map((leg) => leg.destinationChain), ["Arc_Testnet", "Arbitrum_Sepolia"]);
  assert.deepEqual(batch.preview.batch?.map((leg) => leg.amount), ["5", "5"]);
});
