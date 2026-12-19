import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { handle } from "../src/index.js";
import { formPost, get, owner, stranger } from "./helpers.js";

const appRow = (slug) => env.DB.prepare("SELECT * FROM apps WHERE slug = ?").bind(slug).first();

describe("register an app (owner)", () => {
  it("creates the app, its three default roles and an audit entry, then redirects to the app", async () => {
    const res = await handle(formPost("/apps", { slug: "pistepörssi-x", name: "x" }), env, owner);
    expect(res.status).toBe(400); // not a valid slug: ä/ö

    const ok = await handle(formPost("/apps", { slug: "score-board", name: "  Score board  " }), env, owner);
    expect(ok.status).toBe(303);
    expect(ok.headers.get("Location")).toBe("/apps/score-board");

    const app = await appRow("score-board");
    expect(app).toMatchObject({ name: "Score board", url: "https://score-board.rikman.workers.dev", groups_enabled: 0 });
    expect(app.access_group_id).toBeNull();

    const { results: roles } = await env.DB.prepare(
      "SELECT key, status, is_default, name_fi, name_en FROM roles WHERE app_id = ? ORDER BY id",
    ).bind(app.id).all();
    expect(roles.map((r) => r.key)).toEqual(["viewer", "editor", "admin"]);
    expect(roles.every((r) => r.status === "approved" && r.is_default === 1)).toBe(true);
    expect(roles[2]).toMatchObject({ name_fi: "Ylläpitäjä", name_en: "Administrator" });

    const audit = await env.DB.prepare(
      "SELECT actor, action, target_type, target_id, app_id, details FROM audit_log WHERE app_id = ?",
    ).bind(app.id).all();
    expect(audit.results).toHaveLength(1);
    expect(audit.results[0]).toMatchObject({
      actor: owner.email, action: "app.registered", target_type: "app", target_id: app.id,
    });
    expect(JSON.parse(audit.results[0].details)).toEqual({ slug: "score-board", name: "Score board" });
  });

  it("rejects an invalid slug or name with 400, keeps the typed values escaped and writes nothing", async () => {
    for (const [slug, name] of [
      ["", "Name"], ["-bad", "Name"], ["bad-", "Name"], ["Bad", "Name"], ["a".repeat(64), "Name"],
      ["fine-slug", ""], ["fine-slug", "x".repeat(101)], ["fine-slug", "line\nbreak"],
    ]) {
      const res = await handle(formPost("/apps", { slug, name }), env, owner);
      expect(res.status, `${slug} / ${name}`).toBe(400);
    }
    const res = await handle(formPost("/apps", { slug: "<b>", name: "<script>x</script>" }), env, owner);
    const page = await res.text();
    expect(page).toContain("&lt;script&gt;x&lt;/script&gt;");
    expect(page).not.toContain("<script>");
    const count = await env.DB.prepare("SELECT count(*) AS n FROM apps WHERE slug = 'fine-slug'").first();
    expect(count.n).toBe(0);
  });

  it("a slug that is already registered gives 409 and changes nothing", async () => {
    await handle(formPost("/apps", { slug: "dup-app", name: "First" }), env, owner);
    const res = await handle(formPost("/apps", { slug: "dup-app", name: "Second" }), env, owner);
    expect(res.status).toBe(409);
    expect((await appRow("dup-app")).name).toBe("First");
    const audit = await env.DB.prepare(
      "SELECT count(*) AS n FROM audit_log WHERE action = 'app.registered' AND details LIKE '%dup-app%'",
    ).first();
    expect(audit.n).toBe(1);
  });

  it("rejects a body over 8 KB with 413", async () => {
    const res = await handle(formPost("/apps", { slug: "big", name: "x".repeat(9000) }), env, owner);
    expect(res.status).toBe(413);
    expect(await appRow("big")).toBeNull();
  });
});

describe("CSRF: POST only from our own page", () => {
  it("rejects a missing or foreign Origin with 403 and writes nothing", async () => {
    for (const headers of [{}, { Origin: "https://evil.example" }, { Origin: "null" }, { Origin: "null", "Sec-Fetch-Site": "same-site" }]) {
      const res = await handle(formPost("/apps", { slug: "csrf-app", name: "X" }, headers), env, owner);
      expect(res.status, JSON.stringify(headers)).toBe(403);
    }
    expect(await appRow("csrf-app")).toBeNull();
  });

  it("accepts Origin: null when the browser says Sec-Fetch-Site: same-origin", async () => {
    const res = await handle(
      formPost("/apps", { slug: "null-origin", name: "X" }, { Origin: "null", "Sec-Fetch-Site": "same-origin" }), env, owner,
    );
    expect(res.status).toBe(303);
  });
});

describe("apps list and detail", () => {
  it("lists registered apps with their address and member count", async () => {
    await handle(formPost("/apps", { slug: "listed-app", name: "Listed app" }), env, owner);
    const page = await (await handle(get("/apps"), env, owner)).text();
    expect(page).toContain("Listed app");
    expect(page).toContain('href="/apps/listed-app"');
    expect(page).toContain("https://listed-app.rikman.workers.dev");
    expect(page).toContain('action="/apps"'); // registration form for the owner
  });

  it("shows an app's roles, members and that Access is not linked yet", async () => {
    await handle(formPost("/apps", { slug: "detail-app", name: "Detail app" }), env, owner);
    const app = await appRow("detail-app");
    const user = await env.DB.prepare(
      "INSERT INTO users (email, display_name, status, created_by) VALUES ('member@example.org', 'Maija Member', 'active', 'test') RETURNING id",
    ).first();
    const role = await env.DB.prepare("SELECT id FROM roles WHERE app_id = ? AND key = 'editor'").bind(app.id).first();
    await env.DB.prepare("INSERT INTO memberships (user_id, app_id, role_id, granted_by) VALUES (?, ?, ?, 'test')")
      .bind(user.id, app.id, role.id).run();

    const fi = await (await handle(get("/apps/detail-app"), env, owner)).text();
    expect(fi).toContain("Maija Member");
    expect(fi).toContain("Muokkaaja");
    expect(fi).toContain("Ylläpitäjä");
    expect(fi).toContain("Ei vielä kytketty");

    const en = await (await handle(get("/apps/detail-app", { Cookie: "lang=en" }), env, owner)).text();
    expect(en).toContain("Editor");
    expect(en).toContain("Not linked yet");
  });

  it("an unknown or malformed app slug is 404", async () => {
    expect((await handle(get("/apps/no-such-app"), env, owner)).status).toBe(404);
    expect((await handle(get("/apps/Bad%20Slug"), env, owner)).status).toBe(404);
  });
});

describe("authorisation (SPEC §2): only the owner until app admins exist", () => {
  it("a non-owner cannot see the apps list or an app (403)", async () => {
    await handle(formPost("/apps", { slug: "secret-app", name: "Secret" }), env, owner);
    expect((await handle(get("/apps"), env, stranger)).status).toBe(403);
    expect((await handle(get("/apps/secret-app"), env, stranger)).status).toBe(403);
  });

  it("a non-owner cannot register an app (403, nothing written)", async () => {
    const res = await handle(formPost("/apps", { slug: "stranger-app", name: "X" }), env, stranger);
    expect(res.status).toBe(403);
    expect(await appRow("stranger-app")).toBeNull();
  });

  it("without a signed-in identity every page is 401", async () => {
    expect((await handle(get("/apps"), env, null)).status).toBe(401);
    expect((await handle(formPost("/apps", { slug: "anon-app", name: "X" }), env, null)).status).toBe(401);
    expect(await appRow("anon-app")).toBeNull();
  });
});

