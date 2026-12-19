// user-management – Cloudflare Worker + D1
// Flow: identity (Access) → authorisation → routing → HTML response.
// Specification: docs/SPEC.md. Security principles: SECURITY.md.

import { getActor, isOwner } from "./auth.js";
import { isSupported, langCookie, resolveLocale, t } from "./i18n.js";
import { CSS } from "./styles.js";

const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "X-Content-Type-Options": "nosniff",
  // same-origin, never no-referrer: our own forms must send a real Origin header (see cf-test incident 0.1.0).
  "Referrer-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Opener-Policy": "same-origin",
};

/** Escape text for HTML (XSS protection). All data and translated text goes through this. */
export function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function withSecurityHeaders(response) {
  const r = new Response(response.body, response);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) r.headers.set(k, v);
  return r;
}

function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function redirect(location, extraHeaders = {}) {
  return new Response(null, { status: 303, headers: { Location: location, ...extraHeaders } });
}

function document({ locale, title, body }) {
  return `<!doctype html>
<html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title><link rel="stylesheet" href="/style.css"></head>
<body>${body}</body></html>`;
}

function languageSwitch(locale) {
  const link = (code, label) =>
    `<a href="?lang=${code}" lang="${code}"${code === locale ? ' aria-current="true"' : ""}>${label}</a>`;
  return `<div class="lang" role="group" aria-label="${escapeHtml(t(locale, "lang.switch"))}">${link("fi", "Suomi")} | ${link("en", "English")}</div>`;
}

function shell({ locale, env, current, content }) {
  const tr = (k, p) => escapeHtml(t(locale, k, p));
  const nav = [["/", "nav.overview"]]
    .map(([href, key]) => `<a href="${href}"${href === current ? ' aria-current="page"' : ""}>${tr(key)}</a>`)
    .join("");
  const envHtml = env.ENVIRONMENT && env.ENVIRONMENT !== "production"
    ? `<p class="env">${tr("env.label", { env: env.ENVIRONMENT })}</p>` : "";
  return document({
    locale,
    title: t(locale, "app.title"),
    body: `<div class="layout"><nav class="rail" aria-label="${tr("nav.label")}"><p class="brand">${tr("app.title")}</p>${nav}${languageSwitch(locale)}</nav>
<main>${envHtml}${content}</main></div>`,
  });
}

function forbiddenPage(locale) {
  const tr = (k) => escapeHtml(t(locale, k));
  return document({
    locale,
    title: t(locale, "http.forbiddenTitle"),
    body: `<main><div class="notice" role="alert"><h1>${tr("http.forbiddenTitle")}</h1><p>${tr("http.forbidden")}</p></div>${languageSwitch(locale)}</main>`,
  });
}

function overview({ locale, env, actor }) {
  const tr = (k, p) => escapeHtml(t(locale, k, p));
  return shell({
    locale, env, current: "/",
    content: `<h1>${tr("overview.welcome", { name: actor.name || actor.email })}</h1>
<p class="muted">${tr("overview.signedInAs", { email: actor.email })} <span class="badge">${tr("role.owner")}</span></p>
<div class="card"><p>${tr("overview.nextSteps")}</p></div>`,
  });
}

/**
 * Handle a request for a known actor (or null). Exported so tests can pass an identity;
 * in production the actor always comes from Cloudflare Access via getActor().
 */
export async function handle(request, env, actor) {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;
  const locale = resolveLocale(request);

  // Routes that need no identity.
  if (pathname === "/health" && method === "GET") return json({ status: "ok" });
  if (pathname === "/style.css" && method === "GET") {
    return new Response(CSS, {
      headers: { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "public, max-age=3600" },
    });
  }

  // Everything else: signed in, and allowed. Unknown paths are hidden from non-owners.
  if (!actor) return html(t(locale, "http.unauthorized"), 401);
  if (!isOwner(actor, env)) return html(forbiddenPage(locale), 403);

  if (pathname === "/" && (method === "GET" || method === "HEAD")) {
    const lang = url.searchParams.get("lang");
    if (lang && isSupported(lang)) {
      return redirect(new URL("/", request.url).toString(), { "Set-Cookie": langCookie(lang) });
    }
    return html(overview({ locale, env, actor }));
  }

  return html(t(locale, "http.notFound"), 404);
}

export default {
  async fetch(request, env, ctx) {
    try {
      const actor = await getActor(ctx, env, undefined, { request });
      return withSecurityHeaders(await handle(request, env, actor));
    } catch (err) {
      // Details go to the log; the user only sees a generic error.
      console.error("Unhandled error", err);
      return withSecurityHeaders(html(t(resolveLocale(request), "http.serverError"), 500));
    }
  },
};
