// Identity and authorisation.
// Cloudflare Access authenticates every request before the Worker runs; this module only
// reads the verified identity from ctx.access and never trusts a plain email header.
// If the sign-in provider is ever replaced, this is the module that changes.

const defaultLog = (entry) => console.warn(JSON.stringify(entry));

/**
 * The signed-in user, or null. Fails closed: no ctx.access, no or wrong audience, or no email → null.
 * Every rejection is logged with its reason (and the audience seen), never with the email.
 * @returns {Promise<{email: string, name: string} | null>}
 */
export async function getActor(ctx, env, log = defaultLog) {
  const reject = (reason, extra = {}) => {
    log({ event: "auth.rejected", reason, ...extra });
    return null;
  };

  const access = ctx?.access;
  if (!access || typeof access.getIdentity !== "function") return reject("no_access_context");
  // The audience must be configured and match: a token for another Access app is never accepted.
  if (!env?.ACCESS_AUD || access.aud !== env.ACCESS_AUD) {
    return reject("audience_mismatch", { aud: typeof access.aud === "string" ? access.aud : String(access.aud) });
  }

  let identity;
  try {
    identity = await access.getIdentity();
  } catch {
    return reject("identity_error");
  }
  const email = typeof identity?.email === "string" ? identity.email.trim().toLowerCase() : "";
  if (!email) return reject("no_email");
  return { email, name: typeof identity.name === "string" ? identity.name.trim() : "" };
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
