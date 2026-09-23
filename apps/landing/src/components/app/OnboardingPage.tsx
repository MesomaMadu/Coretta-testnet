"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useProfile } from "@/hooks/useProfile";
import { WalletSessionProvider } from "@/hooks/useWalletSession";
import OnboardingFlow from "./OnboardingFlow";

function appReturnPath() {
  const fragment = window.location.hash;
  return `/app${/^#request=[A-Za-z0-9_-]{43}$/.test(fragment) ? fragment : ""}`;
}

export default function OnboardingPage() {
  return (
    <WalletSessionProvider autoVerify={false}>
      <OnboardingPageContent />
    </WalletSessionProvider>
  );
}

function OnboardingPageContent() {
  const router = useRouter();
  const {
    profile,
    hydrated,
    completeOnboarding,
    linkEmail,
  } = useProfile();
  const onboardingComplete = hydrated && profile.onboardingVersion >= 1;

  useEffect(() => {
    if (onboardingComplete) router.replace(appReturnPath());
  }, [onboardingComplete, router]);

  if (!hydrated || onboardingComplete) {
    return <div className="h-dvh bg-[#F5F5F5]" aria-label="Loading Coretta" />;
  }

  return (
    <OnboardingFlow
      open
      onComplete={() => {
        completeOnboarding();
        router.replace(appReturnPath());
      }}
      onEmailLinked={linkEmail}
    />
  );
}
