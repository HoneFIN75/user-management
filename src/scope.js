// Who may manage what (SPEC §2): the owner manages everything; an app admin (role `admin` in an app,
// user not disabled) manages only their own apps. Everyone else gets nothing.

import { isOwner } from "./auth.js";

// This app's own identifier. Its Access group holds the owners and every app admin, computed
// automatically; nobody is invited to it directly.
export const SELF_APP = "user-management";

/** { owner: true } or { owner: false, appIds: [..] }, or null if the actor may not use this app. */
export async function getScope(env, actor) {
  if (!actor) return null;
  if (isOwner(actor, env)) return { owner: true, appIds: null };
  const { results } = await env.DB.prepare(
    `SELECT DISTINCT m.app_id FROM memberships m
       JOIN users u ON u.id = m.user_id JOIN roles r ON r.id = m.role_id
      WHERE u.email = ? AND u.status != 'disabled' AND r.key = 'admin' AND r.status = 'approved'`,
  ).bind(actor.email).all();
  if (!results.length) return null;
  return { owner: false, appIds: results.map((r) => r.app_id) };
}

/** SQL parameter for "app id is in scope": null for the owner (no limit), else a JSON array for json_each(). */
export const scopeParam = (scope) => (!scope || scope.owner ? null : JSON.stringify(scope.appIds));

export const inScope = (scope, appId) => Boolean(scope && (scope.owner || scope.appIds.includes(appId)));
