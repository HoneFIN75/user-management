// Cloudflare Access sync (SPEC §7). Each linked app has an Access group "app:<slug>" holding the owners
// and every user with a role in the app. The group is updated BEFORE the database change; if the
// database write then fails, the group is put back. If Access fails, the database is not changed.
// The API token needs only "Access: Groups Edit" (decision 2026-12-19, option A). Adding the group
// to the app's Access policy is done once per app, outside this app.

const API = "https://api.cloudflare.com/client/v4";
const TIMEOUT_MS = 10_000;

export class AccessSyncError extends Error {
  constructor(reason) {
    super(`Access sync failed: ${reason}`);
    this.reason = reason;
  }
}

/**
 * Sync is on only in production and only with both settings. The ENVIRONMENT check is a second lock:
 * even if a preview somehow got the token, it could not change real Access groups.
 */
export const isAccessConfigured = (env) =>
  env.ENVIRONMENT === "production" && Boolean(env.CF_API_TOKEN && env.CF_ACCOUNT_ID);

export const groupName = (slug) => `app:${slug}`;

export function ownerEmails(env) {
  return String(env.OWNER_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
}

/** Owners plus members, lowercase, unique, sorted. Never empty (the API needs at least one rule). */
export function groupEmails(owners, members) {
  const all = [...new Set([...owners, ...members].map((e) => e.toLowerCase()))].sort();
  if (!owners.length || !all.length) throw new AccessSyncError("no_owners");
  return all;
}

async function call(env, method, path, body) {
  if (!isAccessConfigured(env)) throw new AccessSyncError("not_configured");
  let res;
  try {
    res = await fetch(`${API}/accounts/${env.CF_ACCOUNT_ID}${path}`, {
      method,
      headers: { Authorization: `Bearer ${env.CF_API_TOKEN}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new AccessSyncError("network");
  }
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok || !data?.success) {
    // Error codes only: never the token, never emails.
    console.error(JSON.stringify({ event: "access.api_error", method, status: res.status, codes: (data?.errors ?? []).map((e) => e.code) }));
    throw new AccessSyncError(`http_${res.status}`);
  }
  return data.result;
}

const groupBody = (slug, emails) => ({ name: groupName(slug), include: emails.map((email) => ({ email: { email } })) });

export const createGroup = (env, slug, emails) => call(env, "POST", "/access/groups", groupBody(slug, emails));
export const updateGroup = (env, groupId, slug, emails) =>
  call(env, "PUT", `/access/groups/${encodeURIComponent(groupId)}`, groupBody(slug, emails));
export const deleteGroup = (env, groupId) => call(env, "DELETE", `/access/groups/${encodeURIComponent(groupId)}`);

// This app's own identifier: its group holds the owners and every app admin (see scope.js).
const SELF_APP = "user-management";

/**
 * Emails that belong in the app's group, except disabled users: everyone with a role in the app;
 * for user-management itself, everyone who is an admin of any app (they manage their apps here).
 */
export async function memberEmails(db, app) {
  const sql = app.slug === SELF_APP
    ? `SELECT DISTINCT u.email FROM memberships m JOIN users u ON u.id = m.user_id JOIN roles r ON r.id = m.role_id
        WHERE r.key = 'admin' AND r.status = 'approved' AND u.status != 'disabled'`
    : "SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.app_id = ? AND u.status != 'disabled'";
  const stmt = db.prepare(sql);
  const { results } = await (app.slug === SELF_APP ? stmt : stmt.bind(app.id)).all();
  return results.map((r) => r.email);
}

async function isAdminAnywhere(db, email, exceptAppId) {
  const row = await db.prepare(
    `SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id JOIN roles r ON r.id = m.role_id
      WHERE u.email = ? AND u.status != 'disabled' AND r.key = 'admin' AND r.status = 'approved'
        AND (?2 IS NULL OR m.app_id != ?2) LIMIT 1`,
  ).bind(email, exceptAppId ?? null).first();
  return Boolean(row);
}

/**
 * The change to user-management's own group when a user gains or loses admin status overall.
 * willBeAdmin: the user has the admin role in the changed app after the change.
 * exceptAppId: the changed app (its current role is replaced); allApps: the user loses every role.
 */
export async function selfAppChange(db, email, { willBeAdmin, exceptAppId = null, allApps = false }) {
  const self = await db.prepare("SELECT id, slug, access_group_id FROM apps WHERE slug = ?").bind(SELF_APP).first();
  if (!self?.access_group_id) return [];
  const before = await isAdminAnywhere(db, email, null);
  const after = willBeAdmin || (!allApps && (await isAdminAnywhere(db, email, exceptAppId)));
  if (before === after) return [];
  return [{ app: self, ...(after ? { add: email } : { remove: email }) }];
}

async function revert(env, applied) {
  for (const a of [...applied].reverse()) {
    try {
      await updateGroup(env, a.app.access_group_id, a.app.slug, a.previous);
    } catch {
      console.error(JSON.stringify({ event: "access.revert_failed", app: a.app.slug }));
    }
  }
}

/**
 * Update the Access groups of the given linked apps, then run `write` (the database batch).
 * changes: [{ app: { id, slug, access_group_id }, add?: email, remove?: email }]
 * Any failure puts the groups that were already changed back, and the error is rethrown.
 */
export async function syncThenWrite(env, db, changes, write) {
  const owners = ownerEmails(env);
  const applied = [];
  try {
    for (const change of changes) {
      const previous = groupEmails(owners, await memberEmails(db, change.app));
      const next = new Set(previous);
      if (change.add) next.add(change.add.toLowerCase());
      if (change.remove && !owners.includes(change.remove.toLowerCase())) next.delete(change.remove.toLowerCase());
      await updateGroup(env, change.app.access_group_id, change.app.slug, [...next].sort());
      applied.push({ ...change, previous });
    }
  } catch (err) {
    await revert(env, applied);
    throw err;
  }
  try {
    return await write();
  } catch (err) {
    await revert(env, applied);
    throw err;
  }
}

/**
 * Create the app's Access group and store its id. Returns "linked" | "already" | "not-found" | "not-configured".
 * If storing the id fails, the new group is deleted again so nothing is left half done.
 */
export async function linkApp(env, db, slug, actorEmail, auditStmt) {
  const app = await db.prepare("SELECT id, slug, access_group_id FROM apps WHERE slug = ?").bind(slug).first();
  if (!app) return "not-found";
  if (app.access_group_id) return "already";
  if (!isAccessConfigured(env)) return "not-configured";
  const emails = groupEmails(ownerEmails(env), await memberEmails(db, app));
  const group = await createGroup(env, slug, emails);
  try {
    await db.batch([
      db.prepare("UPDATE apps SET access_group_id = ? WHERE id = ? AND access_group_id IS NULL").bind(group.id, app.id),
      auditStmt(db, { actor: actorEmail, action: "app.access_linked", targetType: "app", targetId: app.id, appId: app.id, details: { group: groupName(slug) } }),
    ]);
  } catch (err) {
    try { await deleteGroup(env, group.id); } catch { console.error(JSON.stringify({ event: "access.cleanup_failed", app: slug })); }
    throw err;
  }
  return "linked";
}
