// Metadata only, with the same scoped client used by HTTP requests.
import "dotenv/config";
import { prisma, assertPaymentDatabaseIsolation } from "../packages/db/dist/index.js";
try {
  await assertPaymentDatabaseIsolation(prisma);
  console.log("PASS: request role is restricted and RLS applies to all six payment tables.");
} catch (error) {
  console.error(JSON.stringify({ ok: false, code: error.code ?? error.name }));
  process.exitCode = 1;
} finally { await prisma.$disconnect(); }
