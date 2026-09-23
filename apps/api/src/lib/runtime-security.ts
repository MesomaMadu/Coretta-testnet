type Environment = Record<string, string | undefined>;

/** Validate before opening listeners. Error messages contain names, never values. */
export function validateRuntimeSecurity(env: Environment): { devMode: boolean } {
  const production = env.NODE_ENV === "production" || env.VERCEL_ENV === "production";
  const devMode = env.DEV_MODE === "true" || (!production && env.DEV_MODE !== "false");
  if (env.DEV_MODE && !["true", "false"].includes(env.DEV_MODE)) {
    throw new Error("DEV_MODE must be true or false");
  }
  if (production && devMode) throw new Error("DEV_MODE must be false in production");
  if (!production && devMode) return { devMode };

  const errors: string[] = [];
  const sessionSecret = env.SESSION_SECRET ?? env.JWT_SECRET;
  for (const [name, value] of [
    ["SESSION_SECRET or JWT_SECRET", sessionSecret],
    ["WALLET_ENCRYPTION_KEY", env.WALLET_ENCRYPTION_KEY],
    ["AI_MEMORY_KEY or SESSION_SECRET", env.AI_MEMORY_KEY ?? sessionSecret],
  ]) {
    if (!value || value.trim() !== value || value.length < 32 ||
        /dev-only|change[-_ ]?me|change-in-production|dev-ai-memory|your[-_ ]/i.test(value)) {
      errors.push(`${name} must be a non-default secret of at least 32 characters`);
    }
  }
  try {
    const database = new URL(env.DATABASE_URL ?? "");
    if (!["postgres:", "postgresql:"].includes(database.protocol)) throw new Error();
  } catch { errors.push("DATABASE_URL must be a PostgreSQL URL"); }

  const origins = (env.CORS_ORIGIN ?? env.CORS_ORIGINS ?? "").split(",").map((s) => s.trim());
  if (!origins.length || origins.some((origin) => {
    try {
      const parsed = new URL(origin);
      return parsed.protocol !== "https:" || parsed.origin !== origin || origin.includes("*") ||
        Boolean(parsed.username || parsed.password);
    } catch { return true; }
  })) errors.push("CORS_ORIGIN must list explicit HTTPS origins without wildcards or paths");
  if (errors.length) throw new Error(`Unsafe runtime configuration: ${errors.join(". ")}`);
  return { devMode: false };
}
