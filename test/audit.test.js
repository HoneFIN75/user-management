import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { handle } from "../src/index.js";
import { formPost, get, owner, stranger } from "./helpers.js";

beforeAll(async () => {
  await handle(formPost("/apps", { slug: "audit-a", name: "Audit A" }), env, owner);
  await handle(formPost("/apps", { slug: "audit-b", name: "Audit B" }), env, owner);
  await handle(formPost("/users/invite", { email: "alma@example.org", name: "Alma Audit", locale: "fi", app: "audit-a", role: "viewer" }), env, owner);
});

describe("audit log view (owner)", () => {
  it("lists changes newest first with actor, action, target and app", async () => {
    const html = await (await handle(get("/audit"), env, owner)).text();
    expect(html).toContain("Käyttäjä kutsuttiin");
    expect(html).toContain("Sovellus rekisteröitiin");
    expect(html).toContain("Alma Audit");
    const rows = html.slice(html.indexOf("<tbody>"));
    expect(rows.indexOf("Käyttäjä kutsuttiin")).toBeLessThan(rows.indexOf("Sovellus rekisteröitiin"));
  });

  it("filters by app and by action", async () => {
    const byApp = await (await handle(get("/audit?app=audit-b"), env, owner)).text();
    expect(byApp).toContain("Audit B");
    expect(byApp).not.toContain("Alma Audit");
    const byAction = await (await handle(get("/audit?action=user.invited"), env, owner)).text();
    expect(byAction).not.toContain("Sovellus rekisteröitiin</td>");
    expect((await handle(get("/audit?action=%3Cscript%3E&app=Bad"), env, owner)).status).toBe(200);
  });

  it("the overview shows the latest changes", async () => {
    const html = await (await handle(get("/"), env, owner)).text();
    expect(html).toContain("Viimeisimmät muutokset");
    expect(html).toContain("Käyttäjä kutsuttiin");
  });

  it("a non-owner cannot see the audit log (403)", async () => {
    expect((await handle(get("/audit"), env, stranger)).status).toBe(403);
  });
});

describe("copy button script", () => {
  it("an approved role reads as words, not as its code", async () => {
    await env.DB.prepare("INSERT INTO audit_log (actor, action, target_type, target_id, app_id, details) SELECT ?, 'role.approved', 'role', 1, id, '{}' FROM apps WHERE slug = 'audit-a'").bind(owner.email).run();
    const html = await (await handle(get("/audit"), env, owner)).text();
    expect(html).toContain("Rooli hyväksyttiin");
  });

  it("the invite form's role list follows the chosen app, and a hidden role falls back to Viewer", async () => {
    const js = await (await SELF.fetch("https://example.com/app.js")).text();
    expect(js).toContain('if (event.target.id === "app") showAppRoles();');
    expect(js).toContain('group.dataset.app === app.value');
    expect(js).toContain('chosen.parentElement.disabled)) role.value = "viewer";');
  });

  it("is served from our own origin and allowed by the CSP without inline scripts", async () => {
    const res = await SELF.fetch("https://example.com/app.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("javascript");
    const csp = res.headers.get("Content-Security-Policy");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain("unsafe-inline");
  });
});
