-- Initial schema for user-management. See docs/DATA-MODEL.md.
-- Timestamps are ISO 8601 UTC text. Identifiers (status, keys, actions) are English.

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT    NOT NULL UNIQUE CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 254),
  display_name  TEXT    NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100),
  locale        TEXT    NOT NULL DEFAULT 'fi' CHECK (locale IN ('fi', 'en')),
  status        TEXT    NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'disabled')),
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  created_by    TEXT    NOT NULL,
  invited_at    TEXT,
  last_seen_at  TEXT
);

CREATE TABLE IF NOT EXISTS apps (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  slug             TEXT    NOT NULL UNIQUE CHECK (length(slug) BETWEEN 1 AND 63),
  name             TEXT    NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  url              TEXT    NOT NULL,
  access_group_id  TEXT,
  groups_enabled   INTEGER NOT NULL DEFAULT 0 CHECK (groups_enabled IN (0, 1)),
  created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS roles (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  app_id          INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  key             TEXT    NOT NULL CHECK (length(key) BETWEEN 1 AND 40),
  name_fi         TEXT    NOT NULL,
  name_en         TEXT    NOT NULL,
  description_fi  TEXT    NOT NULL,
  description_en  TEXT    NOT NULL,
  is_default      INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  status          TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('approved', 'pending', 'rejected')),
  rationale       TEXT,
  proposed_by     TEXT,
  proposed_at     TEXT,
  decided_by      TEXT,
  decided_at      TEXT,
  decision_note   TEXT,
  UNIQUE (app_id, key)
);
CREATE INDEX IF NOT EXISTS idx_roles_app_status ON roles (app_id, status);

CREATE TABLE IF NOT EXISTS memberships (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app_id      INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  role_id     INTEGER NOT NULL REFERENCES roles(id),
  granted_by  TEXT    NOT NULL,
  granted_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (user_id, app_id)
);
CREATE INDEX IF NOT EXISTS idx_memberships_app ON memberships (app_id);

CREATE TABLE IF NOT EXISTS groups (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  key          TEXT    NOT NULL UNIQUE CHECK (length(key) BETWEEN 1 AND 40),
  name         TEXT    NOT NULL,
  description  TEXT,
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS group_members (
  group_id  INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  added_by  TEXT    NOT NULL,
  added_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE IF NOT EXISTS group_grants (
  group_id    INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  app_id      INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  role_id     INTEGER NOT NULL REFERENCES roles(id),
  granted_by  TEXT    NOT NULL,
  granted_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (group_id, app_id)
);

-- Append-only: rows are never updated except to anonymise a deleted user (decision D5).
CREATE TABLE IF NOT EXISTS audit_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  at           TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  actor        TEXT    NOT NULL,
  action       TEXT    NOT NULL,
  target_type  TEXT    NOT NULL CHECK (target_type IN ('user', 'app', 'role', 'group')),
  target_id    INTEGER,
  app_id       INTEGER,
  details      TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log (at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_app_at ON audit_log (app_id, at DESC);
