import assert from "node:assert/strict";
import test from "node:test";
import { deferWalletConnect } from "../apps/landing/src/lib/wagmi/defer-wallet-connect";
import { pairingDismissed, pairingLogger } from "../apps/landing/src/lib/wagmi/pairing-logger";

test("QR dismissal is quiet while wallet failures remain visible", () => {
  const errors: object[] = [];
  const logger = pairingLogger(entry => errors.push(entry));
  logger.level = "error";
  logger.error(new Error(pairingDismissed));
  assert.equal(errors.length, 0);
  logger.error(new Error("Relay unreachable"));
  logger.child({ context: "relay" }).error(new Error("Connection request reset by peer"));
  assert.equal(errors.length, 2);
});

test("Wagmi probes are idle without a saved pairing, and setup is shared", async () => {
  let setups = 0, connects = 0;
  const provider = {};
  const fake = () => ({
    setup: async () => { setups++; },
    getProvider: async () => provider,
    connect: async () => { connects++; return { accounts: [], chainId:5042002 }; },
  });
  const make = (saved:number[]) => deferWalletConnect(fake as never)({
    storage:{ getItem: async (key:string) => key === "walletConnect.requestedChains" ? saved : null },
  } as never);
  const fresh = make([]);
  assert.equal(fresh.setup,undefined);
  assert.equal(await fresh.getProvider(),undefined);
  assert.equal(setups,0);
  await fresh.connect();
  assert.equal(await fresh.getProvider(),provider);
  assert.equal(connects,1);
  assert.equal(setups,1);
  const restored = make([5042002]);
  assert.deepEqual(await Promise.all([restored.getProvider(),restored.getProvider()]),[provider,provider]);
  assert.equal(setups,2);
  assert.equal(connects,1);
});

test("the wallet directory is allowed only as an exact connection origin", async () => {
  const config = (await import("../apps/landing/next.config.mjs")).default;
  const [entry] = await config.headers();
  const policy = entry.headers.find((item:{key:string})=>item.key==="Content-Security-Policy").value;
  const sources = policy.split("; ").find((line:string)=>line.startsWith("connect-src ")).split(" ");
  assert.ok(sources.includes("https://api.web3modal.org"));
  assert.ok(!policy.includes("*.web3modal.org"));
  assert.ok(!policy.split("; ").find((line:string)=>line.startsWith("script-src ")).includes("web3modal.org"));
});
