"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch, getApiToken } from "@/lib/api";
import { savePreferredName, syncPreferredName, type PreferredNameServerState } from "@/lib/profile-client";

export interface UserProfile {
  preferredName: string;
  preferredNameUpdatedAt: number | null;
  nextPreferredNameEditAt: number | null;
  canEditPreferredName: boolean;
  onboardingComplete: boolean;
  onboardingVersion: number;
  linkedEmail: string | null;
  emailVerifiedAt: number | null;
  walletTutorialComplete: boolean;
}

const STORAGE_KEY = "coretta_profile";
const LEGACY_KEY = "Coretta_profile";

const DEFAULT: UserProfile = {
  preferredName: "",
  preferredNameUpdatedAt: null,
  nextPreferredNameEditAt: null,
  canEditPreferredName: true,
  onboardingComplete: false,
  onboardingVersion: 0,
  linkedEmail: null,
  emailVerifiedAt: null,
  walletTutorialComplete: false,
};

function toLocalPreferredNameState(state: PreferredNameServerState) {
  return {
    preferredName: state.preferredName,
    preferredNameUpdatedAt: state.preferredNameUpdatedAt
      ? new Date(state.preferredNameUpdatedAt).getTime()
      : null,
    nextPreferredNameEditAt: state.nextPreferredNameEditAt
      ? new Date(state.nextPreferredNameEditAt).getTime()
      : null,
    canEditPreferredName: state.canEditPreferredName,
  };
}

function load(): UserProfile {
  if (typeof window === "undefined") return DEFAULT;
  try {
    let raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      raw = localStorage.getItem(LEGACY_KEY);
      if (raw) localStorage.setItem(STORAGE_KEY, raw);
    }
    if (!raw) return DEFAULT;
    return { ...DEFAULT, ...JSON.parse(raw) };
  } catch {
    return DEFAULT;
  }
}

function save(profile: UserProfile) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
    window.dispatchEvent(new CustomEvent<UserProfile>("coretta-profile-updated", { detail: profile }));
  } catch {
    /* ignore */
  }
}

export function useProfile() {
  const [profile, setProfile] = useState<UserProfile>(DEFAULT);
  const [hydrated, setHydrated] = useState(false);
  const profileRef = useRef<UserProfile>(DEFAULT);

  const update = useCallback((patch: Partial<UserProfile>) => {
    const next = { ...profileRef.current, ...patch };
    profileRef.current = next;
    setProfile(next);
    save(next);
  }, []);

  useEffect(() => {
    const loaded = load();
    profileRef.current = loaded;
    setProfile(loaded);
    setHydrated(true);
    const onProfileUpdated = (event: Event) => {
      const detail = (event as CustomEvent<UserProfile>).detail;
      if (detail) {
        profileRef.current = detail;
        setProfile(detail);
      }
    };
    window.addEventListener("coretta-profile-updated", onProfileUpdated);

    let mounted = true;
    let profileToken = getApiToken();
    const refreshPreferredName = async () => {
      const token = getApiToken();
      if (profileToken !== token) {
        profileToken = token;
        update({ preferredName: "", preferredNameUpdatedAt: null, nextPreferredNameEditAt: null, canEditPreferredName: true });
      }
      try {
        const state = await syncPreferredName();
        if (state && mounted && getApiToken() === token) update(toLocalPreferredNameState(state));
      } catch {
        /* Keep the last locally known state while the API is unavailable. */
      }
    };

    window.addEventListener("coretta-api-session-updated", refreshPreferredName);
    void refreshPreferredName();

    return () => {
      mounted = false;
      window.removeEventListener("coretta-profile-updated", onProfileUpdated);
      window.removeEventListener("coretta-api-session-updated", refreshPreferredName);
    };
  }, [update]);

  const setPreferredName = useCallback(
    async (name: string) => {
      const preferredName = name.trim();
      if (!preferredName) throw new Error("Enter a preferred name.");
      if (!getApiToken()) {
        throw new Error("Sign in or connect your wallet before saving a preferred name.");
      }
      const token = getApiToken();

      try {
        const state = await savePreferredName(preferredName);
        update({
          ...toLocalPreferredNameState(state),
          onboardingComplete: true,
          onboardingVersion: 1,
        });
        return state;
      } catch (error) {
        if (getApiToken() !== token) throw error;
        try {
          const current = await apiFetch<PreferredNameServerState>("/v1/me/profile");
          if (getApiToken() === token) update(toLocalPreferredNameState(current));
        } catch {
          /* Preserve the original save error. */
        }
        throw error;
      }
    },
    [update],
  );

  const linkEmail = useCallback((email: string) => {
    update({
      linkedEmail: email,
      emailVerifiedAt: Date.now(),
    });
  }, [update]);

  const unlinkEmail = useCallback(() => {
    update({ linkedEmail: null, emailVerifiedAt: null });
  }, [update]);

  const skipWalletTutorial = useCallback(() => {
    update({ walletTutorialComplete: true });
  }, [update]);

  const completeOnboarding = useCallback(() => {
    update({
      onboardingComplete: true,
      onboardingVersion: 1,
      walletTutorialComplete: true,
    });
  }, [update]);

  const signOutEmail = useCallback(() => {
    update({
      onboardingComplete: false,
      onboardingVersion: 0,
      linkedEmail: null,
      emailVerifiedAt: null,
    });
  }, [update]);

  return {
    profile,
    hydrated,
    setPreferredName,
    linkEmail,
    unlinkEmail,
    update,
    skipWalletTutorial,
    completeOnboarding,
    signOutEmail,
  };
}
