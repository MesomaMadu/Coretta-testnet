// Read-only schema-security metadata. No account data or credentials are printed.
import { config as loadEnv } from "dotenv";
import { PrismaClient } from "@prisma/client";

loadEnv({ path: ".env", quiet: true });
const prisma = new PrismaClient({ log: [] });
try {
  const tables = await prisma.$queryRawUnsafe(`
    SELECT c.relname AS "table", c.relrowsecurity AS "rls",
      has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE') AS "anonAccess",
      has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE') AS "authenticatedAccess"
    FROM pg_class c JOIN pg_namespace n ON c.relnamespace = n.oid
    WHERE n.nspname = 'public' AND c.relkind = 'r'
    ORDER BY c.relname
  `);
  const backend = await prisma.$queryRawUnsafe(`
    SELECT c.relname AS "table", row_security_active(c.oid) AS "rlsAppliesToBackend",
      has_table_privilege(current_user, c.oid, 'SELECT') AS "canRead",
      has_table_privilege(current_user, c.oid, 'INSERT') AS "canInsert",
      has_table_privilege(current_user, c.oid, 'UPDATE') AS "canUpdate",
      has_table_privilege(current_user, c.oid, 'DELETE') AS "canDelete"
    FROM pg_class c JOIN pg_namespace n ON c.relnamespace = n.oid
    WHERE n.nspname = 'public' AND c.relname IN
      ('BridgeBatch', 'BridgeOperation', 'SwapAndSendOperation',
       'TransactionAuthorizationNonce', 'TransferApproval', 'UserNotification')
    ORDER BY c.relname
  `);
  const migrations = await prisma.$queryRawUnsafe(`
    SELECT migration_name, finished_at IS NOT NULL AS applied,
      rolled_back_at IS NOT NULL AS rolled_back
    FROM public._prisma_migrations ORDER BY started_at
  `);
  console.log(JSON.stringify({ scope: "Configured database, schema metadata only", tables, backend, migrations }));
} catch (error) {
  console.error(JSON.stringify({ ok: false, code: error.code ?? error.name }));
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
