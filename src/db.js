// Small database helpers shared by the features.

/** Current time as ISO 8601 UTC without milliseconds, the format used in every table. */
export const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

/**
 * Audit entry as a prepared statement, to be put into the same db.batch() as the change itself
 * (a batch is one transaction: the change and its log entry succeed or fail together).
 * Details must never contain an email address: entries are linked to users by id (D5).
 */
export function auditStmt(db, { at, actor, action, targetType, targetId = null, appId = null, details = null }) {
  return db.prepare(
    "INSERT INTO audit_log (at, actor, action, target_type, target_id, app_id, details) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind(at ?? nowIso(), actor, action, targetType, targetId, appId, details === null ? null : JSON.stringify(details));
}

/** Positive integer id from a path segment, or null. */
export function parseId(text) {
  return /^[1-9]\d{0,15}$/.test(text) ? Number(text) : null;
}
