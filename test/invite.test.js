import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { handle } from "../src/index.js";
import { formPost, get, owner, stranger } from "./helpers.js";

const userByEmail = (email) => env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
const membership = (userId, slug) => env.DB.prepare(
  `SELECT r.key FROM memberships m JOIN apps a ON a.id = m.app_id JOIN roles r ON r.id = m.role_id
    WHERE m.user_id = ? AND a.slug = ?`,
).bind(userId, slug).first("key");
const invite = (fields, actor = owner, headers) =>
  handle(formPost("/users/invite", { locale: "fi", role: "viewer", ...fields }, headers), env, actor);

beforeAll(async () => {
  await handle(formPost("/apps", { slug: "invite-app", name: "Invite app" }), env, owner);
  await handle(formPost("/apps", { slug: "second-app", name: "Second app" }), env, owner);
});

describe("invite a user (owner)", () => {
  it("creates an invited user with a role and an audit entry, then shows the ready message", async () => {
    const res = await invite({ email: "  Liisa@Example.ORG ", name: "Liisa Lahtinen", app: "invite-app", role: "editor" });
    expect(res.status).toBe(303);
    const user = await userByEmail("liisa@example.org");
    expect(user).toMatchObject({ display_name: "Liisa Lahtinen", status: "invited", locale: "fi", created_by: owner.email });
    expect(user.invited_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    expect(await membership(user.id, "invite-app")).toBe("editor");
    expect(res.headers.get("Location")).toBe(`/users/${user.id}/invitation/invite-app`);

    const audit = await env.DB.prepare("SELECT * FROM audit_log WHERE action = 'user.invited' AND target_id = ?").bind(user.id).first();
    expect(audit).toMatchObject({ actor: owner.email, target_type: "user" });
    expect(JSON.parse(audit.details)).toEqual({ app: "invite-app", role: "editor" });
    expect(audit.details).not.toContain("liisa@"); // no email in details (D5 keeps anonymisation simple)
  });

  it("the ready message is in the invitee's language, with a mailto link and the app address", async () => {
    await invite({ email: "john@example.org", name: "John Smith", locale: "en", app: "invite-app" });
    const user = await userByEmail("john@example.org");
    const page = await (await handle(get(`/users/${user.id}/invitation/invite-app`), env, owner)).text();
    expect(page).toContain("Hello John Smith");
    expect(page).toContain("https://invite-app.rikman.workers.dev");
    expect(page).toMatch(/href="mailto:john%40example\.org\?subject=[^"]+&amp;body=[^"]+"/);
    expect(page).toContain('data-copy="invite-text"');
    expect(page).toContain("Kutsu"); // the page itself is in the admin's language (fi)
  });

  it("warns that the invitee cannot sign in while the app is not linked to Access", async () => {
    await invite({ email: "warn@example.org", name: "Warn", app: "invite-app" });
    const user = await userByEmail("warn@example.org");
    const page = await (await handle(get(`/users/${user.id}/invitation/invite-app`), env, owner)).text();
    expect(page).toContain("ei ole vielä kytketty Cloudflare Accessiin");
  });

  it("without Access the message has only the link; with Access it has the sign-in steps", async () => {
    await invite({ email: "steps@example.org", name: "Steps", app: "invite-app" });
    const user = await userByEmail("steps@example.org");
    const text = async () => (await handle(get(`/users/${user.id}/invitation/invite-app`), env, owner)).text();
    const open = await text();
    expect(open).toContain("https://invite-app.rikman.workers.dev");
    expect(open).not.toContain("kertakäyttöisen koodin");

    await env.DB.prepare("UPDATE apps SET access_group_id = 'test-group' WHERE slug = 'invite-app'").run();
    try {
      const signIn = await text();
      expect(signIn).toContain("kertakäyttöisen koodin");
      expect(signIn).not.toContain("ei ole vielä kytketty");
    } finally {
      await env.DB.prepare("UPDATE apps SET access_group_id = NULL WHERE slug = 'invite-app'").run();
    }
  });

  it("an existing user is added to another app without changing their details", async () => {
    await invite({ email: "multi@example.org", name: "Original Name", locale: "en", app: "invite-app" });
    const res = await invite({ email: "multi@example.org", name: "Other Name", locale: "fi", app: "second-app", role: "admin" });
    expect(res.status).toBe(303);
    const user = await userByEmail("multi@example.org");
    expect(user).toMatchObject({ display_name: "Original Name", locale: "en" });
    expect(await membership(user.id, "second-app")).toBe("admin");
    const added = await env.DB.prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'membership.added' AND target_id = ?").bind(user.id).first("n");
    expect(added).toBe(1);
  });

  it("a user who already has a role in the app gives 409 and nothing changes", async () => {
    await invite({ email: "twice@example.org", name: "Twice", app: "invite-app", role: "viewer" });
    const res = await invite({ email: "twice@example.org", name: "Twice", app: "invite-app", role: "admin" });
    expect(res.status).toBe(409);
    const user = await userByEmail("twice@example.org");
    expect(await membership(user.id, "invite-app")).toBe("viewer");
  });

  it("rejects invalid input with 400 and writes nothing", async () => {
    const cases = [
      { email: "not-an-email", name: "X", app: "invite-app" },
      { email: "a b@example.org", name: "X", app: "invite-app" },
      { email: "ok@example.org", name: "", app: "invite-app" },
      { email: "ok@example.org", name: "X", app: "invite-app", locale: "sv" },
      { email: "ok@example.org", name: "X", app: "no-such-app" },
      { email: "ok@example.org", name: "X", app: "invite-app", role: "superuser" },
    ];
    for (const c of cases) expect((await invite(c)).status, JSON.stringify(c)).toBe(400);
    expect(await userByEmail("ok@example.org")).toBeNull();
  });

  it("the form lists apps and preselects the app given in ?app=", async () => {
    const page = await (await handle(get("/users/invite?app=second-app"), env, owner)).text();
    expect(page).toContain('<option value="second-app" selected>');
    expect(page).toContain('action="/users/invite"');
  });
});

describe("an app's own approved roles in the invite form", () => {
  const addRole = (slug, key, status = "approved") => env.DB.prepare(
    `INSERT INTO roles (app_id, key, name_fi, name_en, description_fi, description_en, status)
     SELECT id, ?, ?, ?, 'x', 'x', ? FROM apps WHERE slug = ?`,
  ).bind(key, `${key} fi`, `${key} en`, status, slug).run();
  beforeAll(async () => {
    await addRole("invite-app", "admin_read");
    await addRole("invite-app", "waiting_role", "pending");
    await addRole("second-app", "second_only");
  });

  it("lists them under their app after the default roles; pending roles stay out", async () => {
    const page = await (await handle(get("/users/invite"), env, owner)).text();
    expect(page).toContain('<optgroup label="Perusroolit"><option value="viewer" selected>Katselija</option><option value="editor">Muokkaaja</option><option value="admin">Ylläpitäjä</option></optgroup>');
    expect(page).toContain('<optgroup label="Sovelluksen Invite app omat roolit" data-app="invite-app"><option value="admin_read" data-app="invite-app">admin_read fi</option></optgroup>');
    expect(page).toContain('<option value="second_only" data-app="second-app">second_only fi</option>');
    expect(page).not.toContain("waiting_role");
  });

  it("invites straight into an app's own role; a role of another app or a pending one is refused", async () => {
    const res = await invite({ email: "reader@example.org", name: "Reader", app: "invite-app", role: "admin_read" });
    expect(res.status).toBe(303);
    const user = await userByEmail("reader@example.org");
    expect(await membership(user.id, "invite-app")).toBe("admin_read");
    for (const role of ["second_only", "waiting_role"]) {
      const r = await invite({ email: `no-${role}@example.org`, name: "X", app: "invite-app", role });
      expect(r.status, role).toBe(400);
      expect(await r.text()).toContain("Valitse sovelluksen hyväksytty rooli.");
      expect(await userByEmail(`no-${role}@example.org`)).toBeNull();
    }
  });

  it("a refused form keeps the chosen own role", async () => {
    const page = await (await invite({ email: "bad", name: "X", app: "invite-app", role: "admin_read" })).text();
    expect(page).toContain('<option value="admin_read" data-app="invite-app" selected>');
  });
});

describe("authorisation (SPEC §2)", () => {
  it("a non-owner cannot open the form or invite (403, nothing written)", async () => {
    expect((await handle(get("/users/invite"), env, stranger)).status).toBe(403);
    expect((await invite({ email: "sneaky@example.org", name: "X", app: "invite-app" }, stranger)).status).toBe(403);
    expect(await userByEmail("sneaky@example.org")).toBeNull();
  });
  it("an invitation from another site is rejected (CSRF)", async () => {
    const res = await invite({ email: "csrf@example.org", name: "X", app: "invite-app" }, owner, { Origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(await userByEmail("csrf@example.org")).toBeNull();
  });
});
