import { AsyncLocalStorage } from "node:async_hooks";
import { Prisma, type PrismaClient } from "@prisma/client";

type Scope = { userId?: string; maintenance?: boolean };
const scopes = new AsyncLocalStorage<Scope>();

export function runDatabaseRequest<T>(callback: () => T): T {
  return scopes.run({}, callback);
}

/** Call only after resolving an authenticated server-side session. */
export function bindDatabaseUser(userId: string): void {
  const scope = scopes.getStore();
  if (!scope || scope.maintenance || !userId || (scope.userId && scope.userId !== userId)) {
    throw new Error("DATABASE_ACTOR_CONTEXT_INVALID");
  }
  scope.userId = userId;
}

/** Background reconciliation only. Never elevate an HTTP request. */
export function runDatabaseMaintenance<T>(callback: () => T): T {
  if (scopes.getStore()) throw new Error("DATABASE_REQUEST_CANNOT_ELEVATE");
  return scopes.run({ maintenance: true }, callback);
}

export function createRequestScopedClient(base: PrismaClient): PrismaClient {
  const models = new Set(Object.values(Prisma.ModelName).map((name) => name[0].toLowerCase() + name.slice(1)));
  const modelProxies = new Map<string, object>();
  async function scoped<T>(callback: (tx: Prisma.TransactionClient) => Promise<T>, options?: object): Promise<T> {
    const scope = scopes.getStore();
    if (scope?.maintenance) return base.$transaction(callback, { maxWait: 10_000, timeout: 20_000, ...options });
    // Copy before waiting for a pooled connection. Context never comes from a
    // request body, query string, or arbitrary SQL identifier.
    const userId = scope?.userId ?? "";
    return base.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL ROLE coretta_request');
      await tx.$queryRaw`SELECT set_config('coretta.user_id', ${userId}, true)`;
      return callback(tx);
    }, { maxWait: 15000, timeout: 15000, ...options });
  }
  return new Proxy(base, {
    get(target, property) {
      if (property === "$transaction") return (callback: unknown, options?: object) => {
        if (typeof callback !== "function") throw new Error("USE_CALLBACK_DATABASE_TRANSACTION");
        return scoped(callback as (tx: Prisma.TransactionClient) => Promise<unknown>, options);
      };
      if (typeof property === "string" && models.has(property)) {
        if (!modelProxies.has(property)) modelProxies.set(property, new Proxy({}, {
          get(_delegate, method) {
            if (typeof method !== "string" || method === "then") return undefined;
            return (...args: unknown[]) => {
              if (scopes.getStore()?.maintenance) {
                const delegate = Reflect.get(target, property);
                return Reflect.apply(Reflect.get(delegate, method), delegate, args);
              }
              return scoped(async (tx) => {
                const delegate = Reflect.get(tx, property);
                return Reflect.apply(Reflect.get(delegate, method), delegate, args);
              });
            };
          },
        }));
        return modelProxies.get(property);
      }
      if (["$queryRaw", "$queryRawUnsafe", "$executeRaw", "$executeRawUnsafe"].includes(String(property))) {
        // Like single model calls, a tagged maintenance statement already runs
        // atomically. Check the scope at invocation, never when caching a method.
        if (property === "$queryRaw") return (...args: unknown[]) => {
          if (scopes.getStore()?.maintenance) return Reflect.apply(target.$queryRaw, target, args);
          return scoped(async (tx) => Reflect.apply(tx.$queryRaw, tx, args));
        };
        return (...args: unknown[]) => scoped(async (tx) => Reflect.apply(Reflect.get(tx, property), tx, args));
      }
      if (property === "$extends" || property === "$use") throw new Error("DATABASE_CLIENT_EXTENSION_DISABLED");
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** Refuse startup if the role is privileged or any protected table lost RLS. */
export async function assertPaymentDatabaseIsolation(client: PrismaClient): Promise<void> {
  const [state] = await client.$queryRaw<Array<{ restricted: boolean; protectedCount: bigint; enforced: boolean }>>`
    SELECT (current_user = 'coretta_request' AND NOT r.rolsuper AND NOT r.rolbypassrls
      AND NOT r.rolcanlogin AND NOT r.rolcreaterole AND NOT r.rolcreatedb) AS restricted,
      count(c.oid) AS "protectedCount", bool_and(row_security_active(c.oid)) AS enforced
    FROM pg_roles r CROSS JOIN pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE r.rolname = current_user AND n.nspname = 'public' AND c.relname IN
      ('BridgeBatch','BridgeOperation','SwapAndSendOperation','TransactionAuthorizationNonce','TransferApproval','UserNotification')
    GROUP BY r.rolsuper, r.rolbypassrls, r.rolcanlogin, r.rolcreaterole, r.rolcreatedb`;
  if (!state?.restricted || state.protectedCount !== 6n || !state.enforced) {
    throw new Error("PAYMENT_DATABASE_ISOLATION_REQUIRED");
  }
}
