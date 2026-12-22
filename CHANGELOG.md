# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versioning: [SemVer](https://semver.org/).

## [Unreleased]

### Added
- The invite form lists an app's own approved roles (e.g. Pistepörssi's *Ylläpitäjä (luku)*, `admin_read`)
  under the app after the three default roles, so a user can be invited straight into such a role. With
  JavaScript the list shows only the chosen app's roles (`/app.js`); the server refuses a role the app does
  not have, or one still pending. Role keys may contain `_`.
- The audit log names `role.approved` in words (*Rooli hyväksyttiin* / *Role approved*).

## [0.6.0] – 2026-12-19

### Added
- **App admins** (SPEC §2): a user with the role *admin* in an app can use user-management for their
  own apps only: overview, apps, users, invitations (also as admin, D2), role changes, removals and
  the audit log, all limited to those apps. Registering apps, linking to Access, deleting users and
  the seat counter stay owner only.
- **Last admin rule (D2):** an app admin cannot remove the last admin of an app or give them another
  role; the owner can override.
- The Access group `app:user-management` now holds the owners and every app admin (not disabled) and
  is kept in sync when someone gains or loses the admin role, so app admins can pass Access.
  Nobody is invited to user-management directly.

### Security
- Every list and page is filtered by scope in SQL (`json_each` over the admin's app ids);
  other apps' users, roles and audit entries are not shown (404, not 403, so nothing is revealed).
- 16 new tests for the SPEC §2 rules including the denied cases. Break-tested 11 rules: apps list,
  role change, invitation, users list, user page and audit scope; last admin; only admins get in;
  delete owner only; the user-management group sync; no invitations to user-management.

### To do once
- Add the group `app:user-management` to the user-management Access policy (next to *Ylläpitäjät*).

## [0.5.0] – 2026-12-19

### Added
- **API for other apps** (SPEC §9): service binding entrypoint `AccessApi` with `getAccess(email)`,
  returning `{ status, roles, displayName, locale }` or `{ status: "none", roles: [] }` (D6).
  Roles = direct role + roles through groups when the app has groups enabled.
- The first `getAccess` for an invited user marks them **active** (SPEC §6.4) and logs `user.activated`
  as `app:<slug>`; `last_seen_at` is refreshed at most once an hour (keeps D1 writes low).

### Security
- The calling app is identified only by the binding's `props.app`, set in that app's configuration
  (only someone who can deploy it can set it). An app name given as an argument is ignored, so an app
  cannot read another app's roles. Missing or invalid `props.app` → error (fail closed).
- Unknown, disabled or role-less users get no name or language back.
- 9 new tests. Break-tested: props only, fail closed, disabled user, groups only when enabled,
  activation only for invited users, `last_seen_at` throttle.

## [0.4.0] – 2026-12-19

### Added
- **Cloudflare Access sync** (SPEC §7): *Link to Access* on the app page creates the Access group
  `app:<slug>` with the owners and everyone with a role in the app. After that, inviting, adding,
  removing and deleting users update the group in the same request. Role changes need no update.
- **Seat counter** on the overview: distinct people who can sign in (users not disabled, plus the owners) against the free limit of 50, warning from 45.
- Audit events `app.access_linked` and `access.sync_failed`.
- The invitation message for a linked app now includes the sign-in steps (one-time code).

### Security
- Access first, database second: if Cloudflare refuses or cannot be reached, nothing is saved and the
  user sees an error (502). If the database write fails after Access was changed, the groups are put back.
  A change that touches several apps (deleting a user) reverts the groups already changed.
- API token `CF_API_TOKEN` as a Worker secret with **only** *Access: Groups Edit* (option A). Adding a
  group to an app's Access policy is a one-off manual step per app, so the token cannot change apps or policies.
- Previews never change real Access groups: sync runs only when `ENVIRONMENT` is `production`, and
  previews get neither the token nor `CF_ACCOUNT_ID` in their configuration (two independent locks).
- Groups always contain the owners, so they are never empty (the API needs at least one rule).
- API errors are logged with status and error codes only; never the token or emails.
- 13 new tests with a fake Cloudflare API (no network in tests). Break-tested: revert after database
  failure, revert after partial Access failure, invitation without sync, owners in the group,
  configuration check, removal from the group.

## [0.3.1] – 2026-12-19

### Fixed
- The invitation message gave sign-in steps (one-time code) even for apps not linked to Cloudflare Access,
  such as the public cf-test, which opens without signing in. Now the message has the sign-in steps only
  when the app is linked to Access; otherwise just the link. The warning on the invitation page says so.

## [0.3.0] – 2026-12-19

### Added
- **Invite a user** (`/users/invite`): email, name, language, app, role. Creates the user (`invited`) with
  the role, or adds an existing user to another app without changing their details. A user who already
  has a role in the app gives 409.
- **Ready invitation message** (`/users/<id>/invitation/<app>`) in the invitee's language (decision A):
  subject and text with **Copy** and **Open in email** (`mailto:`). Warns when the app is not linked to
  Cloudflare Access yet.
- **User page** (`/users/<id>`): details, apps with role change and *Remove from app*, history,
  link to the invitation while the user is invited.
- **Delete a user** (`/users/<id>/delete`, confirmation first, D5): user, memberships and group
  memberships are deleted; audit entries stay with the email replaced by `deleted-user-<id>`.
- **Audit log** (`/audit`): newest first, filters by app and event, 100 entries per page.
  The overview shows the five latest changes.
- Audit events `user.invited`, `membership.added`, `membership.changed` (from → to),
  `membership.removed`, `user.deleted`, each written in the same D1 batch as the change.

### Security
- CSP now allows `script-src 'self'` for one small script (`/app.js`, the copy button); still no inline scripts.
- Audit details never contain email addresses (entries link to users by id).
- 23 new tests, including the denied and CSRF cases for every new route. Break-tested: invitation audit
  entry, anonymisation of actor and details, CSP, duplicate membership, no-op role change.

### Not yet
- Memberships do not control access to the apps until the Access sync (next PR); the invitation page warns about it.
- App admins (SPEC §2) and the *last admin* rule (D2) come with the app-admin PR; until then only owners can act.

## [0.2.0] – 2026-12-19

### Added
- **Apps** (`/apps`): list with address, user count and Access status; owner registers an app
  (identifier = Worker name, name). Registration creates the three default roles
  (*viewer / editor / admin*, names and descriptions in fi + en) and an `app.registered` audit entry
  in one atomic D1 batch. A duplicate identifier gives 409 and changes nothing.
- **App detail** (`/apps/<slug>`): address, Access status (*not linked yet* until the Access sync PR),
  groups on/off, users with role and status, roles with descriptions and user counts.
- **Users** (`/users`): list with search (name or email), filters by status and app; invitations older
  than 30 days are shown as *Invitation expired* (D4).
- **Sign out** link in the navigation: Cloudflare Access logout (`/cdn-cgi/access/logout`),
  which ends the session in every Access app.
- Overview shows the number of apps and users.
- The language switch works on every page and keeps the other query parameters.
- Rikman Base components in `src/styles.js`: table, form fields, buttons, badges, alerts, KPI cards, filters.

### Security
- CSRF check for every POST (Origin, or `Sec-Fetch-Site: same-origin` when Origin is `null`).
- Form bodies limited to 8 KB (413); names must be one line, 1–100 characters; identifiers checked
  against the Worker-name pattern on the server.
- Search uses `instr()` instead of `LIKE`: no D1 pattern-length limit, `%` and `_` are plain characters.
- 23 new tests, including the denied cases for every new route (SPEC §2). Break-tested: CSRF,
  owner check, audit entry, size limit, sign-out link.

## [0.1.1] – 2026-12-19

### Security
- `ACCESS_AUD` is now required: a missing or different Access audience is rejected (fail closed).
- Production and previews are behind the Cloudflare Access application `user-management`.
- Identity falls back to verifying the `Cf-Access-Jwt-Assertion` JWT (`jose`, team keys, issuer, audience, expiry) when `ctx.access` is missing, which is the case on preview URLs. New dependency: `jose` (MIT), recommended by the Cloudflare docs for this.
- `ACCESS_TEAM_DOMAIN` setting.
- Rejected sign-ins are logged with the reason (`no_access_context`, `audience_mismatch`, `identity_error`, `no_email`) and the audience seen; emails are never logged.

## [0.1.0] – 2026-12-19

### Added
- Specification (`docs/SPEC.md`) with decisions D1–D6 and data model (`docs/DATA-MODEL.md`).
- Skeleton from the cf-test template: Workers + D1 config with separate preview database, CI, Dependabot.
- Sign-in through Cloudflare Access (`src/auth.js`, fail closed, optional audience check) and owner check (`OWNER_EMAILS`).
- Overview page with the Rikman Base look, Finnish/English UI and language switch.
- Migration `0001_initial_schema.sql`: users, apps, roles, memberships, groups, group members, group grants, audit log.
- 19 tests: identity, owner check, 401/403/404, schema, i18n.
