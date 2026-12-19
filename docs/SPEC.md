# user-management – Functional specification

Status: **approved** (v0.2, 2026-12-19). Decisions D1–D6 are listed at the end.

## 1. Purpose

One place to manage **who can use which app and with which role**, for all apps built on the
Cloudflare account (`*.rikman.workers.dev`).

- Cloudflare Access decides **who gets in** (sign-in, allowed users).
- user-management decides **what a signed-in user may do inside an app** (roles), and keeps
  Access in sync so that adding or removing a user in one place takes effect everywhere.

**Success criteria**
- Adding a user to an app takes under a minute and needs no Cloudflare dashboard visit.
- Removing a user blocks their access to that app immediately (Access group updated).
- Every change can be traced: who, what, when.
- Cost €0 (Workers Free, D1 Free, Zero Trust Free ≤ 50 users).

## 2. Users of this app and their rights

| Actor | How identified | Can do |
|---|---|---|
| **Owner** (Tuomo) | Email in the `OWNER_EMAILS` setting, signed in via Access | Everything: all apps, users, roles, groups; approves or rejects role proposals |
| **App admin** | Has role `admin` in an app | Only for their own app(s): invite users, change roles (including making another user `admin`), remove users, propose new roles. Cannot remove the last `admin` of an app, cannot touch other apps, cannot approve roles, cannot give themselves rights elsewhere (D2) |
| **Other apps** | Service binding (internal, not over the internet) | Ask a user's roles in that app; propose a new role |
| Everyone else | – | Nothing; the whole app is behind Cloudflare Access |

App admins reach this app through the Access group `app:user-management`, which holds the owners and
every app admin and is synced automatically (0.6.0). Nobody is invited to user-management directly.

## 3. Sign-in

- The whole Worker (production **and** previews) is behind Cloudflare Access.
- Login methods: email one-time PIN (valid 10 min) and passkey. The invited user picks the method
  at first sign-in; a passkey can be registered after the first OTP sign-in.
- The app reads the identity with `ctx.access.getIdentity()` and never trusts a plain email header.
- No passwords are stored anywhere.

## 4. Roles

- Every app gets three **default roles**: `viewer`, `editor`, `admin` (UI: *Katselija / Muokkaaja / Ylläpitäjä*).
- A user has **one direct role per app** (D3). Groups can add roles (section 5).
- **New roles** can be *proposed* by an app (via the API) or by an app admin (via the UI).
  A proposal must contain: key, name (fi + en), description (fi + en) and **rationale (why it is needed)**.
  Proposals missing any of these are rejected automatically with a clear error.
- A proposed role is unusable until the owner **approves** it. Rejection requires a note.
  Both are written to the audit log.

## 5. Groups (optional per app)

- Global groups, e.g. *SFL board*, with members.
- A group can be granted a role in an app **only if that app has groups enabled** (`groups_enabled`).
- A user's effective roles in an app = direct role + roles granted through groups.

## 6. Invitations (decision A: sent by a person, €0)

1. Owner or app admin fills in: email, name, language (fi/en), app, role.
2. user-management creates the user (status `invited`), adds the role and updates the app's Access group.
3. It shows a ready invitation message in the invitee's language (link to the app + how to sign in),
   with **Copy** and **Open in email** (`mailto:`) buttons. The admin sends it from their own email.
4. On first successful sign-in to any app the status becomes `active`.
5. Invitations not used within **30 days** are flagged as *expired* in the UI. Nothing is deleted
   automatically; the owner or app admin decides (D4). No cron trigger is needed.

## 7. Cloudflare Access sync

- Each registered app that requires sign-in is *linked* once (button on the app page). Linking creates
  the Access group `app:<slug>` containing the owners and every user with any role in it.
  Public apps are not linked.
- The API token has only *Access: Groups Edit* (decision 2026-12-19, option A). Adding the group to the
  app's Access policy is a one-off manual step per app. Previews have no token and never change Access.
- The app's Access policy allows that group (plus the *Ylläpitäjät* admin group).
- Any change to memberships or group grants updates the Access group in the same request.
  If the Access API call fails, the database change is rolled back and an error is shown
  (Access and the database must never disagree).
- A **seat counter** shows how many distinct users exist versus the free limit of 50, with a warning at 45.

## 8. Views (UI default Finnish, switchable to English)

| View | Owner | App admin |
|---|---|---|
| Overview: seat counter, pending role proposals, latest changes | ✓ | own apps only |
| Users: list with search/filter (app, status), user detail (apps, roles, groups, history) | ✓ | users of own apps |
| Invite user | ✓ | to own apps |
| Apps: list, detail (members, roles, groups on/off, Access status), register new app | ✓ | own apps (no registration) |
| Role proposals: approve / reject with note | ✓ | see own proposals |
| Groups | ✓ | – |
| Audit log with filters | ✓ | own apps |

## 9. API for other apps (service binding RPC)

Other Workers bind to the `AccessApi` entrypoint with a service binding (no public endpoint, no cost):

```jsonc
"services": [{ "binding": "USER_MANAGEMENT", "service": "user-management",
               "entrypoint": "AccessApi", "props": { "app": "<slug>" } }]
```

| Method | Returns |
|---|---|
| `getAccess(email)` | `{ status, roles: ["editor", …], displayName, locale }` or `{ status: "none", roles: [] }` (D6). The app is identified by the binding's `props.app`, never by an argument. |
| `proposeRole(appSlug, proposal)` | `{ id, status: "pending" }` or a validation error |

Note: a *Preview* of another app always calls the **production** user-management
(Cloudflare limitation), so previews see real roles but cannot change them.

Apps use a small shared `auth` module (in the template) that calls `getAccess`. If the sign-in
provider is ever replaced, only that module and user-management change.

## 10. Audit log

Every change is logged: time, actor email, action, target, details (JSON).
Examples: `user.invited`, `membership.changed`, `membership.removed`, `role.proposed`,
`role.approved`, `role.rejected`, `group.member_added`, `app.registered`, `access.sync_failed`.

## 11. Personal data

Stored: email, display name, language, status, timestamps, audit entries.
Not stored: passwords, IP addresses, sign-in tokens.
Data is in the EU (D1 `jurisdiction: eu`).

**Deleting a user (D5):** the user and all memberships, group memberships and Access group entries
are deleted permanently. Audit entries are kept, but the user's email in them (as actor or target)
is replaced with `deleted-user-<id>`. The deletion itself is logged.

## 12. Non-functional

- Bilingual UI (fi default, en), all texts in `locales/`.
- Same security baseline as the template (CSP, CSRF, validation, parameterised SQL, escaping),
  plus authorisation checks on **every** request and a test per rule in section 2.
- All Cloudflare API credentials as Worker secrets with the minimum permissions needed.

## 13. Delivery plan (one PR each)

1. This specification and the data model (no code)
2. Skeleton from the template: config, i18n, CI, auth module, owner check, `/health`, migration 0001
3. Users, apps, memberships, invitations, audit log
4. Access sync (API token, seat counter)
5. RPC API + cf-test as the first client
6. Role proposals and approval
7. Groups
8. Design system / UI polish

## 14. Decisions

| # | Topic | Decision (2026-12-19) |
|---|---|---|
| D1 | Look | A new neutral **base theme**, saved as a reusable design system for later apps |
| D2 | App admins | An app admin can make another user `admin` of the same app; the last `admin` cannot be removed; the owner can always override |
| D3 | Roles per app | One direct role per user per app |
| D4 | Unused invitations | Flagged as expired after 30 days; no automatic deletion |
| D5 | Deleting a user | Hard delete; audit entries anonymised to `deleted-user-<id>` |
| D6 | User details for apps | `getAccess` also returns `displayName` and `locale` |
