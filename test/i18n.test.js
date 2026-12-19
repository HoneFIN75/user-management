import { describe, expect, it } from "vitest";
import en from "../locales/en.json";
import fi from "../locales/fi.json";
import { handle } from "../src/index.js";
import { env } from "cloudflare:test";

const BASE = "https://example.com";
const owner = { email: "tuomo.rikman@gmail.com", name: "Tuomo" };

describe("locale files", () => {
  it("fi and en have exactly the same keys", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(fi).sort());
  });
  it("no translation is empty", () => {
    for (const [locale, dict] of Object.entries({ fi, en })) {
      for (const [key, value] of Object.entries(dict)) expect(value.trim(), `${locale}:${key}`).not.toBe("");
    }
  });
  it("placeholders match between languages", () => {
    const vars = (s) => (s.match(/\{\w+\}/g) || []).sort();
    for (const key of Object.keys(fi)) expect(vars(en[key]), key).toEqual(vars(fi[key]));
  });
});

describe("language in the UI", () => {
  it("Finnish by default", async () => {
    const html = await (await handle(new Request(`${BASE}/`), env, owner)).text();
    expect(html).toContain('<html lang="fi">');
    expect(html).toContain("Käyttäjähallinta");
  });
  it("English with the cookie", async () => {
    const req = new Request(`${BASE}/`, { headers: { Cookie: "lang=en" } });
    const html = await (await handle(req, env, owner)).text();
    expect(html).toContain('<html lang="en">');
    expect(html).toContain("User management");
  });
  it("?lang=en sets a secure cookie and redirects", async () => {
    const res = await handle(new Request(`${BASE}/?lang=en`), env, owner);
    expect(res.status).toBe(303);
    expect(res.headers.get("Set-Cookie")).toMatch(/lang=en;.*HttpOnly; Secure; SameSite=Lax/);
  });
});
