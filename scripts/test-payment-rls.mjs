// Rehearse the security migration locally. All changes roll back, including
// test roles. No account records are read or financial providers called.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient({
  datasources: { db: { url: "postgresql://coretta_test@127.0.0.1:45532/coretta_test" } },
  log: [],
});
const names = ["BridgeBatch", "BridgeOperation", "SwapAndSendOperation",
  "TransactionAuthorizationNonce", "TransferApproval", "UserNotification"];
const rollback = new Error("ROLLBACK_REHEARSAL");
try {
  const sql = await readFile(new URL("../packages/db/prisma/migrations/20260913190000_secure_payment_tracking/migration.sql", import.meta.url), "utf8");
  try {
    await prisma.$transaction(async (tx) => {
      for (const role of ["anon", "authenticated"]) {
        const exists = await tx.$queryRawUnsafe("SELECT 1 FROM pg_roles WHERE rolname = $1", role);
        if (!exists.length) await tx.$executeRawUnsafe(`CREATE ROLE "${role}" NOLOGIN`);
      }
      const statements = sql.replace(/--[^\n]*/g, "").split(";").map((s) => s.trim())
        .filter((s) => s && s !== "BEGIN" && s !== "COMMIT");
      for (const statement of statements) await tx.$executeRawUnsafe(statement);
      for (const name of names) {
        const [state] = await tx.$queryRawUnsafe(`SELECT relrowsecurity AS enabled,
          row_security_active(oid) AS backend_filtered FROM pg_class
          WHERE oid = $1::regclass`, `public."${name}"`);
        assert.equal(state.enabled, true, `${name}: RLS enabled`);
        assert.equal(state.backend_filtered, false, `${name}: backend remains unfiltered`);
        // EXPLAIN without ANALYZE checks access without reading or modifying rows.
        for (const query of [
          `SELECT 1 FROM public."${name}" WHERE false`,
          `UPDATE public."${name}" SET "id" = "id" WHERE false`,
          `DELETE FROM public."${name}" WHERE false`,
        ]) await tx.$queryRawUnsafe(`EXPLAIN ${query}`);
        for (const role of ["anon", "authenticated"]) {
          await tx.$executeRawUnsafe("SAVEPOINT role_probe");
          await tx.$executeRawUnsafe(`SET LOCAL ROLE "${role}"`);
          let denied = false;
          try { await tx.$queryRawUnsafe(`SELECT 1 FROM public."${name}" WHERE false`); }
          catch (error) { denied = error.meta?.code === "42501"; }
          await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT role_probe");
          assert.equal(denied, true, `${name}: ${role} denied`);
        }
      }
      throw rollback;
    }, { timeout: 30000 });
  } catch (error) { if (error !== rollback) throw error; }
  console.log("PASS: six tables enforce RLS, backend query plans remain allowed, both browser roles denied. Rehearsal rolled back.");
} catch (error) {
  console.error(JSON.stringify({ ok: false, code: error.code ?? error.name }));
  process.exitCode = 1;
} finally { await prisma.$disconnect(); }
