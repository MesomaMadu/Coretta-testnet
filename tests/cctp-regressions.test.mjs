import test from "node:test";
import assert from "node:assert/strict";
import { listCctpSources, listCctpEvmTestnetDestinations, isCctpRouteAvailable, bridgeParams, cctpProviderParams } from "../apps/api/dist/services/cctp.js";
import { summarizeCctpFees } from "../apps/api/dist/services/cctp-fees.js";
import { buildTransactionAuthorizationMessage, ARC_TESTNET_CHAIN_ID } from "../packages/shared/dist/index.js";
import { createBridgeAuthorizer } from "../apps/api/dist/services/transaction-auth.js";
import { privateKeyToAccount } from "viem/accounts";

test("runtime bridge supports every managed source to every distinct forwarder destination", () => {
  const sources = listCctpSources();
  assert.equal(sources.length, 9);
  assert.ok(listCctpEvmTestnetDestinations().some((chain) => chain.id === "Arc_Testnet"));
  for (const source of sources) for (const destination of listCctpEvmTestnetDestinations()) {
    assert.equal(isCctpRouteAvailable(source.id, destination.id), source.id !== destination.id);
  }
  assert.equal(isCctpRouteAvailable("Solana_Devnet", "Arc_Testnet"), false);
});

test("estimate and execution parameter builders agree on Base to Arc and micro amounts", () => {
  const input = { sourceChain: "Base_Sepolia", destinationChain: "Arc_Testnet", walletAddress: "0x1111111111111111111111111111111111111111", recipientAddress: "0x2222222222222222222222222222222222222222", amount: "1.234567" };
  const estimate = bridgeParams(input), execution = cctpProviderParams(input);
  assert.equal(estimate.from.chain, "Base_Sepolia");
  assert.equal(estimate.to.chain, "Arc_Testnet");
  assert.equal(execution.source.chain.chain, "Base_Sepolia");
  assert.equal(execution.destination.chain.chain, "Arc_Testnet");
  assert.equal(execution.amount, "1234567");
  assert.equal(execution.token, "USDC");
  assert.throws(() => bridgeParams({ ...input, destinationChain: "Base_Sepolia" }), /CCTP_ROUTE_UNAVAILABLE/);
});

test("fees keep USDC, native gas, and missing estimates distinct", () => {
  const fees = summarizeCctpFees([{ token: "USDC", amount: "0.1" }, { token: "USDC", amount: "0.2" }, { token: "ETH", amount: "0.000000001" }, { token: "ETH", amount: null }]);
  assert.equal(fees.feeDisplay, "0.3 USDC + 0.000000001 ETH + unquoted fees");
});

test("a signed Base to Arc approval cannot authorize the reversed route", async () => {
  // Synthetic key, no funds or network calls. Inject only the nonce consumer.
  const account = privateKeyToAccount(`0x${"01".repeat(32)}`);
  let consumed = 0;
  const authorizeBridge = createBridgeAuthorizer(async () => { consumed++; });
  const intent = { action: "bridge", sourceChain: "Base_Sepolia", destinationChain: "Arc_Testnet", recipientAddress: account.address, amount: "1", idempotencyKey: "00000000-0000-4000-8000-000000000001", nonce: "test-signed-route-nonce" };
  const message = buildTransactionAuthorizationMessage({ address: account.address, chainId: ARC_TESTNET_CHAIN_ID, issuedAt: new Date().toISOString(), intent });
  const signature = await account.signMessage({ message });
  const params = { ...intent, user: { id: "test-user", identities: [{ type: "wallet", normalizedValue: account.address.toLowerCase(), verifiedAt: new Date() }], wallets: [] }, message, signature };
  await assert.rejects(authorizeBridge({ ...params, sourceChain: "Arc_Testnet", destinationChain: "Base_Sepolia" }), /TRANSACTION_INTENT_MISMATCH/);
  assert.equal(consumed, 0);
  await authorizeBridge(params);
  assert.equal(consumed, 1);
});
