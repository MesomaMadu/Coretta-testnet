import "./types.js";
import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import { registerApiCors } from "./lib/http-cors.js";
import { config } from "./config.js";
import { registerRoutes } from "./routes/index.js";
import { log } from "./lib/log.js";
import { startPaymentRecovery } from "./services/payment-recovery.js";
import { prisma, assertPaymentDatabaseIsolation } from "@coretta/db";

const app = Fastify({
  genReqId: () => randomUUID(),
  logger: { serializers: { req: (req) => ({ method: req.method,
    url: String(req.url).split("?")[0].replace(/(\/payment-requests\/)[^/]+/, "$1[redacted]") }) } },
});
app.addHook("onSend", async (req, reply) => { reply.header("X-Request-Id", req.id); });

function resolveCorsOrigin(): boolean | string | string[] | RegExp {
  const raw = config.corsOrigin;
  if (!raw || raw === "*" || raw === "true") {
    // Reflect request origin in development; lock down via CORS_ORIGIN in production.
    return true;
  }
  if (raw.includes(",")) {
    return raw.split(",").map((s) => s.trim()).filter(Boolean);
  }
  return raw;
}

await registerApiCors(app, resolveCorsOrigin());

app.setErrorHandler((err: Error & { statusCode?: number; code?: string }, req, reply) => {
  log.error("api", "Request failed", {
    requestId: req.id,
    route: req.routeOptions.url,
    method: req.method,
    code: err.code,
  });
  const status = err.statusCode ?? 500;
  reply.code(status).send({
    code: err.code ?? "INTERNAL_ERROR",
    message: status >= 500 ? "Internal server error" : err.message,
    requestId: req.id,
  });
});

await assertPaymentDatabaseIsolation(prisma);
await registerRoutes(app);
const stopRecovery = startPaymentRecovery(() => log.warn("recovery", "Payment reconciliation is unavailable; no payment was resubmitted."));
app.addHook("onClose", async () => { stopRecovery(); });

app.listen({ port: config.port, host: config.host }, (err, addr) => {
  if (err) {
    log.error("api", "Failed to start server", { message: err.message });
    process.exit(1);
  }
  log.info("api", `Coretta API listening at ${addr}`, {
    devMode: config.devMode,
    hasKitKey: Boolean(config.kitKey),
    hasCircle: Boolean(config.circleApiKey),
  });

});
