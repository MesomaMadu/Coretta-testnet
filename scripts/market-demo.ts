import "dotenv/config";
import Fastify from "fastify";
import cors from "@fastify/cors";
import { marketSnapshot } from "../apps/api/src/services/remittance-market";

async function start() {
  const app = Fastify();
  await app.register(cors, { origin: "http://localhost:3000" });
  app.get("/v1/market/solana", () => marketSnapshot());
  const port = Number(process.env.MARKET_DEMO_PORT ?? 3001);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid MARKET_DEMO_PORT");
  const url = await app.listen({ host: "127.0.0.1", port });
  console.log("Read-only market service listening on", url);
}
void start();
