import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { registerApiCors } from "../apps/api/dist/lib/http-cors.js";

test("browser preflight permits profile PATCH and memory DELETE without widening allowed origins", async () => {
  const app = Fastify();
  await registerApiCors(app, ["http://localhost:3000", "https://coretta.app"]);
  app.patch("/v1/me/profile", async () => ({ ok: true }));
  try {
    for (const method of ["PATCH", "DELETE"]) {
      const response = await app.inject({ method: "OPTIONS", url: "/v1/me/profile", headers: { origin: "http://localhost:3000", "access-control-request-method": method, "access-control-request-headers": "authorization,content-type" } });
      assert.equal(response.statusCode, 204);
      assert.equal(response.headers["access-control-allow-origin"], "http://localhost:3000");
      assert.ok(response.headers["access-control-allow-methods"].split(",").map((value) => value.trim()).includes(method));
    }
    const rejected = await app.inject({ method: "OPTIONS", url: "/v1/me/profile", headers: { origin: "https://untrusted.example", "access-control-request-method": "PATCH" } });
    assert.equal(rejected.headers["access-control-allow-origin"], undefined);
  } finally { await app.close(); }
});
