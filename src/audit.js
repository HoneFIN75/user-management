// Audit log view (SPEC §10). Entries are written by each feature in the same batch as the change.

import { isValidSlug } from "./apps.js";
import { scopeParam } from "./scope.js";
import { formatDateTime, t } from "./i18n.js";
import { escapeHtml, shell, tr } from "./layout.js";

export const ACTIONS = ["app.registered", "app.access_linked", "access.sync_failed", "user.invited", "membership.added", "membership.changed", "membership.removed", "user.deleted", "role.approved"];
const PAGE_SIZE = 100;

export function readAuditFilters(searchParams) {
  const app = searchParams.get("app");
  const action = searchParams.get("action");
  const before = Number(searchParams.get("before"));
  return {
    app: isValidSlug(app) ? app : "",
    action: ACTIONS.includes(action) ? action : "",
    before: Number.isSafeInteger(before) && before > 0 ? before : 0,
  };
}

/** Entries in scope: an app admin sees only entries of their own apps (entries without an app are owner only). */
export async function listAudit(db, { app = "", action = "", before = 0, userId = 0, limit = PAGE_SIZE, scope } = {}) {
  const { results } = await db.prepare(
    `SELECT l.id, l.at, l.actor, l.action, l.target_type, l.target_id, l.details,
            a.name AS app_name, a.slug AS app_slug, u.display_name AS user_name
       FROM audit_log l
       LEFT JOIN apps a ON a.id = l.app_id
       LEFT JOIN users u ON l.target_type = 'user' AND u.id = l.target_id
      WHERE (?1 = '' OR a.slug = ?1) AND (?2 = '' OR l.action = ?2)
        AND (?3 = 0 OR l.id < ?3) AND (?4 = 0 OR (l.target_type = 'user' AND l.target_id = ?4))
        AND (?6 IS NULL OR l.app_id IN (SELECT value FROM json_each(?6)))
      ORDER BY l.id DESC LIMIT ?5`,
  ).bind(app, action, before, userId, limit, scopeParam(scope)).all();
  return results;
}

/** Human-readable details: role changes as "from → to", other known keys as values. */
function describe(locale, entry) {
  let d;
  try { d = JSON.parse(entry.details ?? "null"); } catch { return ""; }
  if (!d || typeof d !== "object") return "";
  const role = (key) => (["viewer", "editor", "admin"].includes(key) ? t(locale, `roles.${key}`) : String(key));
  if (d.from && d.to) return `${role(d.from)} → ${role(d.to)}`;
  if (d.role) return role(d.role);
  if (d.group) return String(d.group);
  if (d.operation) return [d.operation, d.app, d.reason].filter(Boolean).join(" · ");
  return "";
}

function target(locale, e) {
  if (e.target_type === "user") {
    return e.user_name
      ? `<a href="/users/${e.target_id}">${escapeHtml(e.user_name)}</a>`
      : escapeHtml(t(locale, "audit.deletedUser", { id: e.target_id }));
  }
  if (e.target_type === "app" && e.app_slug) return `<a href="/apps/${escapeHtml(e.app_slug)}">${escapeHtml(e.app_name)}</a>`;
  return escapeHtml(`${e.target_type} ${e.target_id ?? ""}`);
}

export function auditTable(locale, entries, { showTarget = true } = {}) {
  const s = tr(locale);
  if (!entries.length) return `<p class="empty">${s("audit.empty")}</p>`;
  const actionLabel = (a) => (ACTIONS.includes(a) ? s(`audit.action.${a}`) : escapeHtml(a));
  const rows = entries.map((e) => `<tr><td class="nowrap">${escapeHtml(formatDateTime(e.at, locale))}</td><td>${actionLabel(e.action)}</td>
${showTarget ? `<td>${target(locale, e)}</td>` : ""}<td>${e.app_name ? escapeHtml(e.app_name) : "–"}</td><td>${escapeHtml(describe(locale, e))}</td><td>${escapeHtml(e.actor)}</td></tr>`).join("");
  return `<table><thead><tr><th scope="col">${s("audit.col.at")}</th><th scope="col">${s("audit.col.action")}</th>${showTarget ? `<th scope="col">${s("audit.col.target")}</th>` : ""}<th scope="col">${s("audit.col.app")}</th><th scope="col">${s("audit.col.details")}</th><th scope="col">${s("audit.col.actor")}</th></tr></thead><tbody>${rows}</tbody></table>`;
}

export function auditPage({ locale, env, entries, filters, apps }) {
  const s = tr(locale);
  const opt = (value, label, current) =>
    `<option value="${escapeHtml(value)}"${value === current ? " selected" : ""}>${label}</option>`;
  const form = `<form method="get" action="/audit" class="filters">
<div class="field"><label for="app">${s("audit.col.app")}</label><select id="app" name="app">${opt("", s("users.filter.all"), filters.app)}${apps.map((a) => opt(a.slug, escapeHtml(a.name), filters.app)).join("")}</select></div>
<div class="field"><label for="action">${s("audit.col.action")}</label><select id="action" name="action">${opt("", s("users.filter.all"), filters.action)}${ACTIONS.map((a) => opt(a, s(`audit.action.${a}`), filters.action)).join("")}</select></div>
<button type="submit">${s("users.filter.apply")}</button></form>`;
  const last = entries.at(-1);
  const olderHref = last && `/audit?${new URLSearchParams({ app: filters.app, action: filters.action, before: String(last.id) })}`;
  const next = entries.length === PAGE_SIZE && last
    ? `<p><a href="${escapeHtml(olderHref)}">${s("audit.older")}</a></p>` : "";
  return shell({
    locale, env, current: "/audit", title: t(locale, "audit.title"),
    content: `<h1>${s("audit.title")}</h1>${form}${auditTable(locale, entries)}${next}`,
  });
}
