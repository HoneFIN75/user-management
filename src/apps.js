// Apps: registration, list and detail. Owner only for now (SPEC §2, §8).

import { formatDateTime, t } from "./i18n.js";
import { cleanText } from "./forms.js";
import { escapeHtml, shell, tr } from "./layout.js";
import { nowIso } from "./db.js";
import { groupName, isAccessConfigured } from "./access-sync.js";
import { scopeParam } from "./scope.js";

// workers.dev subdomain of the Cloudflare account: apps live at https://<slug>.rikman.workers.dev.
export const WORKERS_SUBDOMAIN = "rikman";

// Worker names: lowercase a–z, digits and hyphens, 1–63 characters, no hyphen at either end.
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
export const isValidSlug = (slug) => typeof slug === "string" && SLUG_PATTERN.test(slug);

const DEFAULT_ROLES = ["viewer", "editor", "admin"];

export const appUrl = (slug) => `https://${slug}.${WORKERS_SUBDOMAIN}.workers.dev`;


/** Validate the registration form. Returns { values, errors } with error keys per field. */
export function validateApp(form) {
  const slug = String(form.get("slug") ?? "").trim();
  const name = cleanText(form.get("name"));
  const errors = {};
  if (!isValidSlug(slug)) errors.slug = "apps.error.slug";
  if (name === null || name.length < 1 || name.length > 100) errors.name = "apps.error.name";
  return { values: { slug, name: name ?? String(form.get("name") ?? "") }, errors };
}

/**
 * Register an app with its three default roles and an audit entry, in one atomic batch.
 * Returns "created" or "exists".
 */
export async function registerApp(db, { slug, name }, actorEmail) {
  const now = nowIso();
  const roleInserts = DEFAULT_ROLES.map((key) =>
    db.prepare(
      `INSERT INTO roles (app_id, key, name_fi, name_en, description_fi, description_en, is_default, status,
                          proposed_by, proposed_at, decided_by, decided_at)
       SELECT id, ?, ?, ?, ?, ?, 1, 'approved', ?, ?, ?, ? FROM apps WHERE slug = ?`,
    ).bind(
      key,
      t("fi", `roles.${key}`), t("en", `roles.${key}`),
      t("fi", `roles.${key}.description`), t("en", `roles.${key}.description`),
      "system", now, "system", now, slug,
    ),
  );
  try {
    await db.batch([
      db.prepare("INSERT INTO apps (slug, name, url, created_at) VALUES (?, ?, ?, ?)").bind(slug, name, appUrl(slug), now),
      ...roleInserts,
      db.prepare(
        `INSERT INTO audit_log (at, actor, action, target_type, target_id, app_id, details)
         SELECT ?, ?, 'app.registered', 'app', id, id, ? FROM apps WHERE slug = ?`,
      ).bind(now, actorEmail, JSON.stringify({ slug, name }), slug),
    ]);
    return "created";
  } catch (err) {
    if (/UNIQUE constraint failed: apps\.slug/.test(String(err?.message ?? err))) return "exists";
    throw err;
  }
}

/** Apps in scope (all for the owner, own apps for an app admin). */
export async function listApps(db, scope) {
  const { results } = await db.prepare(
    `SELECT a.id, a.slug, a.name, a.url, a.access_group_id, a.created_at,
            (SELECT count(*) FROM memberships m WHERE m.app_id = a.id) AS members
       FROM apps a WHERE (?1 IS NULL OR a.id IN (SELECT value FROM json_each(?1)))
      ORDER BY a.name COLLATE NOCASE`,
  ).bind(scopeParam(scope)).all();
  return results;
}

export async function getApp(db, slug) {
  const app = await db.prepare("SELECT * FROM apps WHERE slug = ?").bind(slug).first();
  if (!app) return null;
  const [roles, members] = await db.batch([
    db.prepare(
      `SELECT key, name_fi, name_en, description_fi, description_en, status, is_default,
              (SELECT count(*) FROM memberships m WHERE m.role_id = r.id) AS members
         FROM roles r WHERE app_id = ? ORDER BY is_default DESC, id`,
    ).bind(app.id),
    db.prepare(
      `SELECT u.id, u.display_name, u.email, u.status, r.name_fi, r.name_en, m.granted_at
         FROM memberships m JOIN users u ON u.id = m.user_id JOIN roles r ON r.id = m.role_id
        WHERE m.app_id = ? ORDER BY u.display_name COLLATE NOCASE`,
    ).bind(app.id),
  ]);
  return { app, roles: roles.results, members: members.results };
}

const accessStatus = (s, app) =>
  app.access_group_id
    ? `<span class="badge badge-success">${s("apps.access.linked")}</span>`
    : `<span class="badge badge-warning">${s("apps.access.notLinked")}</span>`;

function registerForm(s, values = { slug: "", name: "" }, errors = {}) {
  const field = (id, label, hint, value, extra) => {
    const err = errors[id];
    const describedBy = [hint ? `${id}-hint` : "", err ? `${id}-error` : ""].filter(Boolean).join(" ");
    return `<div class="field"><label for="${id}">${s(label)}</label>
${hint ? `<p class="hint" id="${id}-hint">${s(hint, { subdomain: WORKERS_SUBDOMAIN })}</p>` : ""}
<input id="${id}" name="${id}" value="${escapeHtml(value)}" ${extra}${err ? ' aria-invalid="true"' : ""}${describedBy ? ` aria-describedby="${describedBy}"` : ""}>
${err ? `<p class="error" id="${id}-error">${s(err)}</p>` : ""}</div>`;
  };
  return `<form method="post" action="/apps" class="card form">
<h2>${s("apps.register.title")}</h2>
${field("slug", "apps.field.slug", "apps.field.slugHint", values.slug, 'required maxlength="63" autocomplete="off" spellcheck="false"')}
${field("name", "apps.field.name", "", values.name, 'required maxlength="100"')}
<button type="submit">${s("apps.register.submit")}</button></form>`;
}

export function appsPage({ locale, env, apps, form, owner = true }) {
  const s = tr(locale);
  const rows = apps.map((a) => `<tr><td><a href="/apps/${escapeHtml(a.slug)}">${escapeHtml(a.name)}</a></td>
<td><code>${escapeHtml(a.slug)}</code></td><td><a href="${escapeHtml(a.url)}">${escapeHtml(a.url)}</a></td>
<td class="num">${a.members}</td><td>${accessStatus(s, a)}</td></tr>`).join("");
  const table = apps.length
    ? `<table><thead><tr><th scope="col">${s("apps.col.name")}</th><th scope="col">${s("apps.col.slug")}</th><th scope="col">${s("apps.col.url")}</th><th scope="col" class="num">${s("apps.col.members")}</th><th scope="col">${s("apps.col.access")}</th></tr></thead><tbody>${rows}</tbody></table>`
    : `<p class="empty">${s("apps.empty")}</p>`;
  const formHtml = !owner ? "" : form?.formError
    ? `<div class="alert" role="alert">${s(form.formError, { slug: form.values.slug })}</div>${registerForm(s, form.values, form.errors)}`
    : registerForm(s, form?.values, form?.errors);
  return shell({
    locale, env, current: "/apps", title: t(locale, "apps.title"),
    content: `<h1>${s("apps.title")}</h1>${table}${formHtml}`,
  });
}

export function appDetailPage({ locale, env, detail, done, error, owner = true }) {
  const s = tr(locale);
  const { app, roles, members } = detail;
  const name = (r) => (locale === "en" ? r.name_en : r.name_fi);
  const roleRows = roles.map((r) => `<tr><td>${escapeHtml(name(r))} <code>${escapeHtml(r.key)}</code></td>
<td>${escapeHtml(locale === "en" ? r.description_en : r.description_fi)}</td><td class="num">${r.members}</td></tr>`).join("");
  const memberRows = members.map((m) => `<tr><td><a href="/users/${m.id}">${escapeHtml(m.display_name)}</a></td><td>${escapeHtml(m.email)}</td>
<td>${escapeHtml(name(m))}</td><td>${s(`status.${m.status}`)}</td><td>${escapeHtml(formatDateTime(m.granted_at, locale))}</td></tr>`).join("");
  const membersHtml = members.length
    ? `<table><thead><tr><th scope="col">${s("users.col.name")}</th><th scope="col">${s("users.col.email")}</th><th scope="col">${s("apps.col.role")}</th><th scope="col">${s("users.col.status")}</th><th scope="col">${s("apps.col.since")}</th></tr></thead><tbody>${memberRows}</tbody></table>`
    : `<p class="empty">${s("apps.members.empty")}</p>`;
  let accessHtml;
  if (app.access_group_id) {
    accessHtml = `<p>${s("access.linkedGroup", { group: groupName(app.slug) })}</p><p class="hint">${s("access.policyReminder", { group: groupName(app.slug) })}</p>`;
  } else if (!owner) {
    accessHtml = `<p class="hint">${s("access.ownerOnly")}</p>`;
  } else if (isAccessConfigured(env)) {
    accessHtml = `<p class="hint">${s("access.linkIntro")}</p><form method="post" action="/apps/${escapeHtml(app.slug)}/access"><button type="submit">${s("access.link")}</button></form>`;
  } else {
    accessHtml = `<p class="hint">${s("access.notConfigured")}</p>`;
  }
  const flash = done === "linked" ? `<div class="alert alert-success" role="status">${s("access.linked")}</div>` : "";
  const errorHtml = error ? `<div class="alert" role="alert">${s(error)}</div>` : "";
  return shell({
    locale, env, current: "/apps", title: app.name,
    content: `<p class="small"><a href="/apps">← ${s("apps.title")}</a></p>
<h1>${escapeHtml(app.name)}</h1>${flash}${errorHtml}
<dl class="facts"><dt>${s("apps.col.url")}</dt><dd><a href="${escapeHtml(app.url)}">${escapeHtml(app.url)}</a></dd>
<dt>${s("apps.col.access")}</dt><dd>${accessStatus(s, app)}</dd>
<dt>${s("apps.groups")}</dt><dd>${s(app.groups_enabled ? "apps.groups.on" : "apps.groups.off")}</dd>
<dt>${s("apps.registered")}</dt><dd>${escapeHtml(formatDateTime(app.created_at, locale))}</dd></dl>
<h2>${s("apps.col.access")}</h2>${accessHtml}
<h2>${s("apps.members")}</h2>${membersHtml}
<p><a class="button" href="/users/invite?app=${escapeHtml(app.slug)}">${s("invite.title")}</a></p>
<h2>${s("apps.roles")}</h2>
<table><thead><tr><th scope="col">${s("apps.col.role")}</th><th scope="col">${s("apps.col.description")}</th><th scope="col" class="num">${s("apps.col.members")}</th></tr></thead><tbody>${roleRows}</tbody></table>`,
  });
}
