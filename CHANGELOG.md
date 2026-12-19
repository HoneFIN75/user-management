# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versioning: [SemVer](https://semver.org/).

## [Unreleased]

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
