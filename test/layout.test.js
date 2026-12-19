import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { handle } from "../src/index.js";
import { get, owner } from "./helpers.js";

describe("navigation", () => {
  it("has links to overview, apps and users, marking the current page", async () => {
    const html = await (await handle(get("/users"), env, owner)).text();
    expect(html).toContain('href="/apps"');
    expect(html).toMatch(/href="\/users" aria-current="page"/);
  });

  it("has a sign-out link to the Cloudflare Access logout URL, in both languages", async () => {
    const fi = await (await handle(get("/"), env, owner)).text();
    expect(fi).toMatch(/<a href="\/cdn-cgi\/access\/logout"[^>]*>Kirjaudu ulos<\/a>/);
    const en = await (await handle(get("/", { Cookie: "lang=en" }), env, owner)).text();
    expect(en).toMatch(/<a href="\/cdn-cgi\/access\/logout"[^>]*>Sign out<\/a>/);
  });
});

describe("language switch on every page", () => {
  it("?lang=en on /users sets the cookie and returns to /users, keeping other parameters", async () => {
    const res = await handle(get("/users?q=anna&lang=en"), env, owner);
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("https://example.com/users?q=anna");
    expect(res.headers.get("Set-Cookie")).toMatch(/^lang=en;/);
  });
});
