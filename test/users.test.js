import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { handle } from "../src/index.js";
import { formPost, get, owner, stranger } from "./helpers.js";

const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().replace(/\.\d{3}Z$/, "Z");

async function addUser(email, name, status, invitedDaysAgo = null) {
  return env.DB.prepare(
    "INSERT INTO users (email, display_name, status, created_by, invited_at) VALUES (?, ?, ?, 'test', ?) RETURNING id",
  ).bind(email, name, status, invitedDaysAgo === null ? null : daysAgo(invitedDaysAgo)).first();
}

beforeAll(async () => {
  await handle(formPost("/apps", { slug: "users-app", name: "Users app" }), env, owner);
  const app = await env.DB.prepare("SELECT id FROM apps WHERE slug = 'users-app'").first();
  const viewer = await env.DB.prepare("SELECT id FROM roles WHERE app_id = ? AND key = 'viewer'").bind(app.id).first();
  const anna = await addUser("anna@example.org", "Anna Active", "active");
  await addUser("ilkka@example.org", "Ilkka Invited", "invited", 29);
  await addUser("eero@example.org", "Eero Expired", "invited", 31);
  await addUser("dora@example.org", "Dora <Disabled>", "disabled");
  await env.DB.prepare("INSERT INTO memberships (user_id, app_id, role_id, granted_by) VALUES (?, ?, ?, 'test')")
    .bind(anna.id, app.id, viewer.id).run();
});

const page = async (path, cookie) =>
  (await handle(get(path, cookie ? { Cookie: cookie } : {}), env, owner)).text();

describe("users list (owner)", () => {
  it("lists every user with status, apps, and escapes names", async () => {
    const html = await page("/users");
    for (const name of ["Anna Active", "Ilkka Invited", "Eero Expired"]) expect(html).toContain(name);
    expect(html).toContain("Dora &lt;Disabled&gt;");
    expect(html).not.toContain("<Disabled>");
    expect(html).toContain("Users app");
    expect(html).toContain("Aktiivinen");
  });

  it("flags an invitation older than 30 days as expired (D4), a newer one as invited", async () => {
    const expired = await page("/users?status=expired");
    expect(expired).toContain("Eero Expired");
    expect(expired).not.toContain("Ilkka Invited");
    expect(expired).toContain("Kutsu vanhentunut");

    const invited = await page("/users?status=invited");
    expect(invited).toContain("Ilkka Invited");
    expect(invited).not.toContain("Eero Expired");
  });

  it("searches by name or email, case-insensitively, and treats % and _ literally", async () => {
    const byName = await page("/users?q=anna");
    expect(byName).toContain("Anna Active");
    expect(byName).not.toContain("Ilkka Invited");
    expect(await page("/users?q=ILKKA%40example")).toContain("Ilkka Invited");
    const wildcard = await page("/users?q=%25");
    expect(wildcard).not.toContain("Anna Active");
  });

  it("filters by app", async () => {
    const html = await page("/users?app=users-app");
    expect(html).toContain("Anna Active");
    expect(html).not.toContain("Eero Expired");
  });

  it("ignores unknown filter values instead of failing", async () => {
    const res = await handle(get("/users?status=bogus&app=Not%20A%20Slug&q=" + "x".repeat(500)), env, owner);
    expect(res.status).toBe(200);
  });

  it("shows an empty-state message when nothing matches, in both languages", async () => {
    expect(await page("/users?q=nobody-at-all")).toContain("Hakuehdoilla ei löytynyt käyttäjiä.");
    expect(await page("/users?q=nobody-at-all", "lang=en")).toContain("No users match the filters.");
  });
});

describe("authorisation (SPEC §2)", () => {
  it("a non-owner cannot see the users list (403)", async () => {
    const res = await handle(get("/users"), env, stranger);
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain("Anna Active");
  });
  it("without a signed-in identity it is 401", async () => {
    expect((await handle(get("/users"), env, null)).status).toBe(401);
  });
});
