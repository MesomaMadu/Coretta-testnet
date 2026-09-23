import cors from "@fastify/cors";
import type { FastifyInstance } from "fastify";

export async function registerApiCors(app: FastifyInstance, origin: boolean | string | string[] | RegExp) {
  await app.register(cors, {
    origin,
    // @fastify/cors defaults to GET, HEAD and POST. Profiles, preferences and
    // conversation updates need PATCH, and memory removal needs DELETE.
    methods: ["GET", "HEAD", "POST", "PATCH", "DELETE", "OPTIONS"],
    credentials: true,
    exposedHeaders: ["X-Request-Id"],
  });
}
