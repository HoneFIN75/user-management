import { applyD1Migrations, env } from "cloudflare:test";

// Runs before every test file: same schema as production.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
