import test from "node:test";
import assert from "node:assert/strict";
import { savePreferredName, syncPreferredName } from "../apps/landing/src/lib/profile-client";
import { isTransientDatabaseError, retryDatabaseOperation } from "../apps/api/src/lib/database-errors";

test("database retries use Prisma codes, and schema errors are not called outages", async () => {
  assert.equal(isTransientDatabaseError({ code: "P2024", message: "Timeout" }), true);
  assert.equal(isTransientDatabaseError({ errorCode: "P1001" }), true);
  assert.equal(isTransientDatabaseError({ code: "P2022", message: "Missing column" }), false);
  let calls = 0;
  assert.equal(await retryDatabaseOperation(async () => { if (++calls < 3) throw { code: "P2024" }; return "saved"; }, async () => {}), "saved");
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(retryDatabaseOperation(async () => { calls++; throw new Error("Invalid schema"); }, async () => {}));
  assert.equal(calls, 1);
});

test("profile retries and reads are account-bound, and initialization never writes a cached name", async (t) => {
  let token = "test-account-a";
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    assert.equal(new Headers(init?.headers).get("Authorization"), `Bearer ${token}`);
    return Response.json({ preferredName: "Alice", preferredNameUpdatedAt: null, nextPreferredNameEditAt: null, canEditPreferredName: true });
  });
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => token } });
  t.after(() => {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow); else Reflect.deleteProperty(globalThis, "window");
    if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage); else Reflect.deleteProperty(globalThis, "localStorage");
  });
  assert.equal((await syncPreferredName())?.preferredName, "Alice");
  assert.equal((fetch as unknown as { mock: { calls: Array<{ arguments: [string, RequestInit] }> } }).mock.calls[0].arguments[1].method, undefined);
  let writes = 0;
  t.mock.method(globalThis, "fetch", async () => { writes++; return Response.json({ code: "DATABASE_UNAVAILABLE", message: "Temporarily unavailable" }, { status: 503 }); });
  await assert.rejects(savePreferredName("Alice", async () => { token = "test-account-b"; }), /account changed/);
  assert.equal(writes, 1);
  let attempts = 0;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    if (init?.method === "PATCH" && ++attempts < 3) return Response.json({ message: "Temporary database error" }, { status: 503 });
    return Response.json({ preferredName: "Bob", preferredNameUpdatedAt: null, nextPreferredNameEditAt: null, canEditPreferredName: true });
  });
  assert.equal((await savePreferredName("Bob", async () => {})).preferredName, "Bob");
  assert.equal(attempts, 3);
});
