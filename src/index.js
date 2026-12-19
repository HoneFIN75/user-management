// user-management – Cloudflare Worker + D1
// Flow: identity (Access) → authorisation → routing → HTML response.
// Specification: docs/SPEC.md. Security principles: SECURITY.md.

import { appDetailPage, appsPage, getApp, isValidSlug, listApps, registerApp, validateApp } from "./apps.js";
import { getActor, isOwner } from "./auth.js";
import { isSameOrigin, readForm } from "./forms.js";
import { isSupported, langCookie, resolveLocale, t } from "./i18n.js";
import { escapeHtml, forbiddenPage, html, json, messagePage, redirect, shell, tr } from "./layout.js";
import { CSS } from "./styles.js";
import { listUsers, readFilters, usersPage } from "./users.js";

export { escapeHtml };

const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "X-Content-Type-Options": "nosniff",
  // same-origin, never no-referrer: our own forms must send a real Origin header (see cf-test incident 0.1.0).
  "Referrer-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Opener-Policy": "same-origin",
};

function withSecurityHeaders(response) {
  const r = new Response(response.body, response);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) r.headers.set(k, v);
  return r;
}

async function overview({ locale, env, actor }) {
  const s = tr(locale);
  const counts = await env.DB.prepare(
    "SELECT (SELECT count(*) FROM apps) AS apps, (SELECT count(*) FROM users) AS users",
  ).first();
  return shell({
    locale, env, current: "/",
    content: `<h1>${s("overview.welcome", { name: actor.name || actor.email })}</h1>
<p class="muted">${s("overview.signedInAs", { email: actor.email })} <span class="badge">${s("role.owner")}</span></p>
<div class="kpis"><a class="card kpi" href="/apps"><span class="kpi-value">${counts.apps}</span><span class="kpi-label">${s("overview.apps")}</span></a>
<a class="card kpi" href="/users"><span class="kpi-value">${counts.users}</span><span class="kpi-label">${s("overview.users")}</span></a></div>
<p class="muted">${s("overview.nextSteps")}</p>`,
  });
}

async function postApp(request, env, actor, locale) {
  const form = await readForm(request);
  if (!form) return html(t(locale, "http.tooLarge"), 413);
  const { values, errors } = validateApp(form);
  const render = async (status, extra = {}) =>
    html(appsPage({ locale, env, apps: await listApps(env.DB), form: { values, errors, ...extra } }), status);
  if (Object.keys(errors).length) return render(400);
  const result = await registerApp(env.DB, values, actor.email);
  if (result === "exists") return render(409, { formError: "apps.error.exists" });
  return redirect(`/apps/${values.slug}`);
}

/**
 * Handle a request for a known actor (or null). Exported so tests can pass an identity;
 * in production the actor always comes from Cloudflare Access via getActor().
 */
export async function handle(request, env, actor) {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;
  const isGet = method === "GET" || method === "HEAD";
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

  // Language switch works on every page: set the cookie and come back without ?lang.
  const lang = url.searchParams.get("lang");
  if (isGet && lang && isSupported(lang)) {
    const back = new URL(url);
    back.searchParams.delete("lang");
    return redirect(back.toString(), { "Set-Cookie": langCookie(lang) });
  }

  if (method === "POST" && !isSameOrigin(request)) return html(t(locale, "http.badOrigin"), 403);

  if (pathname === "/" && isGet) return html(await overview({ locale, env, actor }));

  if (pathname === "/apps") {
    if (isGet) return html(appsPage({ locale, env, apps: await listApps(env.DB) }));
    if (method === "POST") return postApp(request, env, actor, locale);
  }

  const appMatch = pathname.match(/^\/apps\/([^/]+)$/);
  if (appMatch && isGet) {
    let slug = "";
    try { slug = decodeURIComponent(appMatch[1]); } catch { /* malformed escape → not found */ }
    const detail = isValidSlug(slug) ? await getApp(env.DB, slug) : null;
    if (detail) return html(appDetailPage({ locale, env, detail }));
    return html(messagePage({ locale, env, current: "/apps", message: t(locale, "http.notFound") }), 404);
  }

  if (pathname === "/users" && isGet) {
    const filters = readFilters(url.searchParams);
    const [users, apps, total] = await Promise.all([
      listUsers(env.DB, filters),
      listApps(env.DB),
      env.DB.prepare("SELECT count(*) AS n FROM users").first("n"),
    ]);
    return html(usersPage({ locale, env, users, filters, apps, total }));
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
