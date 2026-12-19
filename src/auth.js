// Identity and authorisation.
// Cloudflare Access authenticates every request before the Worker runs. This module reads the
// verified identity and never trusts a plain email header:
//   1. ctx.access (production requests), or
//   2. the signed Cf-Access-Jwt-Assertion header, verified here (preview URLs do not get ctx.access).
// If the sign-in provider is ever replaced, this is the module that changes.

import { createRemoteJWKSet, jwtVerify } from "jose";

const defaultLog = (entry) => console.warn(JSON.stringify(entry));

// One key set per team domain; jose caches the keys and refreshes them on rotation.
const remoteKeySets = new Map();
function accessKeys(teamDomain) {
  if (!remoteKeySets.has(teamDomain)) {
    remoteKeySets.set(teamDomain, createRemoteJWKSet(new URL(`https://${teamDomain}/cdn-cgi/access/certs`)));
  }
  return remoteKeySets.get(teamDomain);
}

function toActor(identity) {
  const email = typeof identity?.email === "string" ? identity.email.trim().toLowerCase() : "";
  if (!email) return null;
  return { email, name: typeof identity.name === "string" ? identity.name.trim() : "" };
}

/**
 * The signed-in user, or null. Fails closed on anything unexpected.
 * Every rejection is logged with its reason (and the audience seen), never with the email.
 * @param {object} [opts] { request, keys } – keys only for tests (a local JWKS)
 * @returns {Promise<{email: string, name: string} | null>}
 */
export async function getActor(ctx, env, log = defaultLog, opts = {}) {
  const reject = (reason, extra = {}) => {
    log({ event: "auth.rejected", reason, ...extra });
    return null;
  };
  if (!env?.ACCESS_AUD) return reject("not_configured");

  // 1. ctx.access, filled in by Cloudflare when Access authenticated this invocation.
  const access = ctx?.access;
  if (access && typeof access.getIdentity === "function") {
    if (access.aud !== env.ACCESS_AUD) {
      return reject("audience_mismatch", { aud: typeof access.aud === "string" ? access.aud : String(access.aud) });
    }
    let identity;
    try {
      identity = await access.getIdentity();
    } catch {
      return reject("identity_error");
    }
    return toActor(identity) ?? reject("no_email");
  }

  // 2. The Access JWT header, verified: signature (team keys), issuer, audience, expiry.
  const token = opts.request?.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return reject("no_access_context");
  if (!env.ACCESS_TEAM_DOMAIN) return reject("not_configured");
  let payload;
  try {
    ({ payload } = await jwtVerify(token, opts.keys ?? accessKeys(env.ACCESS_TEAM_DOMAIN), {
      issuer: `https://${env.ACCESS_TEAM_DOMAIN}`,
      audience: env.ACCESS_AUD,
      algorithms: ["RS256"],
    }));
  } catch {
    return reject("invalid_jwt");
  }
  return toActor(payload) ?? reject("no_email");
}

/** Owners are listed in the OWNER_EMAILS setting (comma-separated, case-insensitive). */
export function isOwner(actor, env) {
  if (!actor?.email) return false;
  const owners = String(env?.OWNER_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return owners.includes(actor.email);
}
