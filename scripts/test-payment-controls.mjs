import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const result = spawnSync(process.execPath, ["--require", "./tests/tsx-preload.cjs", "./node_modules/tsx/dist/cli.mjs",
  "--tsconfig", "apps/landing/tsconfig.json", "--test", "--test-concurrency=1", "tests/runtime-security.test.ts", "tests/payment-controls.test.ts",
  "tests/payment-routes.test.ts", "tests/payment-outcome.test.ts", "tests/smart-arrival.test.ts", "tests/network-send.test.ts"], {
  cwd: fileURLToPath(new URL("../", import.meta.url)), stdio: "inherit",
  env: { ...process.env, DATABASE_URL: "postgresql://coretta_test@127.0.0.1:55432/coretta_test",
    DIRECT_URL: "postgresql://coretta_test@127.0.0.1:55432/coretta_test", DEV_MODE: "true", NODE_ENV: "test" },
});
if (result.error) { console.error(result.error.message); process.exit(1); }
process.exit(result.status ?? 1);
