import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { handle } from "../src/index.js";
import { formPost, get, owner, stranger } from "./helpers.js";

const userByEmail = (email) => env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
const roleOf = (userId, slug) => env.DB.prepare(
  `SELECT r.key FROM memberships m JOIN apps a ON a.id = m.app_id JOIN roles r ON r.id = m.role_id
    WHERE m.user_id = ? AND a.slug = ?`,
).bind(userId, slug).first("key");

async function invited(email, name, app = "detail-a", role = "viewer") {
  await handle(formPost("/users/invite", { email, name, locale: "fi", app, role }), env, owner);
  return userByEmail(email);
}

beforeAll(async () => {
  await handle(formPost("/apps", { slug: "detail-a", name: "Detail A" }), env, owner);
  await handle(formPost("/apps", { slug: "detail-b", name: "Detail B" }), env, owner);
});

describe("user page (owner)", () => {
  it("shows details, apps with roles, and the user's history", async () => {
    const u = await invited("page@example.org", "Paula Page");
    const html = await (await handle(get(`/users/${u.id}`), env, owner)).text();
    expect(html).toContain("Paula Page");
    expect(html).toContain("page@example.org");
    expect(html).toContain("Detail A");
    expect(html).toContain("Kutsuttu");
    expect(html).toContain(`href="/users/${u.id}/invitation/detail-a"`);
    expect(html).toContain("Käyttäjä kutsuttiin"); // history entry
  });

  it("an unknown or malformed id is 404", async () => {
    expect((await handle(get("/users/999999"), env, owner)).status).toBe(404);
    expect((await handle(get("/users/abc"), env, owner)).status).toBe(404);
  });
});

describe("change role", () => {
  it("changes the role, logs from → to and redirects back with a confirmation", async () => {
    const u = await invited("change@example.org", "Change Me");
    const res = await handle(formPost(`/users/${u.id}/apps/detail-a/role`, { role: "admin" }), env, owner);
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe(`/users/${u.id}?done=role`);
    expect(await roleOf(u.id, "detail-a")).toBe("admin");
    const audit = await env.DB.prepare("SELECT * FROM audit_log WHERE action = 'membership.changed' AND target_id = ?").bind(u.id).first();
    expect(JSON.parse(audit.details)).toEqual({ app: "detail-a", from: "viewer", to: "admin" });
    const page = await (await handle(get(`/users/${u.id}?done=role`), env, owner)).text();
    expect(page).toContain("Rooli vaihdettiin.");
  });

  it("rejects an unknown role, an app the user is not in, and the same role", async () => {
    const u = await invited("badrole@example.org", "Bad Role");
    expect((await handle(formPost(`/users/${u.id}/apps/detail-a/role`, { role: "superuser" }), env, owner)).status).toBe(400);
    expect((await handle(formPost(`/users/${u.id}/apps/detail-b/role`, { role: "admin" }), env, owner)).status).toBe(404);
    expect((await handle(formPost(`/users/${u.id}/apps/detail-a/role`, { role: "viewer" }), env, owner)).status).toBe(303);
    expect(await roleOf(u.id, "detail-a")).toBe("viewer");
    const n = await env.DB.prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'membership.changed' AND target_id = ?").bind(u.id).first("n");
    expect(n).toBe(0); // no change, no entry
  });
});

describe("remove from an app", () => {
  it("removes the membership, logs it and keeps the user", async () => {
    const u = await invited("remove@example.org", "Remove Me");
    await handle(formPost("/users/invite", { email: "remove@example.org", name: "x", locale: "fi", app: "detail-b", role: "editor" }), env, owner);
    const res = await handle(formPost(`/users/${u.id}/apps/detail-b/remove`, {}), env, owner);
    expect(res.status).toBe(303);
    expect(await roleOf(u.id, "detail-b")).toBeNull();
    expect(await roleOf(u.id, "detail-a")).toBe("viewer");
    expect(await userByEmail("remove@example.org")).not.toBeNull();
    const audit = await env.DB.prepare("SELECT details FROM audit_log WHERE action = 'membership.removed' AND target_id = ?").bind(u.id).first("details");
    expect(JSON.parse(audit)).toEqual({ app: "detail-b", role: "editor" });
  });
});

describe("delete a user (D5)", () => {
  it("asks for confirmation first", async () => {
    const u = await invited("confirm@example.org", "Confirm Me");
    const page = await (await handle(get(`/users/${u.id}/delete`), env, owner)).text();
    expect(page).toContain(`action="/users/${u.id}/delete"`);
    expect(page).toContain("pysyvästi");
    expect(await userByEmail("confirm@example.org")).not.toBeNull();
  });

  it("deletes the user and memberships, anonymises the audit log and logs the deletion", async () => {
    const u = await invited("gone@example.org", "Gone Person");
    // An entry where this user is the actor, with the email also in the details.
    await env.DB.prepare("INSERT INTO audit_log (actor, action, target_type, details) VALUES ('gone@example.org', 'test.action', 'user', '{\"note\":\"by gone@example.org\"}')").run();

    const res = await handle(formPost(`/users/${u.id}/delete`, {}), env, owner);
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/users?done=deleted");
    expect(await userByEmail("gone@example.org")).toBeNull();
    expect(await env.DB.prepare("SELECT count(*) AS n FROM memberships WHERE user_id = ?").bind(u.id).first("n")).toBe(0);

    const left = await env.DB.prepare("SELECT count(*) AS n FROM audit_log WHERE actor LIKE '%gone@%' OR details LIKE '%gone@%'").first("n");
    expect(left).toBe(0);
    const anon = await env.DB.prepare("SELECT actor, details FROM audit_log WHERE action = 'test.action'").first();
    expect(anon.actor).toBe(`deleted-user-${u.id}`);
    expect(anon.details).toContain(`deleted-user-${u.id}`);

    const del = await env.DB.prepare("SELECT * FROM audit_log WHERE action = 'user.deleted' AND target_id = ?").bind(u.id).first();
    expect(del.actor).toBe(owner.email);
    // History of the deleted user (invited) stays, linked by id only.
    expect(await env.DB.prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'user.invited' AND target_id = ?").bind(u.id).first("n")).toBe(1);
  });
});

describe("authorisation (SPEC §2): every write is owner-only for now", () => {
  it("a non-owner cannot see a user, change a role, remove or delete (403, nothing changes)", async () => {
    const u = await invited("protected@example.org", "Protected");
    expect((await handle(get(`/users/${u.id}`), env, stranger)).status).toBe(403);
    expect((await handle(formPost(`/users/${u.id}/apps/detail-a/role`, { role: "admin" }), env, stranger)).status).toBe(403);
    expect((await handle(formPost(`/users/${u.id}/apps/detail-a/remove`, {}), env, stranger)).status).toBe(403);
    expect((await handle(formPost(`/users/${u.id}/delete`, {}), env, stranger)).status).toBe(403);
    expect(await roleOf(u.id, "detail-a")).toBe("viewer");
    expect(await userByEmail("protected@example.org")).not.toBeNull();
  });

  it("the same writes from another site are rejected (CSRF)", async () => {
    const u = await invited("csrf2@example.org", "Csrf");
    const evil = { Origin: "https://evil.example" };
    expect((await handle(formPost(`/users/${u.id}/apps/detail-a/role`, { role: "admin" }, evil), env, owner)).status).toBe(403);
    expect((await handle(formPost(`/users/${u.id}/delete`, {}, evil), env, owner)).status).toBe(403);
    expect(await roleOf(u.id, "detail-a")).toBe("viewer");
  });
});
