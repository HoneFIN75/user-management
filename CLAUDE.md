# Instructions for the AI assistant (user-management)

**Talk to the user in Finnish. Everything written into the system is English**: code, comments,
identifiers, database schema, commit messages, branch names, PRs and documentation.
Do not invent or assume: check the Cloudflare docs (docs tool), docs/SPEC.md and the code.

## Rules
- Never push to `main`. Create a branch, push, and ask the user to open a PR.
- Every change gets a test that fails without the change and passes with it.
  Every authorisation rule in SPEC §2 has its own test, including the "denied" case.
- Before pushing, run `npm test` and `npm audit --audit-level=moderate`. Both must be clean.
- In the same change, update `CHANGELOG.md` (*Unreleased*), and `README.md` / `SECURITY.md` / `docs/` when relevant.
- Database schema: new file `migrations/000N_description.sql`. Never edit applied migrations.
- Identity only from `ctx.access` via `src/auth.js`; fail closed. Never trust an email header.
- Every write is recorded in `audit_log` in the same request.
- Access and the database must never disagree: if the Access API call fails, roll back the database change.
- User input: validate on the server, SQL only via `prepare().bind()`, HTML only via `escapeHtml()`.
- UI text only via `t(locale, key)` with keys in **both** `locales/fi.json` and `locales/en.json`.
- Look: Rikman Base design system (`src/styles.js` mirrors its tokens).
- No secrets in code or `wrangler.jsonc`. Secrets: `wrangler secret put` (and separately for previews).
- Never enable anything paid; the user decides costs.
- Do not delete Cloudflare resources (Worker, D1, Access apps/groups) without the user's explicit permission.

## Useful
- Production: https://user-management.rikman.workers.dev, database `user-management-db`
- Previews: database `user-management-db-preview` (`wrangler.preview-migrations.jsonc`)
- Access organisation: `white-tooth-f3ca.cloudflareaccess.com`, admin group *Ylläpitäjät*
- Adding/updating dependencies: npm 11 (`npx npm@11 i …`); `npm ci` works with npm 10 too.
