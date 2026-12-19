import { env } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { handle } from "../src/index.js";
import { formPost, get, owner } from "./helpers.js";

// SPEC §2: an app admin (role `admin` in an app) manages only their own apps.
const adminA = { email: "anna.admin@example.org", name: "Anna" };
const viewerA = { email: "ville.viewer@example.org", name: "Ville" };
const userB = "bert@example.org";

const as = (actor, path, headers) => handle(get(path, headers), env, actor);
const postAs = (actor, path, fields, e = env) => handle(formPost(path, fields), e, actor);
const userId = (email) => env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first("id");
const roleOf = async (email, slug) => env.DB.prepare(
  `SELECT r.key FROM memberships m JOIN users u ON u.id = m.user_id JOIN apps a ON a.id = m.app_id
     JOIN roles r ON r.id = m.role_id WHERE u.email = ? AND a.slug = ?`,
).bind(email, slug).first("key");
const invite = (actor, email, app, role = "viewer", e = env) =>
  postAs(actor, "/users/invite", { email, name: email.split("@")[0], locale: "fi", app, role }, e);

beforeAll(async () => {
  await postAs(owner, "/apps", { slug: "app-a", name: "App A" });
  await postAs(owner, "/apps", { slug: "app-b", name: "App B" });
  await invite(owner, adminA.email, "app-a", "admin");
  await invite(owner, viewerA.email, "app-a", "viewer");
  await invite(owner, userB, "app-b", "editor");
});

describe("an app admin sees only their own apps", () => {
  it("overview works, without the seat counter (owner only)", async () => {
    const res = await as(adminA, "/");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Sovelluksen ylläpitäjä");
    expect(html).not.toContain("/ 50");
  });

  it("apps list shows App A, not App B, and no registration form", async () => {
    const html = await (await as(adminA, "/apps")).text();
    expect(html).toContain("App A");
    expect(html).not.toContain("App B");
    expect(html).not.toContain('action="/apps"');
  });

  it("app detail: own app yes (no Access link button), other app 404", async () => {
    const own = await as(adminA, "/apps/app-a");
    expect(own.status).toBe(200);
    expect(await own.text()).not.toContain('action="/apps/app-a/access"');
    expect((await as(adminA, "/apps/app-b")).status).toBe(404);
  });

  it("users list shows users of App A only; a user of App B is 404", async () => {
    const html = await (await as(adminA, "/users")).text();
    expect(html).toContain("ville.viewer");
    expect(html).not.toContain("bert");
    expect((await as(adminA, `/users/${await userId(userB)}`)).status).toBe(404);
  });

  it("the user page shows only roles and history in own apps", async () => {
    await invite(owner, viewerA.email, "app-b", "viewer"); // Ville is also in App B
    const html = await (await as(adminA, `/users/${await userId(viewerA.email)}`)).text();
    expect(html).toContain("App A");
    expect(html).not.toContain("App B");
    expect(html).not.toContain("/delete"); // deleting a user (all apps) is owner only
  });

  it("audit log shows entries of own apps only", async () => {
    const html = await (await as(adminA, "/audit")).text();
    const rows = html.slice(html.indexOf("<tbody>"));
    expect(rows).toContain("App A");
    expect(rows).not.toContain("App B");
  });
});

describe("an app admin acts only in their own apps", () => {
  it("invites to own app, also as admin (D2); not to another app", async () => {
    expect((await invite(adminA, "new1@example.org", "app-a", "admin")).status).toBe(303);
    expect(await roleOf("new1@example.org", "app-a")).toBe("admin");
    expect((await invite(adminA, "new2@example.org", "app-b", "viewer")).status).toBe(403);
    expect(await userId("new2@example.org")).toBeNull();
  });

  it("changes roles and removes users in own app; not in another app", async () => {
    await invite(owner, "both@example.org", "app-a", "viewer");
    await invite(owner, "both@example.org", "app-b", "viewer");
    const id = await userId("both@example.org");
    expect((await postAs(adminA, `/users/${id}/apps/app-a/role`, { role: "editor" })).status).toBe(303);
    expect(await roleOf("both@example.org", "app-a")).toBe("editor");
    expect((await postAs(adminA, `/users/${id}/apps/app-b/role`, { role: "admin" })).status).toBe(404);
    expect((await postAs(adminA, `/users/${id}/apps/app-b/remove`, {})).status).toBe(404);
    expect(await roleOf("both@example.org", "app-b")).toBe("viewer");
    expect((await postAs(adminA, `/users/${id}/apps/app-a/remove`, {})).status).toBe(303);
    expect(await roleOf("both@example.org", "app-a")).toBeNull();
  });

  it("cannot register apps, link apps to Access or delete users (owner only)", async () => {
    expect((await postAs(adminA, "/apps", { slug: "sneaky", name: "Sneaky" })).status).toBe(403);
    expect((await postAs(adminA, "/apps/app-a/access", {})).status).toBe(403);
    const id = await userId(viewerA.email);
    expect((await as(adminA, `/users/${id}/delete`)).status).toBe(403);
    expect((await postAs(adminA, `/users/${id}/delete`, {})).status).toBe(403);
    expect(await userId(viewerA.email)).not.toBeNull();
  });
});

describe("the last admin of an app (D2)", () => {
  it("an app admin cannot remove or demote the last admin; the owner can override", async () => {
    await postAs(owner, "/apps", { slug: "app-c", name: "App C" });
    await invite(owner, "solo@example.org", "app-c", "admin");
    const solo = { email: "solo@example.org", name: "Solo" };
    const id = await userId(solo.email);

    expect((await postAs(solo, `/users/${id}/apps/app-c/role`, { role: "viewer" })).status).toBe(409);
    expect((await postAs(solo, `/users/${id}/apps/app-c/remove`, {})).status).toBe(409);
    expect(await roleOf(solo.email, "app-c")).toBe("admin");

    await invite(solo, "second@example.org", "app-c", "admin");
    expect((await postAs(solo, `/users/${id}/apps/app-c/role`, { role: "viewer" })).status).toBe(303);

    const second = await userId("second@example.org");
    expect((await postAs(owner, `/users/${second}/apps/app-c/remove`, {})).status).toBe(303); // owner overrides
    expect(await roleOf("second@example.org", "app-c")).toBeNull();
  });
});

describe("who is not an app admin gets nothing", () => {
  it("a viewer of an app is 403 everywhere", async () => {
    expect((await as(viewerA, "/")).status).toBe(403);
    expect((await as(viewerA, "/users")).status).toBe(403);
    expect((await invite(viewerA, "x@example.org", "app-a")).status).toBe(403);
    expect(await userId("x@example.org")).toBeNull();
  });

  it("a disabled app admin is 403", async () => {
    await invite(owner, "gone.admin@example.org", "app-a", "admin");
    await env.DB.prepare("UPDATE users SET status = 'disabled' WHERE email = 'gone.admin@example.org'").run();
    expect((await as({ email: "gone.admin@example.org", name: "" }, "/")).status).toBe(403);
  });
});

describe("the user-management app itself", () => {
  it("nobody can be invited to it: app admins get access automatically", async () => {
    await postAs(owner, "/apps", { slug: "user-management", name: "Käyttäjähallinta" });
    expect((await invite(owner, "direct@example.org", "user-management", "viewer")).status).toBe(400);
    expect(await userId("direct@example.org")).toBeNull();
  });
});

describe("Access group app:user-management = owners + every app admin", () => {
  const syncEnv = { ...env, CF_API_TOKEN: "t", CF_ACCOUNT_ID: "acc" };
  let calls;
  const fake = () => {
    calls = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init = {}) => {
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ url: String(url), method: init.method, body });
      const id = init.method === "POST" ? "um-group" : String(url).split("/").pop();
      return Response.json({ success: true, result: { id } });
    });
  };
  const umCalls = () => calls.filter((c) => c.body?.name === "app:user-management");
  const emails = (c) => c.body.include.map((r) => r.email.email);
  afterEach(() => vi.restoreAllMocks());

  it("linking user-management puts every app admin in its group", async () => {
    await postAs(owner, "/apps", { slug: "user-management", name: "Käyttäjähallinta" });
    fake();
    expect((await postAs(owner, "/apps/user-management/access", {}, syncEnv)).status).toBe(303);
    const list = emails(umCalls()[0]);
    expect(list).toContain(adminA.email);
    expect(list).toContain(owner.email);
    expect(list).not.toContain(viewerA.email);
  });

  it("becoming an admin adds the email; losing the last admin role removes it", async () => {
    fake();
    await invite(owner, "rising@example.org", "app-b", "admin", syncEnv);
    expect(emails(umCalls().at(-1))).toContain("rising@example.org");

    const id = await userId("rising@example.org");
    fake();
    await postAs(owner, `/users/${id}/apps/app-b/role`, { role: "viewer" }, syncEnv);
    expect(umCalls()).toHaveLength(1);
    expect(emails(umCalls()[0])).not.toContain("rising@example.org");
  });

  it("a role change that keeps admin status elsewhere does not touch the group", async () => {
    fake();
    await invite(owner, "double@example.org", "app-a", "admin", syncEnv);
    await invite(owner, "double@example.org", "app-b", "admin", syncEnv);
    const id = await userId("double@example.org");
    vi.restoreAllMocks();
    fake();
    await postAs(owner, `/users/${id}/apps/app-b/role`, { role: "viewer" }, syncEnv);
    expect(umCalls()).toHaveLength(0);
  });
});
