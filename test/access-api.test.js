import { createExecutionContext, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { getAccessFor } from "../src/access-api.js";
import { AccessApi, handle } from "../src/index.js";
import { formPost, owner } from "./helpers.js";

const userByEmail = (email) => env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
const invite = (email, app, role, locale = "fi") =>
  handle(formPost("/users/invite", { email, name: `Name ${email.split("@")[0]}`, locale, app, role }), env, owner);

beforeAll(async () => {
  await handle(formPost("/apps", { slug: "api-app", name: "API app" }), env, owner);
  await handle(formPost("/apps", { slug: "other-app", name: "Other app" }), env, owner);
  await invite("eve@example.org", "api-app", "editor", "en");
  await invite("ola@example.org", "other-app", "admin");
  await invite("dis@example.org", "api-app", "viewer");
  await env.DB.prepare("UPDATE users SET status = 'disabled' WHERE email = 'dis@example.org'").run();
});

describe("getAccessFor()", () => {
  it("returns the roles, name and language of a user with a role in the app", async () => {
    expect(await getAccessFor(env.DB, "api-app", "Eve@Example.org")).toEqual({
      status: "active", roles: ["editor"], displayName: "Name eve", locale: "en",
    });
  });

  it("first call activates an invited user and logs it once, as the app", async () => {
    await invite("first@example.org", "api-app", "viewer");
    expect((await userByEmail("first@example.org")).status).toBe("invited");
    await getAccessFor(env.DB, "api-app", "first@example.org");
    await getAccessFor(env.DB, "api-app", "first@example.org");
    const u = await userByEmail("first@example.org");
    expect(u.status).toBe("active");
    expect(u.last_seen_at).toMatch(/Z$/);
    const logs = await env.DB.prepare("SELECT actor FROM audit_log WHERE action = 'user.activated' AND target_id = ?").bind(u.id).all();
    expect(logs.results).toEqual([{ actor: "app:api-app" }]);
  });

  it("updates last_seen_at at most once an hour (keeps D1 writes low)", async () => {
    const u = await userByEmail("eve@example.org");
    await env.DB.prepare("UPDATE users SET last_seen_at = '2000-01-01T00:00:00Z' WHERE id = ?").bind(u.id).run();
    await getAccessFor(env.DB, "api-app", "eve@example.org");
    const seen = (await userByEmail("eve@example.org")).last_seen_at;
    expect(seen).not.toBe("2000-01-01T00:00:00Z");
    expect(seen).toMatch(/Z$/);
    const tenMinutesAgo = new Date(Date.now() - 10 * 60000).toISOString().replace(/\.\d{3}Z$/, "Z");
    await env.DB.prepare("UPDATE users SET last_seen_at = ? WHERE id = ?").bind(tenMinutesAgo, u.id).run();
    await getAccessFor(env.DB, "api-app", "eve@example.org");
    expect((await userByEmail("eve@example.org")).last_seen_at).toBe(tenMinutesAgo); // within the hour: no write
  });

  it("gives nothing for a user without a role in this app, an unknown user, a disabled user or a bad email", async () => {
    const none = { status: "none", roles: [] };
    expect(await getAccessFor(env.DB, "api-app", "ola@example.org")).toEqual(none); // role only in other-app
    expect(await getAccessFor(env.DB, "api-app", "nobody@example.org")).toEqual(none);
    expect(await getAccessFor(env.DB, "api-app", "dis@example.org")).toEqual(none);
    expect(await getAccessFor(env.DB, "api-app", "not an email")).toEqual(none);
    expect(await getAccessFor(env.DB, "no-such-app", "eve@example.org")).toEqual(none);
  });

  it("includes roles granted through groups only when the app has groups enabled", async () => {
    const app = await env.DB.prepare("SELECT id FROM apps WHERE slug = 'api-app'").first("id");
    const admin = await env.DB.prepare("SELECT id FROM roles WHERE app_id = ? AND key = 'admin'").bind(app).first("id");
    const eve = (await userByEmail("eve@example.org")).id;
    const group = await env.DB.prepare("INSERT INTO groups (key, name) VALUES ('board', 'Board') RETURNING id").first("id");
    await env.DB.batch([
      env.DB.prepare("INSERT INTO group_members (group_id, user_id, added_by) VALUES (?, ?, 'test')").bind(group, eve),
      env.DB.prepare("INSERT INTO group_grants (group_id, app_id, role_id, granted_by) VALUES (?, ?, ?, 'test')").bind(group, app, admin),
    ]);
    expect((await getAccessFor(env.DB, "api-app", "eve@example.org")).roles).toEqual(["editor"]);
    await env.DB.prepare("UPDATE apps SET groups_enabled = 1 WHERE id = ?").bind(app).run();
    expect((await getAccessFor(env.DB, "api-app", "eve@example.org")).roles).toEqual(["admin", "editor"]);
    await env.DB.prepare("UPDATE apps SET groups_enabled = 0 WHERE id = ?").bind(app).run();
  });
});

describe("AccessApi (service binding entrypoint)", () => {
  const api = (props) => {
    const ctx = createExecutionContext();
    Object.defineProperty(ctx, "props", { value: props });
    return new AccessApi(ctx, env);
  };

  it("answers only for the app named in the binding's props", async () => {
    expect((await api({ app: "api-app" }).getAccess("eve@example.org")).roles).toEqual(["editor"]);
    expect((await api({ app: "other-app" }).getAccess("eve@example.org")).roles).toEqual([]);
  });

  it("ignores an app name passed as an argument (a caller cannot ask about another app)", async () => {
    expect((await api({ app: "other-app" }).getAccess("eve@example.org", "api-app")).roles).toEqual([]);
  });

  it("fails closed when the binding has no valid app in its props", async () => {
    await expect(api({}).getAccess("eve@example.org")).rejects.toThrow(/props/);
    await expect(api(undefined).getAccess("eve@example.org")).rejects.toThrow(/props/);
    await expect(api({ app: "Bad App" }).getAccess("eve@example.org")).rejects.toThrow(/props/);
  });
});
