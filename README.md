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

## Current state (0.5.0)

Sign-in through Cloudflare Access, owner check, apps, users, invitations with a ready message,
role changes, removal, user deletion (D5), audit log, Cloudflare Access group sync and seat counter.
API for other apps (`AccessApi.getAccess`, service binding). Next: cf-test as the first client.

| Route | Who | Description |
|---|---|---|
| `/` | owner | Overview: number of apps and users, latest changes |
| `/apps` | owner | Apps list; `POST` registers an app (identifier, name) |
| `/apps/<slug>` | owner | App detail: users, roles, Access status |
| `POST /apps/<slug>/access` | owner | Link the app to Cloudflare Access (creates the group `app:<slug>`) |
| `/users` | owner | Users list; `?q=`, `?status=active\|invited\|expired\|disabled`, `?app=<slug>` |
| `/users/invite` | owner | Invite form (`?app=`, `?email=`, `?name=` prefill); `POST` invites |
| `/users/<id>` | owner | User page: apps and roles, history |
| `/users/<id>/invitation/<slug>` | owner | Ready invitation message (copy / open in email) |
| `POST /users/<id>/apps/<slug>/role` | owner | Change role (`role=viewer\|editor\|admin`) |
| `POST /users/<id>/apps/<slug>/remove` | owner | Remove from the app |
| `/users/<id>/delete` | owner | Confirmation; `POST` deletes permanently (D5) |
| `/audit` | owner | Audit log; `?app=`, `?action=`, `?before=<id>` |
| `/cdn-cgi/access/logout` | anyone | Cloudflare Access sign-out (all Access apps at once) |
| `?lang=fi\|en` on any page | owner | Sets the language and returns to the same page |
| `/health` | anyone past Access | `{"status":"ok"}` |
| `/style.css`, `/app.js` | anyone past Access | Rikman Base CSS; copy-button script |
| anything else | owner: 404, others: 403 | |

## Authorisation

- Identity only from Cloudflare Access: `ctx.access.getIdentity()`, or on preview URLs the verified `Cf-Access-Jwt-Assertion` JWT. Nothing valid → **401**.
- `ACCESS_AUD` (in `wrangler.jsonc`) must match the Access application's audience; if it is missing, nobody gets in.
- Owners are listed in `OWNER_EMAILS` (`wrangler.jsonc`, comma-separated). Signed-in non-owners get **403**
  until app admins exist (PR 4).

## API for other apps

```jsonc
// In the calling app's wrangler.jsonc (top level AND in "previews": a preview always calls production)
"services": [{ "binding": "USER_MANAGEMENT", "service": "user-management",
               "entrypoint": "AccessApi", "props": { "app": "<slug>" } }]
```

```js
const access = await env.USER_MANAGEMENT.getAccess(email);
// { status: "active", roles: ["editor"], displayName, locale }  or  { status: "none", roles: [] }
```

## Cloudflare Access sync

Production only (`ENVIRONMENT=production` is required in code as well). Needs the secret `CF_API_TOKEN` (an account API token with **only**
*Access: Groups – Edit*) and the variable `CF_ACCOUNT_ID` (in `wrangler.jsonc`). Previews have neither.

```sh
npx wrangler secret put CF_API_TOKEN     # production Worker only; never for previews
```

Per app that requires sign-in, once:
1. *Link to Access* on the app page → creates the Access group `app:<slug>`.
2. Add that group to the app's Access policy (Zero Trust → Access → Applications → the app → Policies),
   next to the *Ylläpitäjät* group.

Public apps (such as cf-test) are not linked.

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
