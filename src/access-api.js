// API for other apps (SPEC §9), reached only through a service binding (no public URL).
// The calling app is identified by the binding's props ({ app: "<slug>" }), which only someone allowed
// to deploy that app can set; a caller can therefore never ask about another app's roles.

import { isValidSlug } from "./apps.js";
import { nowIso } from "./db.js";
import { normaliseEmail } from "./invite.js";

const NONE = Object.freeze({ status: "none", roles: [] });
// last_seen_at is refreshed at most this often, so a busy app does not cost a D1 write per request.
const SEEN_INTERVAL = "-1 hour";

/**
 * The user's effective roles in the app: direct role + roles from groups (only if the app has groups on).
 * Unknown user, disabled user or no role → { status: "none", roles: [] } (no name or language leaked).
 * The first call for an invited user marks them active and logs `user.activated` as `app:<slug>`.
 */
export async function getAccessFor(db, appSlug, emailInput) {
  const email = normaliseEmail(emailInput);
  if (!email || !isValidSlug(appSlug)) return { ...NONE };

  const row = await db.prepare(
    `SELECT u.id AS user_id, u.display_name, u.locale, u.status, a.id AS app_id,
            (SELECT group_concat(key) FROM (
               SELECT r.key FROM memberships m JOIN roles r ON r.id = m.role_id
                WHERE m.user_id = u.id AND m.app_id = a.id AND r.status = 'approved'
               UNION
               SELECT r.key FROM group_grants g
                 JOIN group_members gm ON gm.group_id = g.group_id
                 JOIN roles r ON r.id = g.role_id
                WHERE gm.user_id = u.id AND g.app_id = a.id AND a.groups_enabled = 1 AND r.status = 'approved'
             )) AS roles
       FROM users u, apps a WHERE u.email = ? AND a.slug = ?`,
  ).bind(email, appSlug).first();
  if (!row || row.status === "disabled" || !row.roles) return { ...NONE };

  const now = nowIso();
  const writes = [
    db.prepare(
      `UPDATE users SET last_seen_at = ? WHERE id = ?
          AND (last_seen_at IS NULL OR last_seen_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '${SEEN_INTERVAL}'))`,
    ).bind(now, row.user_id),
  ];
  if (row.status === "invited") {
    writes.push(
      db.prepare("UPDATE users SET status = 'active' WHERE id = ? AND status = 'invited'").bind(row.user_id),
      db.prepare(
        `INSERT INTO audit_log (at, actor, action, target_type, target_id, app_id, details)
         SELECT ?, ?, 'user.activated', 'user', ?, ?, NULL WHERE changes() > 0`,
      ).bind(now, `app:${appSlug}`, row.user_id, row.app_id),
    );
  }
  await db.batch(writes);

  return {
    status: "active",
    roles: row.roles.split(",").sort(),
    displayName: row.display_name,
    locale: row.locale,
  };
}
