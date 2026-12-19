// User page: details, apps and roles, history; change role, remove from app, delete (D5). Owner only for now.

import { selfAppChange, syncThenWrite } from "./access-sync.js";
import { inScope, scopeParam } from "./scope.js";
import { auditStmt, nowIso } from "./db.js";
import { formatDateTime, t } from "./i18n.js";
import { escapeHtml, shell, tr } from "./layout.js";
import { auditTable, listAudit } from "./audit.js";

/** The user as seen within scope: an app admin sees only users and roles of their own apps. */
export async function getUserDetail(db, id, scope = { owner: true }) {
  const user = await db.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  if (!user) return null;
  const sp = scopeParam(scope);
  const [memberships, roles] = await db.batch([
    db.prepare(
      `SELECT a.slug, a.name, r.key, r.name_fi, r.name_en, m.granted_at, m.granted_by
         FROM memberships m JOIN apps a ON a.id = m.app_id JOIN roles r ON r.id = m.role_id
        WHERE m.user_id = ?1 AND (?2 IS NULL OR a.id IN (SELECT value FROM json_each(?2)))
        ORDER BY a.name COLLATE NOCASE`,
    ).bind(id, sp),
    db.prepare(
      `SELECT a.slug, r.key, r.name_fi, r.name_en FROM roles r JOIN apps a ON a.id = r.app_id
        WHERE r.status = 'approved' AND a.id IN (SELECT app_id FROM memberships WHERE user_id = ?1)
          AND (?2 IS NULL OR a.id IN (SELECT value FROM json_each(?2)))
        ORDER BY r.is_default DESC, r.id`,
    ).bind(id, sp),
  ]);
  if (!scope.owner && !memberships.results.length) return null; // not a user of the admin's apps
  const history = await listAudit(db, { userId: id, limit: 50, scope });
  return { user, memberships: memberships.results, roles: roles.results, history };
}

async function findMembership(db, userId, slug) {
  return db.prepare(
    `SELECT m.app_id, r.key, a.slug, a.access_group_id, u.email
       FROM memberships m JOIN apps a ON a.id = m.app_id JOIN roles r ON r.id = m.role_id JOIN users u ON u.id = m.user_id
      WHERE m.user_id = ? AND a.slug = ?`,
  ).bind(userId, slug).first();
}

/** Direct admins of the app among users who are not disabled. */
async function adminCount(db, appId) {
  return db.prepare(
    `SELECT count(*) AS n FROM memberships m JOIN users u ON u.id = m.user_id JOIN roles r ON r.id = m.role_id
      WHERE m.app_id = ? AND r.key = 'admin' AND u.status != 'disabled'`,
  ).bind(appId).first("n");
}

/** D2: an app admin cannot take away the last admin of an app; the owner can always override. */
async function isLastAdmin(db, m, scope) {
  return !scope.owner && m.key === "admin" && (await adminCount(db, m.app_id)) <= 1;
}

const appOf = (m) => ({ id: m.app_id, slug: m.slug, access_group_id: m.access_group_id });

/** Returns "changed" | "same" | "not-member" | "no-role" | "last-admin". */
export async function changeRole(env, db, userId, slug, roleKey, actorEmail, scope = { owner: true }) {
  const m = await findMembership(db, userId, slug);
  if (!m || !inScope(scope, m.app_id)) return "not-member";
  const role = await db.prepare("SELECT id FROM roles WHERE app_id = ? AND key = ? AND status = 'approved'")
    .bind(m.app_id, roleKey).first();
  if (!role) return "no-role";
  if (m.key === roleKey) return "same";
  if (roleKey !== "admin" && (await isLastAdmin(db, m, scope))) return "last-admin";
  const now = nowIso();
  // The app's own group holds everyone with any role, so only user-management's group can change.
  const access = await selfAppChange(db, m.email, { willBeAdmin: roleKey === "admin", exceptAppId: m.app_id });
  await syncThenWrite(env, db, access, () => db.batch([
    db.prepare("UPDATE memberships SET role_id = ?, granted_by = ?, granted_at = ? WHERE user_id = ? AND app_id = ?")
      .bind(role.id, actorEmail, now, userId, m.app_id),
    auditStmt(db, { at: now, actor: actorEmail, action: "membership.changed", targetType: "user", targetId: userId, appId: m.app_id, details: { app: slug, from: m.key, to: roleKey } }),
  ]));
  return "changed";
}

/** Returns "removed" | "not-member" | "last-admin". */
export async function removeMembership(env, db, userId, slug, actorEmail, scope = { owner: true }) {
  const m = await findMembership(db, userId, slug);
  if (!m || !inScope(scope, m.app_id)) return "not-member";
  if (await isLastAdmin(db, m, scope)) return "last-admin";
  const now = nowIso();
  const access = [
    ...(m.access_group_id ? [{ app: appOf(m), remove: m.email }] : []),
    ...(await selfAppChange(db, m.email, { willBeAdmin: false, exceptAppId: m.app_id })),
  ];
  await syncThenWrite(env, db, access, () => db.batch([
    db.prepare("DELETE FROM memberships WHERE user_id = ? AND app_id = ?").bind(userId, m.app_id),
    auditStmt(db, { at: now, actor: actorEmail, action: "membership.removed", targetType: "user", targetId: userId, appId: m.app_id, details: { app: slug, role: m.key } }),
  ]));
  return "removed";
}

/**
 * Hard delete (D5): user, memberships and group memberships go; audit entries stay but the email
 * (as actor or inside details) becomes deleted-user-<id>. One atomic batch, deletion logged.
 */
export async function deleteUser(env, db, userId, actorEmail) {
  const user = await db.prepare("SELECT email FROM users WHERE id = ?").bind(userId).first();
  if (!user) return "not-found";
  const alias = `deleted-user-${userId}`;
  const memberships = await db.prepare("SELECT count(*) AS n FROM memberships WHERE user_id = ?").bind(userId).first("n");
  const { results: linked } = await db.prepare(
    `SELECT a.id, a.slug, a.access_group_id FROM memberships m JOIN apps a ON a.id = m.app_id
      WHERE m.user_id = ? AND a.access_group_id IS NOT NULL ORDER BY a.id`,
  ).bind(userId).all();
  const access = [
    ...linked.map((app) => ({ app, remove: user.email })),
    ...(await selfAppChange(db, user.email, { willBeAdmin: false, allApps: true })),
  ];
  await syncThenWrite(env, db, access, () => db.batch([
    db.prepare("DELETE FROM memberships WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM group_members WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM users WHERE id = ?").bind(userId),
    db.prepare("UPDATE audit_log SET actor = ? WHERE actor = ?").bind(alias, user.email),
    db.prepare("UPDATE audit_log SET details = replace(details, ?, ?) WHERE instr(details, ?) > 0").bind(user.email, alias, user.email),
    auditStmt(db, { actor: actorEmail, action: "user.deleted", targetType: "user", targetId: userId, details: { memberships } }),
  ]));
  return "deleted";
}

const STATUS_BADGE = { active: "badge-success", invited: "", disabled: "badge-danger" };
const DONE = { role: "user.done.role", removed: "user.done.removed", added: "user.done.added" };

export function userPage({ locale, env, detail, done, error, owner = true }) {
  const s = tr(locale);
  const { user, memberships, roles, history } = detail;
  const roleName = (r) => escapeHtml(locale === "en" ? r.name_en : r.name_fi);
  const rows = memberships.map((m) => {
    const options = roles.filter((r) => r.slug === m.slug)
      .map((r) => `<option value="${escapeHtml(r.key)}"${r.key === m.key ? " selected" : ""}>${roleName(r)}</option>`).join("");
    const base = `/users/${user.id}/apps/${escapeHtml(m.slug)}`;
    const invitation = user.status === "invited"
      ? `<a href="/users/${user.id}/invitation/${escapeHtml(m.slug)}">${s("user.showInvitation")}</a>` : "";
    return `<tr><td><a href="/apps/${escapeHtml(m.slug)}">${escapeHtml(m.name)}</a></td>
<td><form method="post" action="${base}/role" class="inline"><label class="visually-hidden" for="role-${escapeHtml(m.slug)}">${s("apps.col.role")}</label><select id="role-${escapeHtml(m.slug)}" name="role">${options}</select> <button type="submit" class="button-secondary">${s("user.changeRole")}</button></form></td>
<td class="nowrap">${escapeHtml(formatDateTime(m.granted_at, locale))}</td>
<td class="row-actions">${invitation}<form method="post" action="${base}/remove" class="inline"><button type="submit" class="button-danger">${s("user.removeFromApp")}</button></form></td></tr>`;
  }).join("");
  const appsHtml = memberships.length
    ? `<table><thead><tr><th scope="col">${s("audit.col.app")}</th><th scope="col">${s("apps.col.role")}</th><th scope="col">${s("apps.col.since")}</th><th scope="col"><span class="visually-hidden">${s("user.actions")}</span></th></tr></thead><tbody>${rows}</tbody></table>`
    : `<p class="empty">${s("user.noApps")}</p>`;
  const flash = done && DONE[done] ? `<div class="alert alert-success" role="status">${s(DONE[done])}</div>` : "";
  const errorHtml = error ? `<div class="alert" role="alert">${s(error)}</div>` : "";
  return shell({
    locale, env, current: "/users", title: user.display_name,
    content: `<p class="small"><a href="/users">← ${s("users.title")}</a></p>
<h1>${escapeHtml(user.display_name)}</h1>${flash}${errorHtml}
<dl class="facts"><dt>${s("users.col.email")}</dt><dd>${escapeHtml(user.email)}</dd>
<dt>${s("users.col.status")}</dt><dd><span class="badge ${STATUS_BADGE[user.status] ?? ""}">${s(`status.${user.status}`)}</span></dd>
<dt>${s("invite.field.locale")}</dt><dd>${s(`lang.${user.locale}`)}</dd>
<dt>${s("user.created")}</dt><dd>${escapeHtml(formatDateTime(user.created_at, locale))}</dd>
<dt>${s("users.col.lastSeen")}</dt><dd>${user.last_seen_at ? escapeHtml(formatDateTime(user.last_seen_at, locale)) : "–"}</dd></dl>
<h2>${s("users.col.apps")}</h2>${appsHtml}
<p><a class="button button-secondary" href="/users/invite?${escapeHtml(new URLSearchParams({ email: user.email, name: user.display_name }).toString())}">${s("user.addToApp")}</a></p>
<h2>${s("user.history")}</h2>${auditTable(locale, history, { showTarget: false })}
${owner ? `<h2>${s("user.delete.title")}</h2><p><a class="button button-danger" href="/users/${user.id}/delete">${s("user.delete.button")}</a></p>` : ""}`,
  });
}

export function deleteConfirmPage({ locale, env, user, memberships }) {
  const s = tr(locale);
  return shell({
    locale, env, current: "/users", title: t(locale, "user.delete.title"),
    content: `<p class="small"><a href="/users/${user.id}">← ${escapeHtml(user.display_name)}</a></p>
<h1>${s("user.delete.title")}</h1>
<div class="alert" role="alert"><p>${s("user.delete.warning", { name: user.display_name, email: user.email, count: memberships })}</p></div>
<form method="post" action="/users/${user.id}/delete" class="actions"><button type="submit" class="button-danger">${s("user.delete.confirm")}</button>
<a class="button button-secondary" href="/users/${user.id}">${s("user.delete.cancel")}</a></form>`,
  });
}
