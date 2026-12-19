/** Retry only a read. Never repeat an account exchange or replay a rejected token. */
export async function checkPrivySession<T>(
  initial: string,
  check: (token: string) => Promise<T>,
  refresh: () => Promise<string | null>,
  wait: (delay: number) => Promise<unknown>,
) {
  try {
    return { status: await check(initial), token: initial };
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "PRIVY_AUTH_FAILED")) throw error;
    for (const delay of [250, 600, 1200]) {
      await wait(delay);
      const token = await refresh();
      if (token && token !== initial) return { status: await check(token), token };
    }
    throw error;
  }
}
