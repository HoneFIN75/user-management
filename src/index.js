// user-management – Cloudflare Worker + D1
// Flow: identity (Access) → authorisation → routing → HTML response.
// Specification: docs/SPEC.md. Security principles: SECURITY.md.

import { appDetailPage, appsPage, getApp, isValidSlug, listApps, registerApp, validateApp } from "./apps.js";
import { getActor } from "./auth.js";
import { getScope, inScope, SELF_APP } from "./scope.js";
import { isSameOrigin, readForm } from "./forms.js";
import { isSupported, langCookie, resolveLocale, t } from "./i18n.js";
import { escapeHtml, forbiddenPage, html, json, messagePage, redirect, shell, tr } from "./layout.js";
import { CSS } from "./styles.js";
import { WorkerEntrypoint } from "cloudflare:workers";
import { getAccessFor } from "./access-api.js";
import { countUsers, listUsers, readFilters, usersPage } from "./users.js";
import { auditPage, auditTable, listAudit, readAuditFilters } from "./audit.js";
import { AccessSyncError, linkApp, ownerEmails } from "./access-sync.js";
import { auditStmt, parseId } from "./db.js";
import { appRoles, getInvitation, invitationPage, inviteFormPage, inviteUser, validateInvite } from "./invite.js";
import { APP_JS } from "./script.js";
import { changeRole, deleteConfirmPage, deleteUser, getUserDetail, removeMembership, userPage } from "./user-detail.js";

export { escapeHtml };

const SECURITY_HEADERS = {
  "Content-Security-Policy":
    // script-src 'self': only our own /app.js (copy button); no inline scripts.
    "default-src 'none'; script-src 'self'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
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

// Zero Trust Free allows 50 users; warn from 45 (SPEC §7).
const SEAT_LIMIT = 50;
const SEAT_WARNING = 45;

/** Access refused or unreachable: nothing was changed. Log it and tell the user. */
async function accessFailed({ env, locale, actor, operation, app, err, current }) {
  await auditStmt(env.DB, {
    actor: actor.email, action: "access.sync_failed", targetType: "app",
    details: { operation, app: app ?? null, reason: err.reason },
  }).run();
  return html(messagePage({ locale, env, current, message: t(locale, "access.failed") }), 502);
}

async function overview({ locale, env, actor, scope }) {
  const s = tr(locale);
  const [apps, users, latest, active] = await Promise.all([
    listApps(env.DB, scope),
    countUsers(env.DB, scope),
    listAudit(env.DB, { limit: 5, scope }),
    env.DB.prepare("SELECT email FROM users WHERE status != 'disabled'").all(),
  ]);
  const counts = { apps: apps.length, users };
  // Seats: every distinct person who can sign in — users (not disabled) and the owners.
  counts.seats = new Set([...active.results.map((r) => r.email), ...ownerEmails(env)]).size;
  return shell({
    locale, env, current: "/",
    content: `<h1>${s("overview.welcome", { name: actor.name || actor.email })}</h1>
<p class="muted">${s("overview.signedInAs", { email: actor.email })} <span class="badge">${s(scope.owner ? "role.owner" : "role.appAdmin")}</span></p>
<div class="kpis"><a class="card kpi" href="/apps"><span class="kpi-value">${counts.apps}</span><span class="kpi-label">${s("overview.apps")}</span></a>
<a class="card kpi" href="/users"><span class="kpi-value">${counts.users}</span><span class="kpi-label">${s("overview.users")}</span></a>
${scope.owner ? `<div class="card kpi${counts.seats >= SEAT_WARNING ? " kpi-warning" : ""}"><span class="kpi-value">${counts.seats} / ${SEAT_LIMIT}</span><span class="kpi-label">${s("overview.seats")}</span>${counts.seats >= SEAT_WARNING ? `<span class="kpi-note">${s("overview.seatsWarning")}</span>` : ""}</div>` : ""}</div>
<h2>${s("overview.latest")}</h2>${auditTable(locale, latest)}<p><a href="/audit">${s("overview.allChanges")}</a></p>`,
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

async function postInvite(request, env, actor, locale, apps, scope) {
  const form = await readForm(request);
  if (!form) return html(t(locale, "http.tooLarge"), 413);
  const { values, errors } = validateInvite(form);
  const roles = await appRoles(env.DB, apps);
  const render = (status, formError) =>
    html(inviteFormPage({ locale, env, apps, roles, values, errors, formError }), status);
  if (Object.keys(errors).length) return render(400);
  let result, userId;
  try {
    ({ result, userId } = await inviteUser(env, env.DB, values, actor.email, scope));
  } catch (err) {
    if (err instanceof AccessSyncError) return accessFailed({ env, locale, actor, operation: "invite", app: values.app, err, current: "/users" });
    throw err;
  }
  if (result === "forbidden") return render(403, tr(locale)("invite.error.notYourApp"));
  if (result === "self-app") return render(400, tr(locale)("invite.error.selfApp"));
  if (result === "no-app") return render(400, tr(locale)("invite.error.app"));
  if (result === "no-role") return render(400, tr(locale)("invite.error.role"));
  if (result === "member") {
    const s = tr(locale);
    return render(409, `${s("invite.error.member")} <a href="/users/${userId}">${s("invite.openUser")}</a>`);
  }
  return redirect(`/users/${userId}/invitation/${values.app}`);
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

  if (pathname === "/app.js" && method === "GET") {
    return new Response(APP_JS, {
      headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "public, max-age=3600" },
    });
  }

  // Everything else: signed in, and the owner or an app admin (SPEC §2). Unknown paths stay hidden.
  if (!actor) return html(t(locale, "http.unauthorized"), 401);
  const scope = await getScope(env, actor);
  if (!scope) return html(forbiddenPage(locale), 403);
  const ownerOnly = () => html(messagePage({ locale, env, current: "/", message: t(locale, "http.ownerOnly") }), 403);

  // Language switch works on every page: set the cookie and come back without ?lang.
  const lang = url.searchParams.get("lang");
  if (isGet && lang && isSupported(lang)) {
    const back = new URL(url);
    back.searchParams.delete("lang");
    return redirect(back.toString(), { "Set-Cookie": langCookie(lang) });
  }

  if (method === "POST" && !isSameOrigin(request)) return html(t(locale, "http.badOrigin"), 403);

  if (pathname === "/" && isGet) return html(await overview({ locale, env, actor, scope }));

  if (pathname === "/apps") {
    if (isGet) return html(appsPage({ locale, env, apps: await listApps(env.DB, scope), owner: scope.owner }));
    if (method === "POST") return scope.owner ? postApp(request, env, actor, locale) : ownerOnly();
  }

  const linkMatch = pathname.match(/^\/apps\/([a-z0-9-]{1,63})\/access$/);
  if (linkMatch && method === "POST") {
    if (!scope.owner) return ownerOnly();
    const slug = linkMatch[1];
    let result;
    try {
      result = await linkApp(env, env.DB, slug, actor.email, auditStmt);
    } catch (err) {
      if (err instanceof AccessSyncError) return accessFailed({ env, locale, actor, operation: "link", app: slug, err, current: "/apps" });
      throw err;
    }
    if (result === "not-found") return html(messagePage({ locale, env, current: "/apps", message: t(locale, "http.notFound") }), 404);
    if (result === "not-configured") {
      const detail = await getApp(env.DB, slug);
      return html(appDetailPage({ locale, env, detail, error: "access.notConfigured" }), 409);
    }
    return redirect(`/apps/${slug}${result === "linked" ? "?done=linked" : ""}`);
  }

  const appMatch = pathname.match(/^\/apps\/([^/]+)$/);
  if (appMatch && isGet) {
    let slug = "";
    try { slug = decodeURIComponent(appMatch[1]); } catch { /* malformed escape → not found */ }
    const detail = isValidSlug(slug) ? await getApp(env.DB, slug) : null;
    if (detail && inScope(scope, detail.app.id)) {
      return html(appDetailPage({ locale, env, detail, done: url.searchParams.get("done"), owner: scope.owner }));
    }
    return html(messagePage({ locale, env, current: "/apps", message: t(locale, "http.notFound") }), 404);
  }

  if (pathname === "/users/invite") {
    // Nobody is invited to user-management itself: app admins get access automatically.
    const apps = (await listApps(env.DB, scope)).filter((a) => a.slug !== SELF_APP);
    if (isGet) {
      const q = url.searchParams;
      const values = { app: q.get("app") ?? "", email: q.get("email") ?? "", name: q.get("name") ?? "" };
      return html(inviteFormPage({ locale, env, apps, roles: await appRoles(env.DB, apps), values }));
    }
    if (method === "POST") return postInvite(request, env, actor, locale, apps, scope);
  }

  const userMatch = pathname.match(/^\/users\/([^/]+)(?:\/(.+))?$/);
  if (userMatch) {
    const userId = parseId(userMatch[1]);
    const rest = userMatch[2] ?? "";
    const notFound = () => html(messagePage({ locale, env, current: "/users", message: t(locale, "http.notFound") }), 404);
    if (!userId) return notFound();

    if (rest === "" && isGet) {
      const detail = await getUserDetail(env.DB, userId, scope);
      return detail ? html(userPage({ locale, env, detail, done: url.searchParams.get("done"), owner: scope.owner })) : notFound();
    }
    const inv = rest.match(/^invitation\/([a-z0-9-]{1,63})$/);
    if (inv && isGet) {
      const invitation = await getInvitation(env.DB, userId, inv[1]);
      return invitation && inScope(scope, invitation.app_id) ? html(invitationPage({ locale, env, inv: invitation, inviterName: actor.name || actor.email })) : notFound();
    }
    if (rest === "delete") {
      if (!scope.owner) return ownerOnly(); // deleting a user affects every app
      const detail = await getUserDetail(env.DB, userId);
      if (!detail) return notFound();
      if (isGet) return html(deleteConfirmPage({ locale, env, user: detail.user, memberships: detail.memberships.length }));
      if (method === "POST") {
        try {
          await deleteUser(env, env.DB, userId, actor.email);
        } catch (err) {
          if (err instanceof AccessSyncError) return accessFailed({ env, locale, actor, operation: "delete", err, current: "/users" });
          throw err;
        }
        return redirect("/users?done=deleted");
      }
    }
    const lastAdmin = async () =>
      html(userPage({ locale, env, detail: await getUserDetail(env.DB, userId, scope), error: "user.error.lastAdmin", owner: scope.owner }), 409);
    const appAction = rest.match(/^apps\/([a-z0-9-]{1,63})\/(role|remove)$/);
    if (appAction && method === "POST") {
      const [, slug, action] = appAction;
      if (action === "remove") {
        let result;
        try {
          result = await removeMembership(env, env.DB, userId, slug, actor.email, scope);
        } catch (err) {
          if (err instanceof AccessSyncError) return accessFailed({ env, locale, actor, operation: "remove", app: slug, err, current: "/users" });
          throw err;
        }
        if (result === "last-admin") return lastAdmin();
        return result === "removed" ? redirect(`/users/${userId}?done=removed`) : notFound();
      }
      const form = await readForm(request);
      if (!form) return html(t(locale, "http.tooLarge"), 413);
      let result;
      try {
        result = await changeRole(env, env.DB, userId, slug, String(form.get("role") ?? ""), actor.email, scope);
      } catch (err) {
        if (err instanceof AccessSyncError) return accessFailed({ env, locale, actor, operation: "role", app: slug, err, current: "/users" });
        throw err;
      }
      if (result === "not-member") return notFound();
      if (result === "last-admin") return lastAdmin();
      if (result === "no-role") {
        const detail = await getUserDetail(env.DB, userId, scope);
        return html(userPage({ locale, env, detail, error: "user.error.role", owner: scope.owner }), 400);
      }
      return redirect(`/users/${userId}${result === "changed" ? "?done=role" : ""}`);
    }
    return notFound();
  }

  if (pathname === "/audit" && isGet) {
    const filters = readAuditFilters(url.searchParams);
    const [entries, apps] = await Promise.all([listAudit(env.DB, { ...filters, scope }), listApps(env.DB, scope)]);
    return html(auditPage({ locale, env, entries, filters, apps }));
  }

  if (pathname === "/users" && isGet) {
    const filters = readFilters(url.searchParams);
    const [users, apps, total] = await Promise.all([
      listUsers(env.DB, filters, scope),
      listApps(env.DB, scope),
      countUsers(env.DB, scope),
    ]);
    return html(usersPage({ locale, env, users, filters, apps, total, done: url.searchParams.get("done") }));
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

/**
 * Service binding entrypoint for other apps (SPEC §9). Bind it in the calling app's wrangler.jsonc:
 *   "services": [{ "binding": "USER_MANAGEMENT", "service": "user-management",
 *                  "entrypoint": "AccessApi", "props": { "app": "<slug>" } }]
 * The app is taken from props only; any app name given as an argument is ignored.
 */
export class AccessApi extends WorkerEntrypoint {
  async getAccess(email) {
    const app = this.ctx?.props?.app;
    if (!isValidSlug(app)) throw new Error("AccessApi: the service binding must set props.app to the calling app's identifier");
    return getAccessFor(this.env.DB, app, email);
  }
}

