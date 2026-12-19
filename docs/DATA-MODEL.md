# user-management – Data model

D1 (SQLite), databases `user-management-db` (production) and `user-management-db-preview` (previews),
both `jurisdiction: eu`. Created through migrations only. Timestamps are ISO 8601 UTC text.
Identifiers (status, role keys, actions) are English; display texts come from `locales/` or the
`name_fi` / `name_en` columns.

```
users ──< memberships >── apps ──< roles
  │                        │
  └──< group_members >── groups ──< group_grants >── apps / roles
audit_log (append-only)
```

## users
| Column | Type | Notes |
|---|---|---|
| id | INTEGER PK | |
| email | TEXT UNIQUE NOT NULL | stored lowercase, validated |
| display_name | TEXT NOT NULL | 1–100 chars |
| locale | TEXT NOT NULL | `fi` \| `en`, default `fi` |
| status | TEXT NOT NULL | `invited` \| `active` \| `disabled` |
| created_at | TEXT NOT NULL | |
| created_by | TEXT NOT NULL | actor email |
| invited_at | TEXT | invitation is *expired* in the UI if `status = invited` and older than 30 days (D4) |
| last_seen_at | TEXT | set when an app calls `getAccess` |

## apps
| Column | Type | Notes |
|---|---|---|
| id | INTEGER PK | |
| slug | TEXT UNIQUE NOT NULL | = Worker name, e.g. `cf-test` |
| name | TEXT NOT NULL | |
| url | TEXT NOT NULL | `https://<slug>.rikman.workers.dev` |
| access_group_id | TEXT | Cloudflare Access group `app:<slug>` |
| groups_enabled | INTEGER NOT NULL | 0/1, default 0 |
| created_at | TEXT NOT NULL | |

## roles
| Column | Type | Notes |
|---|---|---|
| id | INTEGER PK | |
| app_id | INTEGER NOT NULL FK apps | |
| key | TEXT NOT NULL | `viewer`, `editor`, `admin` or approved custom key; UNIQUE(app_id, key) |
| name_fi, name_en | TEXT NOT NULL | |
| description_fi, description_en | TEXT NOT NULL | |
| is_default | INTEGER NOT NULL | 1 for viewer/editor/admin |
| status | TEXT NOT NULL | `approved` \| `pending` \| `rejected` |
| rationale | TEXT | required for proposals |
| proposed_by | TEXT | actor email or `app:<slug>` |
| proposed_at | TEXT | |
| decided_by, decided_at, decision_note | TEXT | note required on rejection |

## memberships
| Column | Type | Notes |
|---|---|---|
| user_id | INTEGER FK users | PK(user_id, app_id) – one direct role per app (D3) |
| app_id | INTEGER FK apps | |
| role_id | INTEGER FK roles | must be `approved` and belong to the same app |
| granted_by | TEXT NOT NULL | |
| granted_at | TEXT NOT NULL | |

## groups
| Column | Type | Notes |
|---|---|---|
| id | INTEGER PK | |
| key | TEXT UNIQUE NOT NULL | e.g. `sfl-board` |
| name | TEXT NOT NULL | |
| description | TEXT | |
| created_at | TEXT NOT NULL | |

## group_members
PK(group_id, user_id), `added_by`, `added_at`.

## group_grants
PK(group_id, app_id), `role_id`, `granted_by`, `granted_at`. Allowed only when `apps.groups_enabled = 1`.

## audit_log (append-only, never updated)
| Column | Type | Notes |
|---|---|---|
| id | INTEGER PK | |
| at | TEXT NOT NULL | |
| actor | TEXT NOT NULL | email, `app:<slug>` or `system` |
| action | TEXT NOT NULL | e.g. `membership.changed` |
| target_type | TEXT NOT NULL | `user`, `app`, `role`, `group` |
| target_id | INTEGER | |
| app_id | INTEGER | for filtering by app |
| details | TEXT | JSON |

Indexes: `audit_log(at DESC)`, `audit_log(app_id, at DESC)`, `memberships(app_id)`, `roles(app_id, status)`.

## Derived values
- **Effective roles** of a user in an app = membership role ∪ roles from `group_grants` of the user's groups (only if `groups_enabled`).
- **Access group content** of an app = all users with any effective role and status ≠ `disabled`.
- **Seat count** = distinct users with status ≠ `disabled` (free plan limit 50, warning at 45).
