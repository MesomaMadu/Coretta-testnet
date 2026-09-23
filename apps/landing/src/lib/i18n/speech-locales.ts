import type { Locale } from "./translations";

export const SPEECH_LOCALES: Record<Locale, string> = {
  en: "en-US", es: "es-ES", fr: "fr-FR", hi: "hi-IN", zh: "zh-CN", ja: "ja-JP",
  // Language hints, not a guarantee that the browser's speech service supports them.
  yo: "yo-NG", ig: "ig-NG", ha: "ha-NG", pcm: "pcm-NG", sw: "sw-KE",
  ar: "ar-SA", pt: "pt-BR", de: "de-DE", it: "it-IT", nl: "nl-NL",
  tr: "tr-TR", ko: "ko-KR", id: "id-ID", vi: "vi-VN", th: "th-TH",
  bn: "bn-BD", ur: "ur-PK", ru: "ru-RU", uk: "uk-UA", am: "am-ET",
};
