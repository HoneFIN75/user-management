import { env } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { groupEmails, syncThenWrite } from "../src/access-sync.js";
import { handle } from "../src/index.js";
import { formPost, get, owner, stranger } from "./helpers.js";

// Production-like settings: Access sync is on only when both are present.
const syncEnv = { ...env, CF_API_TOKEN: "test-token", CF_ACCOUNT_ID: "acc123" };
const API = "https://api.cloudflare.com/client/v4/accounts/acc123/access/groups";

/** Fake Cloudflare API. `fail` decides per call whether to answer with an error. */
function fakeApi({ fail = () => false } = {}) {
  const calls = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init = {}) => {
    const call = { url: String(url), method: init.method, headers: new Headers(init.headers), body: init.body ? JSON.parse(init.body) : null };
    calls.push(call);
    if (fail(call, calls.length)) {
      return Response.json({ success: false, errors: [{ code: 10000, message: "boom" }], result: null }, { status: 500 });
    }
    const id = call.method === "POST" ? `group-${calls.length}` : call.url.split("/").pop();
    return Response.json({ success: true, errors: [], result: { id, name: call.body?.name } });
  });
  return calls;
}
const emailsOf = (call) => call.body.include.map((r) => r.email.email);
const app = (slug) => env.DB.prepare("SELECT * FROM apps WHERE slug = ?").bind(slug).first();
const userByEmail = (email) => env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();

async function linkedApp(slug) {
  await handle(formPost("/apps", { slug, name: slug }), syncEnv, owner);
  fakeApi();
  const res = await handle(formPost(`/apps/${slug}/access`, {}), syncEnv, owner);
  vi.restoreAllMocks();
  expect(res.status).toBe(303);
  return app(slug);
}
const invite = (email, slug, e = syncEnv) =>
  handle(formPost("/users/invite", { email, name: email.split("@")[0], locale: "fi", app: slug, role: "viewer" }), e, owner);
/** Test setup step that needs a working (fake) Access API, without recording calls. */
async function withApi(step) {
  fakeApi();
  try { return await step(); } finally { vi.restoreAllMocks(); }
}

afterEach(() => vi.restoreAllMocks());

describe("link an app to Cloudflare Access", () => {
  it("creates the group app:<slug> with the owners and current members, stores its id and logs it", async () => {
    await handle(formPost("/apps", { slug: "link-me", name: "Link me" }), syncEnv, owner);
    await invite("early@example.org", "link-me", env); // before linking: no API call needed
    const calls = fakeApi();
    const res = await handle(formPost("/apps/link-me/access", {}), syncEnv, owner);
    expect(res.status).toBe(303);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: API, method: "POST" });
    expect(calls[0].headers.get("Authorization")).toBe("Bearer test-token");
    expect(calls[0].body.name).toBe("app:link-me");
    expect(emailsOf(calls[0])).toEqual(["early@example.org", "tuomo.rikman@gmail.com"]);
    expect((await app("link-me")).access_group_id).toBe("group-1");
    const audit = await env.DB.prepare("SELECT * FROM audit_log WHERE action = 'app.access_linked'").first();
    expect(JSON.parse(audit.details)).toEqual({ group: "app:link-me" });
  });

  it("does nothing when Access sync is not configured (previews) and says so", async () => {
    await handle(formPost("/apps", { slug: "no-config", name: "No config" }), env, owner);
    const calls = fakeApi();
    const res = await handle(formPost("/apps/no-config/access", {}), env, owner);
    expect(res.status).toBe(409);
    expect(calls).toHaveLength(0);
    expect((await app("no-config")).access_group_id).toBeNull();
    const page = await (await handle(get("/apps/no-config"), env, owner)).text();
    expect(page).toContain("ei ole käytössä tässä ympäristössä");
  });

  it("a preview never syncs, even with the token and account id", async () => {
    const previewEnv = { ...syncEnv, ENVIRONMENT: "preview" };
    await handle(formPost("/apps", { slug: "preview-app", name: "Preview" }), previewEnv, owner);
    const calls = fakeApi();
    expect((await handle(formPost("/apps/preview-app/access", {}), previewEnv, owner)).status).toBe(409);
    expect(calls).toHaveLength(0);
  });

  it("keeps the app unlinked when Cloudflare refuses", async () => {
    await handle(formPost("/apps", { slug: "refused", name: "Refused" }), syncEnv, owner);
    fakeApi({ fail: () => true });
    const res = await handle(formPost("/apps/refused/access", {}), syncEnv, owner);
    expect(res.status).toBe(502);
    expect((await app("refused")).access_group_id).toBeNull();
  });
});

describe("memberships keep the Access group in sync", () => {
  beforeAll(async () => {
    await linkedApp("synced");
  });

  it("an invitation adds the email to the group before the database change", async () => {
    const calls = fakeApi();
    expect((await invite("new@example.org", "synced")).status).toBe(303);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("PUT");
    expect(calls[0].url).toBe(`${API}/${(await app("synced")).access_group_id}`);
    expect(emailsOf(calls[0])).toContain("new@example.org");
    expect(emailsOf(calls[0])).toContain("tuomo.rikman@gmail.com");
  });

  it("if Access fails, the invitation is not saved, an error is shown and the failure is logged", async () => {
    fakeApi({ fail: () => true });
    const res = await invite("blocked@example.org", "synced");
    expect(res.status).toBe(502);
    expect(await res.text()).toContain("Muutosta ei tehty");
    expect(await userByEmail("blocked@example.org")).toBeNull();
    const failed = await env.DB.prepare("SELECT details FROM audit_log WHERE action = 'access.sync_failed' ORDER BY id DESC").first("details");
    expect(JSON.parse(failed)).toMatchObject({ operation: "invite", app: "synced" });
  });

  it("removing from the app removes the email from the group; on failure the membership stays", async () => {
    await withApi(() => invite("leaver@example.org", "synced"));
    const u = await userByEmail("leaver@example.org");
    fakeApi({ fail: () => true });
    expect((await handle(formPost(`/users/${u.id}/apps/synced/remove`, {}), syncEnv, owner)).status).toBe(502);
    expect(await env.DB.prepare("SELECT count(*) AS n FROM memberships WHERE user_id = ?").bind(u.id).first("n")).toBe(1);

    vi.restoreAllMocks();
    const calls = fakeApi();
    expect((await handle(formPost(`/users/${u.id}/apps/synced/remove`, {}), syncEnv, owner)).status).toBe(303);
    expect(emailsOf(calls[0])).not.toContain("leaver@example.org");
    expect(await env.DB.prepare("SELECT count(*) AS n FROM memberships WHERE user_id = ?").bind(u.id).first("n")).toBe(0);
  });

  it("a role change does not touch Access (the group holds everyone with any role)", async () => {
    await withApi(() => invite("roler@example.org", "synced"));
    const u = await userByEmail("roler@example.org");
    const calls = fakeApi();
    expect((await handle(formPost(`/users/${u.id}/apps/synced/role`, { role: "admin" }), syncEnv, owner)).status).toBe(303);
    expect(calls).toHaveLength(0);
  });

  it("deleting a user in two linked apps reverts the first group if the second fails", async () => {
    await linkedApp("synced-two");
    await withApi(() => invite("twoapps@example.org", "synced"));
    await withApi(() => invite("twoapps@example.org", "synced-two"));
    const u = await userByEmail("twoapps@example.org");
    const calls = fakeApi({ fail: (_c, n) => n === 2 });
    expect((await handle(formPost(`/users/${u.id}/delete`, {}), syncEnv, owner)).status).toBe(502);
    expect(await userByEmail("twoapps@example.org")).not.toBeNull();
    expect(calls).toHaveLength(3);
    expect(emailsOf(calls[0])).not.toContain("twoapps@example.org"); // first app updated…
    expect(emailsOf(calls[2])).toContain("twoapps@example.org"); // …and put back
    expect(calls[2].url).toBe(calls[0].url);
  });

  it("an app that is not linked never calls Cloudflare", async () => {
    await handle(formPost("/apps", { slug: "public-app", name: "Public" }), syncEnv, owner);
    const calls = fakeApi();
    expect((await invite("visitor@example.org", "public-app")).status).toBe(303);
    expect(calls).toHaveLength(0);
  });
});

describe("syncThenWrite()", () => {
  it("reverts every group it changed when the database write fails", async () => {
    const calls = fakeApi();
    const changes = [{ app: { id: -1, slug: "x", access_group_id: "g1" }, add: "a@example.org" }];
    await expect(syncThenWrite(syncEnv, env.DB, changes, async () => { throw new Error("db down"); })).rejects.toThrow("db down");
    expect(calls).toHaveLength(2);
    expect(emailsOf(calls[0])).toContain("a@example.org");
    expect(emailsOf(calls[1])).not.toContain("a@example.org");
  });
});

describe("groupEmails()", () => {
  it("is owners plus members, lowercase, unique and sorted; never empty", () => {
    expect(groupEmails(["B@x.fi", "a@x.fi"], ["c@x.fi", "a@x.fi"])).toEqual(["a@x.fi", "b@x.fi", "c@x.fi"]);
    expect(() => groupEmails([], [])).toThrow();
  });
});

describe("seat counter", () => {
  it("counts distinct users who can sign in, owners included, against the free limit of 50", async () => {
    const seats = new Set([
      ...(await env.DB.prepare("SELECT email FROM users WHERE status != 'disabled'").all()).results.map((r) => r.email),
      owner.email,
    ]).size;
    const page = await (await handle(get("/"), env, owner)).text();
    expect(page).toContain(`${seats} / 50`);
  });
});

describe("authorisation (SPEC §2)", () => {
  it("a non-owner cannot link an app (403, no API call)", async () => {
    await handle(formPost("/apps", { slug: "not-yours", name: "Not yours" }), syncEnv, owner);
    const calls = fakeApi();
    expect((await handle(formPost("/apps/not-yours/access", {}), syncEnv, stranger)).status).toBe(403);
    expect((await handle(formPost("/apps/not-yours/access", {}, { Origin: "https://evil.example" }), syncEnv, owner)).status).toBe(403);
    expect(calls).toHaveLength(0);
    expect((await app("not-yours")).access_group_id).toBeNull();
  });
});
