// Users list with search and filters. Owner only for now (SPEC §2, §8).

import { isValidSlug } from "./apps.js";
import { scopeParam } from "./scope.js";
import { formatDateTime, t } from "./i18n.js";
import { escapeHtml, shell, tr } from "./layout.js";

// An invitation not used within this many days is shown as expired (D4). Nothing is deleted.
export const INVITE_EXPIRY_DAYS = 30;

export const STATUS_FILTERS = ["active", "invited", "expired", "disabled"];
const MAX_QUERY = 100;
const MAX_ROWS = 500;

/** Read filters from the query string; unknown or malformed values are ignored. */
export function readFilters(searchParams) {
  const q = String(searchParams.get("q") ?? "").trim().slice(0, MAX_QUERY);
  const status = searchParams.get("status");
  const app = searchParams.get("app");
  return {
    q,
    status: STATUS_FILTERS.includes(status) ? status : "",
    app: isValidSlug(app) ? app : "",
  };
}

export async function listUsers(db, filters, scope) {
  const { results } = await db.prepare(
    `WITH shown AS (
       SELECT u.*,
              CASE WHEN u.status = 'invited' AND u.invited_at IS NOT NULL
                        AND u.invited_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?1)
                   THEN 'expired' ELSE u.status END AS shown_status
         FROM users u)
     SELECT s.id, s.email, s.display_name, s.shown_status, s.last_seen_at,
            (SELECT group_concat(name, ', ') FROM (
               SELECT a.name FROM memberships m JOIN apps a ON a.id = m.app_id
                WHERE m.user_id = s.id AND (?5 IS NULL OR a.id IN (SELECT value FROM json_each(?5)))
                ORDER BY a.name COLLATE NOCASE)) AS apps
       FROM shown s
      -- instr() instead of LIKE: no pattern-length limit in D1, and % and _ are plain characters.
      WHERE (?2 = '' OR instr(lower(s.email), lower(?2)) > 0 OR instr(lower(s.display_name), lower(?2)) > 0)
        AND (?3 = '' OR s.shown_status = ?3)
        AND (?4 = '' OR EXISTS (SELECT 1 FROM memberships m JOIN apps a ON a.id = m.app_id
                                 WHERE m.user_id = s.id AND a.slug = ?4))
        AND (?5 IS NULL OR EXISTS (SELECT 1 FROM memberships m
                                    WHERE m.user_id = s.id AND m.app_id IN (SELECT value FROM json_each(?5))))
      ORDER BY s.display_name COLLATE NOCASE
      LIMIT ${MAX_ROWS}`,
  ).bind(`-${INVITE_EXPIRY_DAYS} days`, filters.q, filters.status, filters.app, scopeParam(scope)).all();
  return results;
}

const STATUS_BADGE = { active: "badge-success", invited: "", expired: "badge-warning", disabled: "badge-danger" };

/** Number of users in scope (all users for the owner). */
export async function countUsers(db, scope) {
  return db.prepare(
    `SELECT count(*) AS n FROM users u WHERE ?1 IS NULL OR EXISTS (
       SELECT 1 FROM memberships m WHERE m.user_id = u.id AND m.app_id IN (SELECT value FROM json_each(?1)))`,
  ).bind(scopeParam(scope)).first("n");
}

export function usersPage({ locale, env, users, filters, apps, total, done }) {
  const s = tr(locale);
  const option = (value, label, selected) =>
    `<option value="${escapeHtml(value)}"${value === selected ? " selected" : ""}>${label}</option>`;
  const filtersForm = `<form method="get" action="/users" class="filters" role="search">
<div class="field"><label for="q">${s("users.filter.search")}</label><input id="q" name="q" type="search" value="${escapeHtml(filters.q)}" maxlength="100"></div>
<div class="field"><label for="status">${s("users.filter.status")}</label><select id="status" name="status">${option("", s("users.filter.all"), filters.status)}${STATUS_FILTERS.map((v) => option(v, s(`status.${v}`), filters.status)).join("")}</select></div>
<div class="field"><label for="app">${s("users.filter.app")}</label><select id="app" name="app">${option("", s("users.filter.all"), filters.app)}${apps.map((a) => option(a.slug, escapeHtml(a.name), filters.app)).join("")}</select></div>
<button type="submit">${s("users.filter.apply")}</button></form>`;
  const rows = users.map((u) => `<tr><td><a href="/users/${u.id}">${escapeHtml(u.display_name)}</a></td><td>${escapeHtml(u.email)}</td>
<td><span class="badge ${STATUS_BADGE[u.shown_status] ?? ""}">${s(`status.${u.shown_status}`)}</span></td>
<td>${escapeHtml(u.apps ?? "–")}</td><td>${u.last_seen_at ? escapeHtml(formatDateTime(u.last_seen_at, locale)) : "–"}</td></tr>`).join("");
  let body;
  if (total === 0) body = `<p class="empty">${s("users.empty")}</p>`;
  else if (!users.length) body = `<p class="empty">${s("users.noMatches")}</p>`;
  else {
    body = `<p class="muted small" role="status">${s("users.count", { shown: users.length, total })}</p>
<table><thead><tr><th scope="col">${s("users.col.name")}</th><th scope="col">${s("users.col.email")}</th><th scope="col">${s("users.col.status")}</th><th scope="col">${s("users.col.apps")}</th><th scope="col">${s("users.col.lastSeen")}</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  return shell({
    locale, env, current: "/users", title: t(locale, "users.title"),
    content: `<div class="page-head"><h1>${s("users.title")}</h1><a class="button" href="/users/invite">${s("invite.title")}</a></div>${done === "deleted" ? `<div class="alert alert-success" role="status">${s("user.done.deleted")}</div>` : ""}${filtersForm}${body}`,
  });
}
