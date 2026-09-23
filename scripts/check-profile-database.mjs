// Read-only connectivity and schema probe. Never prints credentials or account records.
import { config as loadEnv } from "dotenv";
import { PrismaClient } from "@prisma/client";
loadEnv({ path: ".env", quiet: true });
const prisma = new PrismaClient({ log: [] });
try {
  const started = Date.now();
  await prisma.$queryRawUnsafe("SELECT 1");
  console.log(JSON.stringify({ check: "connectivity", ok: true, elapsedMs: Date.now() - started }));
  await prisma.user.findUnique({ where: { id: "coretta-read-only-nonexistent-profile-probe" } });
  console.log(JSON.stringify({ check: "profile-schema", ok: true }));
  await prisma.session.findUnique({ where: { tokenHash: "coretta-read-only-nonexistent-session-probe" }, include: { user: { include: { wallets: true, identities: true, limits: true } } } });
  console.log(JSON.stringify({ check: "session-schema", ok: true }));
} catch (error) {
  console.error(JSON.stringify({ ok: false, code: error.code ?? error.name,
    // Prisma metadata for missing columns is safe, connection URLs are never emitted.
    column: error.meta?.column ?? null, model: error.meta?.modelName ?? null }));
  process.exitCode = 1;
} finally { await prisma.$disconnect(); }
