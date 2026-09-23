const TRANSIENT_CODES = new Set(["P1001", "P1002", "P1008", "P1017", "P2024", "P2037", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "ENOTFOUND"]);

export function isTransientDatabaseError(error: unknown): boolean {
  const candidate = error as { code?: string; errorCode?: string; message?: string } | null;
  return Boolean(candidate && (
    TRANSIENT_CODES.has(candidate.code ?? candidate.errorCode ?? "") ||
    /Can't reach database server|connection pool|timed out fetching|server has closed the connection|too many (?:database )?connections|ECONNRESET|ETIMEDOUT|ENOTFOUND/i.test(candidate.message ?? "")
  ));
}

/** Retry only transient failures. Callers must make writes safe to repeat. */
export async function retryDatabaseOperation<T>(operation: () => Promise<T>, wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await operation(); }
    catch (error) {
      if (!isTransientDatabaseError(error) || attempt >= 2) throw error;
      await wait(400 * 2 ** attempt);
    }
  }
}
