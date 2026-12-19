# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versioning: [SemVer](https://semver.org/).

## [Unreleased]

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
