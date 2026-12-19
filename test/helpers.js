// Shared test helpers: actors and request builders.

export const BASE = "https://example.com";
export const owner = { email: "tuomo.rikman@gmail.com", name: "Tuomo" };
export const stranger = { email: "someone@example.org", name: "Someone" };

/** A same-origin form POST, as a browser sends it from our own page. */
export function formPost(path, fields, headers = { Origin: BASE }) {
  return new Request(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(fields).toString(),
  });
}

export function get(path, headers = {}) {
  return new Request(`${BASE}${path}`, { headers });
}
