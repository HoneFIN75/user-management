// Internationalisation: UI texts live in locales/*.json, never hard-coded in code.
// Finnish is always the default; English is opt-in via the language switch (cookie).

import en from "../locales/en.json";
import fi from "../locales/fi.json";

export const DEFAULT_LOCALE = "fi";
export const LOCALES = { fi, en };
export const LANG_COOKIE = "lang";
const TIME_ZONE = "Europe/Helsinki";

const INTL_LOCALE = { fi: "fi-FI", en: "en-GB" };

export function isSupported(locale) {
  return Object.hasOwn(LOCALES, locale);
}

/** Translate a key. Throws on unknown keys so missing translations fail tests. */
export function t(locale, key, params = {}) {
  const dict = LOCALES[locale] ?? LOCALES[DEFAULT_LOCALE];
  const template = dict[key];
  if (template === undefined) throw new Error(`Missing translation: ${locale}:${key}`);
  return template.replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? `{${name}}`));
}

/** Locale from the lang cookie; otherwise the default. Accept-Language is ignored on purpose. */
export function resolveLocale(request) {
  const cookie = request.headers.get("Cookie") || "";
  const match = cookie.match(/(?:^|;\s*)lang=([a-z]{2})(?:;|$)/);
  return match && isSupported(match[1]) ? match[1] : DEFAULT_LOCALE;
}

export function langCookie(locale) {
  // One year; HttpOnly because only the server reads it.
  return `${LANG_COOKIE}=${locale}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax`;
}

export function formatDateTime(iso, locale) {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale] ?? INTL_LOCALE[DEFAULT_LOCALE], {
    timeZone: TIME_ZONE,
    day: "numeric",
    month: locale === "en" ? "short" : "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}
