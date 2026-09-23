import { ApiError, apiFetch, getApiToken } from "./api";

export interface PreferredNameServerState {
  preferredName: string;
  preferredNameUpdatedAt: string | null;
  nextPreferredNameEditAt: string | null;
  canEditPreferredName: boolean;
}

const loads = new Map<string, Promise<PreferredNameServerState>>();
function requireCurrentSession(token: string) {
  if (getApiToken() !== token) throw new Error("Your account changed. Save the name again from the current account.");
}
function sessionOptions(token: string) {
  return { auth: false, headers: { Authorization: `Bearer ${token}` } };
}

export function syncPreferredName(): Promise<PreferredNameServerState | null> {
  const token = getApiToken();
  if (!token) return Promise.resolve(null);
  const pending = loads.get(token);
  if (pending) return pending;
  const load = apiFetch<PreferredNameServerState>("/v1/me/profile", sessionOptions(token))
    .then((state) => { requireCurrentSession(token); return state; })
    .finally(() => { if (loads.get(token) === load) loads.delete(token); });
  loads.set(token, load);
  return load;
}

export async function savePreferredName(preferredName: string, wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))) {
  const token = getApiToken();
  if (!token) throw new Error("Sign in before saving your preferred name.");
  let lastError: unknown;
  for (const delay of [0, 500, 1200]) {
    if (delay) await wait(delay);
    requireCurrentSession(token);
    try {
      const state = await apiFetch<PreferredNameServerState>("/v1/me/profile", {
        ...sessionOptions(token), method: "PATCH", body: JSON.stringify({ preferredName }),
      });
      requireCurrentSession(token);
      return state;
    } catch (error) {
      requireCurrentSession(token);
      lastError = error;
      if (error instanceof ApiError && error.status < 500) throw error;
    }
  }
  // A lost response may follow a successful write. Confirm the stored value before reporting failure.
  try {
    const current = await apiFetch<PreferredNameServerState>("/v1/me/profile", sessionOptions(token));
    requireCurrentSession(token);
    if (current.preferredName === preferredName) return current;
  } catch { requireCurrentSession(token); }
  if (lastError instanceof ApiError) throw lastError;
  throw new Error("Coretta couldn't reach the profile service. Your name hasn't been confirmed saved. Please retry.");
}
