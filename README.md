# user-management

Central management of users, roles and groups for the apps on the Cloudflare account
(`*.rikman.workers.dev`), kept in sync with Cloudflare Access.

| | |
|---|---|
| Production | https://user-management.rikman.workers.dev (behind Cloudflare Access) |
| Preview | one URL per branch, behind Cloudflare Access |
| Platform | Cloudflare Workers (free plan) + D1 |
| Databases | `user-management-db` (production), `user-management-db-preview` (previews), EU jurisdiction |
| UI languages | Finnish (default), English |
| Look | [Rikman Base](https://claude.ai/artifact/RDBMCba86epvd3Yiz3TtCi) design system |

## Documents

- [docs/SPEC.md](docs/SPEC.md): functional specification and decisions D1–D6
- [docs/DATA-MODEL.md](docs/DATA-MODEL.md): database tables
- [SECURITY.md](SECURITY.md): security requirements and review
- [CHANGELOG.md](CHANGELOG.md): change log
- [CLAUDE.md](CLAUDE.md): instructions for the AI assistant

## Current state (0.2.0)

Sign-in through Cloudflare Access, owner check, apps (register, list, detail), users list with
search and filters, sign-out link, language switch. Invitations, role changes and the audit-log view
come next (SPEC §13 step 3, second half); Access sync after that.

| Route | Who | Description |
|---|---|---|
| `/` | owner | Overview: number of apps and users |
| `/apps` | owner | Apps list; `POST` registers an app (identifier, name) |
| `/apps/<slug>` | owner | App detail: users, roles, Access status |
| `/users` | owner | Users list; `?q=`, `?status=active\|invited\|expired\|disabled`, `?app=<slug>` |
| `/cdn-cgi/access/logout` | anyone | Cloudflare Access sign-out (all Access apps at once) |
| `?lang=fi\|en` on any page | owner | Sets the language and returns to the same page |
| `/health` | anyone past Access | `{"status":"ok"}` |
| `/style.css` | anyone past Access | Rikman Base tokens and components as CSS |
| anything else | owner: 404, others: 403 | |

## Authorisation

- Identity only from Cloudflare Access: `ctx.access.getIdentity()`, or on preview URLs the verified `Cf-Access-Jwt-Assertion` JWT. Nothing valid → **401**.
- `ACCESS_AUD` (in `wrangler.jsonc`) must match the Access application's audience; if it is missing, nobody gets in.
- Owners are listed in `OWNER_EMAILS` (`wrangler.jsonc`, comma-separated). Signed-in non-owners get **403**
  until app admins exist (PR 4).

## Workflow and deployment

Same as the template [HoneFIN75/cf-test](https://github.com/HoneFIN75/cf-test):
branch → push → Preview + CI → PR → browser check → merge → deploy.

| Workers Builds setting | Value |
|---|---|
| Production branch | `main` |
| Build command | `npm test` |
| Deploy command | `npm run deploy` |
| Preview command | `npm run preview` |

```sh
npm ci && npm test        # Node 22; use npm 11 to add or update dependencies
```
