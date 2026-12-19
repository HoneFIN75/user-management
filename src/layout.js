// Shared HTML building blocks: escaping, responses, page shell with navigation.

import { t } from "./i18n.js";

/** Escape text for HTML (XSS protection). All data and translated text goes through this. */
export function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Translate and escape in one go: the usual way to put UI text into HTML. */
export const tr = (locale) => (key, params) => escapeHtml(t(locale, key, params));

export function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export function redirect(location, extraHeaders = {}) {
  return new Response(null, { status: 303, headers: { Location: location, ...extraHeaders } });
}

export function document({ locale, title, body }) {
  return `<!doctype html>
<html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title><link rel="stylesheet" href="/style.css"><script src="/app.js" defer></script></head>
<body>${body}</body></html>`;
}

export function languageSwitch(locale) {
  const link = (code, label) =>
    `<a href="?lang=${code}" lang="${code}"${code === locale ? ' aria-current="true"' : ""}>${label}</a>`;
  return `<div class="lang" role="group" aria-label="${escapeHtml(t(locale, "lang.switch"))}">${link("fi", "Suomi")} | ${link("en", "English")}</div>`;
}

const NAV = [
  ["/", "nav.overview"],
  ["/apps", "nav.apps"],
  ["/users", "nav.users"],
  ["/audit", "nav.audit"],
];

// Cloudflare Access logout: ends the session in every Access app at once (no per-app logout).
export const LOGOUT_PATH = "/cdn-cgi/access/logout";

/** Page with the navigation rail. `current` is the nav entry to mark (e.g. "/apps"). */
export function shell({ locale, env, current, title, content }) {
  const s = tr(locale);
  const nav = NAV
    .map(([href, key]) => `<a href="${href}"${href === current ? ' aria-current="page"' : ""}>${s(key)}</a>`)
    .join("");
  const envHtml = env.ENVIRONMENT && env.ENVIRONMENT !== "production"
    ? `<p class="env">${s("env.label", { env: env.ENVIRONMENT })}</p>` : "";
  const pageTitle = title ? `${title} – ${t(locale, "app.title")}` : t(locale, "app.title");
  return document({
    locale,
    title: pageTitle,
    body: `<div class="layout"><nav class="rail" aria-label="${s("nav.label")}"><p class="brand">${s("app.title")}</p>${nav}
<div class="rail-end"><a href="${LOGOUT_PATH}" class="signout">${s("nav.signOut")}</a>${languageSwitch(locale)}</div></nav>
<main>${envHtml}${content}</main></div>`,
  });
}

export function forbiddenPage(locale) {
  const s = tr(locale);
  return document({
    locale,
    title: t(locale, "http.forbiddenTitle"),
    body: `<main><div class="notice" role="alert"><h1>${s("http.forbiddenTitle")}</h1><p>${s("http.forbidden")}</p></div>${languageSwitch(locale)}</main>`,
  });
}

/** Simple text page for 404 and similar inside the shell. */
export function messagePage({ locale, env, current, message }) {
  return shell({ locale, env, current, content: `<p>${escapeHtml(message)}</p>` });
}
