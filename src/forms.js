// Reading form posts safely: CSRF check and a size limit before parsing.

export const MAX_FORM_BYTES = 8 * 1024;

/**
 * CSRF protection: POST is accepted only from a same-origin form.
 * 1) Origin present and not "null" → must equal our origin.
 * 2) Origin missing or "null" → accept only if the browser says Sec-Fetch-Site: same-origin
 *    (page scripts cannot set Sec-Fetch-* headers). "same-site" is not enough.
 */
export function isSameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== "null") return origin === new URL(request.url).origin;
  return request.headers.get("Sec-Fetch-Site") === "same-origin";
}

/**
 * Read an application/x-www-form-urlencoded body of at most MAX_FORM_BYTES.
 * Returns URLSearchParams, or null when the body is too large.
 */
export async function readForm(request) {
  const declared = Number(request.headers.get("Content-Length"));
  if (declared > MAX_FORM_BYTES) return null;
  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_FORM_BYTES) return null;
  return new URLSearchParams(new TextDecoder().decode(body));
}

/** Trimmed single-line text, or null if it has control characters (newlines included). */
export function cleanText(value) {
  const text = String(value ?? "").trim();
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u001f\u007f]/.test(text) ? null : text;
}
