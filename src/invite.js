// Invitations (SPEC §6, decision A): the admin creates the user and a role, and gets a ready message
// to send from their own email. Owner only for now.

import { isValidSlug } from "./apps.js";
import { selfAppChange, syncThenWrite } from "./access-sync.js";
import { inScope, SELF_APP } from "./scope.js";
import { auditStmt, nowIso } from "./db.js";
import { cleanText } from "./forms.js";
import { isSupported, t } from "./i18n.js";
import { escapeHtml, shell, tr } from "./layout.js";

const EMAIL_PATTERN = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

export function normaliseEmail(value) {
  const email = String(value ?? "").trim().toLowerCase();
  return email.length >= 3 && email.length <= 254 && EMAIL_PATTERN.test(email) ? email : null;
}

export function validateInvite(form) {
  const raw = (k) => String(form.get(k) ?? "");
  const email = normaliseEmail(raw("email"));
  const name = cleanText(raw("name"));
  const values = {
    email: email ?? raw("email").trim(),
    name: name ?? raw("name"),
    locale: raw("locale"),
    app: raw("app"),
    role: raw("role"),
  };
  const errors = {};
  if (!email) errors.email = "invite.error.email";
  if (name === null || name.length < 1 || name.length > 100) errors.name = "invite.error.name";
  if (!isSupported(values.locale)) errors.locale = "invite.error.locale";
  if (!isValidSlug(values.app)) errors.app = "invite.error.app";
  // Role keys: the defaults and approved app roles such as `admin_read` (letters, digits, - and _).
  if (!/^[a-z][a-z0-9_-]{0,39}$/.test(values.role)) errors.role = "invite.error.role";
  return { values, errors };
}

/**
 * Create the user (or reuse an existing one) and give them the role in the app.
 * Returns { result: "invited" | "added" | "member" | "no-app" | "no-role" | "forbidden" | "self-app", userId }.
 */
export async function inviteUser(env, db, v, actorEmail, scope = { owner: true }) {
  if (v.app === SELF_APP) return { result: "self-app" };
  const app = await db.prepare("SELECT id, slug, access_group_id FROM apps WHERE slug = ?").bind(v.app).first();
  if (!app) return { result: "no-app" };
  if (!inScope(scope, app.id)) return { result: "forbidden" };
  const role = await db.prepare("SELECT id FROM roles WHERE app_id = ? AND key = ? AND status = 'approved'")
    .bind(app.id, v.role).first();
  if (!role) return { result: "no-role" };
  const now = nowIso();
  const details = { app: v.app, role: v.role };
  // Linked apps: the Access group gets the email first; the batch runs only if that worked.
  // An admin role may also give access to user-management itself (its group = all app admins).
  const access = [
    ...(app.access_group_id ? [{ app, add: v.email }] : []),
    ...(await selfAppChange(db, v.email, { willBeAdmin: v.role === "admin", exceptAppId: app.id })),
  ];

  const existing = await db.prepare("SELECT id FROM users WHERE email = ?").bind(v.email).first();
  if (existing) {
    const member = await db.prepare("SELECT 1 FROM memberships WHERE user_id = ? AND app_id = ?")
      .bind(existing.id, app.id).first();
    if (member) return { result: "member", userId: existing.id };
    await syncThenWrite(env, db, access, () => db.batch([
      db.prepare("INSERT INTO memberships (user_id, app_id, role_id, granted_by, granted_at) VALUES (?, ?, ?, ?, ?)")
        .bind(existing.id, app.id, role.id, actorEmail, now),
      auditStmt(db, { at: now, actor: actorEmail, action: "membership.added", targetType: "user", targetId: existing.id, appId: app.id, details }),
    ]));
    return { result: "added", userId: existing.id };
  }

  const userId = `(SELECT id FROM users WHERE email = ?)`;
  await syncThenWrite(env, db, access, () => db.batch([
    db.prepare(
      "INSERT INTO users (email, display_name, locale, status, created_at, created_by, invited_at) VALUES (?, ?, ?, 'invited', ?, ?, ?)",
    ).bind(v.email, v.name, v.locale, now, actorEmail, now),
    db.prepare(`INSERT INTO memberships (user_id, app_id, role_id, granted_by, granted_at) VALUES (${userId}, ?, ?, ?, ?)`)
      .bind(v.email, app.id, role.id, actorEmail, now),
    db.prepare(
      `INSERT INTO audit_log (at, actor, action, target_type, target_id, app_id, details)
       VALUES (?, ?, 'user.invited', 'user', ${userId}, ?, ?)`,
    ).bind(now, actorEmail, v.email, app.id, JSON.stringify(details)),
  ]));
  const created = await db.prepare("SELECT id FROM users WHERE email = ?").bind(v.email).first("id");
  return { result: "invited", userId: created };
}

/**
 * The approved roles of their own that the given apps have (beyond viewer / editor / admin), for the invite
 * form: [{ slug, key, name_fi, name_en }] in app and creation order.
 */
export async function appRoles(db, apps) {
  const slugs = apps.map((a) => a.slug);
  if (!slugs.length) return [];
  const { results } = await db.prepare(
    `SELECT a.slug, r.key, r.name_fi, r.name_en FROM roles r JOIN apps a ON a.id = r.app_id
      WHERE r.status = 'approved' AND r.is_default = 0 AND a.slug IN (SELECT value FROM json_each(?))
      ORDER BY a.name COLLATE NOCASE, r.id`,
  ).bind(JSON.stringify(slugs)).all();
  return results;
}

/**
 * The invite form. `roles`: the apps' own approved roles (appRoles()), listed under their app after the three
 * default roles; each carries data-app so /app.js can show only the chosen app's roles. Without JavaScript
 * every role is listed, and the server refuses a role the chosen app does not have.
 */
export function inviteFormPage({ locale, env, apps, roles: appOwn = [], values = {}, errors = {}, formError }) {
  const s = tr(locale);
  const v = { email: "", name: "", locale: "fi", app: "", role: "viewer", ...values };
  const described = (id, hint) => {
    const ids = [hint ? `${id}-hint` : "", errors[id] ? `${id}-error` : ""].filter(Boolean).join(" ");
    return `${errors[id] ? ' aria-invalid="true"' : ""}${ids ? ` aria-describedby="${ids}"` : ""}`;
  };
  const err = (id) => (errors[id] ? `<p class="error" id="${id}-error">${s(errors[id])}</p>` : "");
  const opt = (value, label, current, extra = "") =>
    `<option value="${escapeHtml(value)}"${extra}${value === current ? " selected" : ""}>${label}</option>`;
  const roles = ["viewer", "editor", "admin"];
  const roleName = (r) => escapeHtml(locale === "en" ? r.name_en : r.name_fi);
  const own = apps.filter((a) => appOwn.some((r) => r.slug === a.slug)).map((a) =>
    `<optgroup label="${escapeHtml(t(locale, "invite.field.appRoles", { app: a.name }))}" data-app="${escapeHtml(a.slug)}">${appOwn.filter((r) => r.slug === a.slug)
      .map((r) => opt(r.key, roleName(r), v.app === a.slug ? v.role : null, ` data-app="${escapeHtml(a.slug)}"`)).join("")}</optgroup>`).join("");
  const roleOptions = own
    ? `<optgroup label="${escapeHtml(t(locale, "invite.field.defaultRoles"))}">${roles.map((r) => opt(r, s(`roles.${r}`), v.role)).join("")}</optgroup>${own}`
    : roles.map((r) => opt(r, s(`roles.${r}`), v.role)).join("");
  const form = apps.length
    ? `<form method="post" action="/users/invite" class="card form">
<div class="field"><label for="email">${s("invite.field.email")}</label><input id="email" name="email" type="email" required maxlength="254" autocomplete="off" value="${escapeHtml(v.email)}"${described("email")}>${err("email")}</div>
<div class="field"><label for="name">${s("invite.field.name")}</label><input id="name" name="name" required maxlength="100" value="${escapeHtml(v.name)}"${described("name")}>${err("name")}</div>
<div class="field"><label for="locale">${s("invite.field.locale")}</label><p class="hint" id="locale-hint">${s("invite.field.localeHint")}</p><select id="locale" name="locale"${described("locale", true)}>${opt("fi", "Suomi", v.locale)}${opt("en", "English", v.locale)}</select>${err("locale")}</div>
<div class="field"><label for="app">${s("invite.field.app")}</label><select id="app" name="app" required${described("app")}>${apps.map((a) => opt(a.slug, escapeHtml(a.name), v.app)).join("")}</select>${err("app")}</div>
<div class="field"><label for="role">${s("invite.field.role")}</label><select id="role" name="role"${described("role")}>${roleOptions}</select>${err("role")}</div>
<button type="submit">${s("invite.submit")}</button></form>`
    : `<p class="empty">${s("invite.noApps")} <a href="/apps">${s("apps.register.title")}</a></p>`;
  return shell({
    locale, env, current: "/users", title: t(locale, "invite.title"),
    content: `<p class="small"><a href="/users">← ${s("users.title")}</a></p><h1>${s("invite.title")}</h1>
<p class="muted">${s("invite.intro")}</p>${formError ? `<div class="alert" role="alert">${formError}</div>` : ""}${form}`,
  });
}

export async function getInvitation(db, userId, slug) {
  return db.prepare(
    `SELECT u.id, u.email, u.display_name, u.locale, u.status, a.id AS app_id, a.slug, a.name AS app_name, a.url, a.access_group_id
       FROM users u JOIN memberships m ON m.user_id = u.id JOIN apps a ON a.id = m.app_id
      WHERE u.id = ? AND a.slug = ?`,
  ).bind(userId, slug).first();
}

/**
 * The ready message in the invitee's language (subject and body).
 * Sign-in steps only when the app is linked to Cloudflare Access; otherwise just the link,
 * because a public app (e.g. cf-test) opens without signing in.
 */
export function invitationText(inv, inviterName) {
  const p = { name: inv.display_name, app: inv.app_name, url: inv.url, email: inv.email, inviter: inviterName };
  const bodyKey = inv.access_group_id ? "invite.message.body" : "invite.message.bodyNoSignIn";
  return { subject: t(inv.locale, "invite.message.subject", p), body: t(inv.locale, bodyKey, p) };
}

export function invitationPage({ locale, env, inv, inviterName }) {
  const s = tr(locale);
  const msg = invitationText(inv, inviterName);
  const mailto = `mailto:${encodeURIComponent(inv.email)}?subject=${encodeURIComponent(msg.subject)}&body=${encodeURIComponent(msg.body)}`;
  const warning = inv.access_group_id ? "" : `<div class="alert alert-warning" role="status">${s("invite.accessWarning")}</div>`;
  return shell({
    locale, env, current: "/users", title: t(locale, "invite.ready.title"),
    content: `<p class="small"><a href="/users/${inv.id}">← ${escapeHtml(inv.display_name)}</a></p>
<h1>${s("invite.ready.title")}</h1>
<p>${s("invite.ready.intro", { email: inv.email, language: t(locale, `lang.${inv.locale}`) })}</p>${warning}
<div class="card form"><div class="field"><label for="invite-subject">${s("invite.ready.subject")}</label><input id="invite-subject" readonly value="${escapeHtml(msg.subject)}"></div>
<div class="field"><label for="invite-text">${s("invite.ready.body")}</label><textarea id="invite-text" readonly rows="16">${escapeHtml(msg.body)}</textarea></div>
<div class="actions"><button type="button" data-copy="invite-text" data-done="${s("invite.ready.copied")}">${s("invite.ready.copy")}</button>
<a class="button button-secondary" href="${escapeHtml(mailto)}">${s("invite.ready.mail")}</a></div></div>`,
  });
}
