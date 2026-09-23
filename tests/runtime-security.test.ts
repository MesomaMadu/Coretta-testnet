import test from "node:test";
import assert from "node:assert/strict";
import { validateRuntimeSecurity } from "../apps/api/src/lib/runtime-security";

const valid = {
  NODE_ENV: "production", SESSION_SECRET: "a".repeat(48),
  WALLET_ENCRYPTION_KEY: "b".repeat(32), DATABASE_URL: "postgresql://local:local@localhost/test",
  CORS_ORIGIN: "https://coretta.app,https://www.coretta.app",
};
test("production disables development by default and requires complete security configuration", () => {
  assert.deepEqual(validateRuntimeSecurity(valid), { devMode: false });
  assert.throws(() => validateRuntimeSecurity({ NODE_ENV: "production" }), /Unsafe runtime configuration/);
  assert.throws(() => validateRuntimeSecurity({ ...valid, DEV_MODE: "true" }), /DEV_MODE/);
  assert.throws(() => validateRuntimeSecurity({ ...valid, DEV_MODE: "TRUE" }), /DEV_MODE/);
  assert.throws(() => validateRuntimeSecurity({ VERCEL_ENV: "production", DEV_MODE: "true" }), /DEV_MODE/);
});
test("production refuses default secrets, malformed databases and reflective CORS", () => {
  for (const value of ["", "short", "dev-only-change-in-production", "your-secret-".repeat(5)]) {
    assert.throws(() => validateRuntimeSecurity({ ...valid, SESSION_SECRET: value }), /SESSION_SECRET/);
  }
  for (const value of ["*", "true", "http://coretta.app", "https://*.coretta.app", "https://coretta.app/path", "https://coretta.app,"]) {
    assert.throws(() => validateRuntimeSecurity({ ...valid, CORS_ORIGIN: value }), /CORS_ORIGIN/);
  }
  assert.throws(() => validateRuntimeSecurity({ ...valid, DATABASE_URL: "file:./dev.db" }), /DATABASE_URL/);
});
test("development remains available locally and validation does not expose credentials", () => {
  assert.deepEqual(validateRuntimeSecurity({}), { devMode: true });
  const sensitiveValue = "secret-to-never-print";
  assert.throws(() => validateRuntimeSecurity({ ...valid, WALLET_ENCRYPTION_KEY: sensitiveValue }),
    (err: Error) => !err.message.includes(sensitiveValue));
});
