"use client";

import { useSyncExternalStore } from "react";

const defaults = { routes: true, bundler: false, usage: true, smartAddr: true };
type Preference = keyof typeof defaults;
const changed = "coretta-display-change";
const temporary = new Map<Preference, boolean>();

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(changed, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(changed, refresh);
  };
}

export function useDisplayPreference(name: Preference) {
  const key = "coretta.display." + name;
  const value = useSyncExternalStore(subscribe, () => {
    if (temporary.has(name)) return temporary.get(name)!;
    try {
      const raw = window.localStorage.getItem(key);
      if (raw === "true" || raw === "false") return raw === "true";
    } catch { /* Storage can be disabled by the browser. */ }
    return defaults[name];
  }, () => defaults[name]);
  function set(next: boolean) {
    try {
      window.localStorage.setItem(key, String(next));
      temporary.delete(name);
    } catch {
      temporary.set(name, next);
    }
    window.dispatchEvent(new Event(changed));
  }
  return [value, set] as const;
}
