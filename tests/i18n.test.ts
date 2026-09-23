import test from "node:test";
import assert from "node:assert/strict";
import { LOCALES, isLocale, localeDirection, t, type TranslationKey, type Locale } from "../apps/landing/src/lib/i18n/translations";
import { ADDITIONAL_TRANSLATIONS } from "../apps/landing/src/lib/i18n/additional-translations";
import { SPEECH_LOCALES } from "../apps/landing/src/lib/i18n/speech-locales";

test("20 new languages supplement the original six without duplicate locale codes", () => {
  assert.equal(Object.keys(ADDITIONAL_TRANSLATIONS).length, 20);
  assert.equal(LOCALES.length, 26);
  assert.equal(new Set(LOCALES.map((locale) => locale.code)).size, 26);
  for (const original of ["en", "es", "fr", "hi", "zh", "ja"]) assert.ok(isLocale(original));
  for (const { code } of LOCALES) assert.ok(isLocale(code));
  for (const { code } of LOCALES) assert.equal(new Intl.Locale(SPEECH_LOCALES[code]).language, code);
  for (const invalid of [null, "", "unknown", "constructor", "__proto__"]) assert.equal(isLocale(invalid), false);
});

test("every added language translates all existing interface keys and preserves name placeholders", () => {
  const keys: TranslationKey[] = ["welcome", "askName", "niceToMeet", "personalize", "welcomeBack", "readyTransfer", "askDamian", "settings", "profile", "preferredName", "language", "linkEmail", "disconnectWallet", "disconnectEmail", "connectedWallets", "identity"];
  for (const [code, translations] of Object.entries(ADDITIONAL_TRANSLATIONS)) {
    assert.deepEqual(Object.keys(translations).sort(), [...keys].sort(), code);
    for (const key of keys) assert.ok(t(code as Locale, key).trim().length > 0, `${code}:${key}`);
    for (const key of ["niceToMeet", "welcomeBack"] as const) {
      const rendered = t(code as Locale, key, { name: "Ada $&" });
      assert.ok(rendered.includes("Ada $&"), `${code}:${key}`);
      assert.equal(rendered.includes("{name}"), false, `${code}:${key}`);
    }
  }
});

test("Arabic and Urdu use RTL, other choices use LTR, invalid locales fall back safely", () => {
  for (const { code } of LOCALES) assert.equal(localeDirection(code), ["ar", "ur"].includes(code) ? "rtl" : "ltr");
  assert.equal(t("unknown" as Locale, "settings"), "Settings");
});
