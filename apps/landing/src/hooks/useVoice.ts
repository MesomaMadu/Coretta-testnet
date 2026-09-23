"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { SPEECH_LOCALES } from "@/lib/i18n/speech-locales";

interface UseVoiceOptions {
  onTranscript: (text: string) => void;
  /** Never auto-submit — caller must confirm */
}

export function useVoice({ onTranscript }: UseVoiceOptions) {
  const { locale } = useI18n();
  const [listening, setListening] = useState(false);
  const [supported, setSupported] = useState(false);
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

  useEffect(() => {
    setListening(false);
    const SR =
      typeof window !== "undefined"
        ? window.SpeechRecognition || window.webkitSpeechRecognition
        : undefined;
    setSupported(!!SR);
    if (!SR) return;

    const rec = new SR();
    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = SPEECH_LOCALES[locale];

    rec.onresult = (event: SpeechRecognitionEvent) => {
      let transcript = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        transcript += event.results[i][0].transcript;
      }
      if (event.results[event.results.length - 1]?.isFinal) {
        onTranscriptRef.current(transcript.trim());
        setListening(false);
      }
    };

    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    const onHidden = () => {
      if (document.visibilityState === "hidden") {
        rec.abort();
        setListening(false);
      }
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      rec.onresult = null;
      rec.onend = null;
      rec.onerror = null;
      rec.abort();
      if (recognitionRef.current === rec) recognitionRef.current = null;
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, [locale]);

  const startListening = useCallback(() => {
    const rec = recognitionRef.current;
    if (!rec) return;
    try {
      rec.start();
      setListening(true);
      void import("@/lib/api").then(({ apiFetch }) => {
        const addr =
          typeof window !== "undefined"
            ? sessionStorage.getItem("coretta_wallet_verified_address")
            : null;
        void apiFetch<{ ok: boolean; metrics?: import("@coretta/shared").UserUsageMetrics }>(
          "/v1/usage/track",
          {
            method: "POST",
            body: JSON.stringify({
              action: "voice",
              ...(addr ? { walletAddress: addr } : {}),
            }),
          },
        )
          .then((res) => {
            if (res.metrics) {
              window.dispatchEvent(
                new CustomEvent("coretta-usage-updated", { detail: res.metrics }),
              );
            }
          })
          .catch(() => {});
      });
    } catch {
      setListening(false);
    }
  }, []);

  const stopListening = useCallback(() => {
    recognitionRef.current?.stop();
    setListening(false);
  }, []);

  return { listening, supported, startListening, stopListening };
}
