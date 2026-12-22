# Security

Reviewed for every significant change. Status: ✅ in place · ⚠️ known gap · ➖ not yet applicable.

## Review 2026-12-19 (version 0.6.0)

| # | Area | Requirement | Implementation | Test | Status |
|---|---|---|---|---|---|
| 1 | Authentication | Only Cloudflare Access identities; fail closed | `getActor()`: `ctx.access.getIdentity()`, else the `Cf-Access-Jwt-Assertion` JWT verified with `jose` (team keys, issuer, audience, expiry, RS256); anything else → null → 401 | `getActor()` tests incl. forged/expired/foreign JWTs (break-tested) | ✅ |
| 2 | Access audience | Token must belong to this Access application | `ACCESS_AUD` required and compared; missing → fail closed | 3 audience tests | ✅ |
| 3 | Authorisation | SPEC §2 on every request | `getScope()` before routing: owner, or app admin limited to own apps (SQL-filtered lists, `inScope()` per action, owner-only actions); everyone else 403 | 16 app-admin tests + earlier 403/404 tests (break-tested) | ✅ |
| 4 | Route discovery | Non-owners cannot probe which paths exist | 403 before routing | unknown-path test | ✅ |
| 5 | XSS | All data and translated text escaped; CSP | `escapeHtml()`; CSP `default-src 'none'; script-src 'self'` (only `/app.js`, no inline scripts) | escaping tests; CSP test (break-tested) | ✅ |
| 6 | Security headers | Same baseline as the template | `SECURITY_HEADERS` on every response incl. 401/500 | 401 test checks CSP | ✅ |
| 7 | Data integrity | Lowercase unique emails, valid statuses/locales | CHECK and UNIQUE constraints in migration 0001 | lowercase test | ✅ |
| 8 | Data location | EU | D1 `jurisdiction: eu` | – | ✅ |
| 9 | Environment separation | Previews never touch production data | Separate preview database | – | ✅ |
| 10 | Secrets | None in code or repo; least privilege | `CF_API_TOKEN` only as a Worker secret (production only), permission *Access: Groups Edit* only; never logged | – | ✅ |
| 11 | Dependencies / supply chain | Same as template | `npm audit` in CI, Dependabot, SHA-pinned actions, `allowScripts` | CI | ✅ |
| 12 | CSRF | POST only from same origin | `isSameOrigin()`: Origin must match; `Origin: null` only with `Sec-Fetch-Site: same-origin` | 4 rejected + 1 accepted case (break-tested) | ✅ |
| 14 | Access in front of the Worker | Production and previews behind Cloudflare Access | Access app `user-management` (destination: the Worker), group *Ylläpitäjät*, OTP or passkey, 24 h session | verified in browser | ✅ |
| 13 | Audit log | Every change logged in the same request | Every write (`app.registered`, `user.invited`, `membership.added/changed/removed`, `user.deleted`) is in the same atomic D1 batch as the change; details hold no emails | audit tests (break-tested) | ✅ |
| 15 | Input validation | Server-side checks, size limit | Body ≤ 8 KB (413); identifier = Worker-name pattern; name one line, 1–100 chars; unknown filter values ignored; search with `instr()` (no LIKE patterns) | validation, 413 and filter tests (break-tested) | ✅ |
| 17 | Personal data deletion (D5) | Hard delete; audit anonymised | User, memberships, group memberships deleted; email in audit actor/details replaced by `deleted-user-<id>`; one batch | deletion test (break-tested) | ✅ |
| 18 | Access sync | Access and the database never disagree | Access group updated first; database batch only after success; groups reverted if the batch fails or another app's update fails; failures logged as `access.sync_failed`; previews: no token and code requires `ENVIRONMENT=production` | 13 tests with a fake API (break-tested) | ✅ |
| 20 | Access policy link | Group must be in the app's Access policy | Manual one-off step per app (token deliberately cannot edit policies); the app page reminds | – | ⚠️ manual |
| 19 | App admins and last-admin rule (D2) | App admins limited to their apps; last admin cannot be removed | Scope checks; `isLastAdmin()` for non-owners (owner overrides); group `app:user-management` = owners + app admins, synced | app-admin tests (break-tested) | ✅ |
| 21 | API for other apps | Only via service binding; an app sees only its own roles | `AccessApi` entrypoint, app from `ctx.props.app` (set in the caller's deploy config), argument ignored, fail closed without props; no data for unknown/disabled/role-less users | 9 tests (break-tested) | ✅ |
| 16 | Sign-out | Users can end their session | Link to `/cdn-cgi/access/logout`; ends the session in all Access apps (Cloudflare has no per-app logout) | link test (break-tested) | ✅ |
| 22 | Invite into an app's own role | Only an approved role of the chosen app can be given | The form lists the apps' approved roles of their own; the server looks the key up among the chosen app's approved roles (`no-role`, 400, nothing written) whatever the form sent, so a role of another app or a pending one is refused; key pattern `^[a-z][a-z0-9_-]{0,39}$`; script only filters the list (`/app.js`, CSP `script-src 'self'`) | `test/invite.test.js` | ✅ |

### Finding 0.1.1: preview URLs get no ctx.access

On the preview URL Access let the user in, but the Worker received no `ctx.access`
(log: `auth.rejected reason=no_access_context`); production did. The Cloudflare docs do not mention this.
Fix: verify the `Cf-Access-Jwt-Assertion` header ourselves (the documented alternative) when
`ctx.access` is missing. Rejections are logged with a reason, never with an email.

### Incident 0.1.0: deployed before Access protection

PR #3 was merged and deployed before the Access application existed. Exposure: none —
without `ctx.access` the app returns 401 to everyone (fail closed). Access was added right after.
**Lesson:** create the Access application before the first production deploy (added to the new-app skill).

## How the review is done

Same procedure as the template (HoneFIN75/cf-test SECURITY.md): table against the change,
break-test each protection, `npm audit`, try the Preview in a real browser, update this file and the CHANGELOG.
