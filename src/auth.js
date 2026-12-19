// Identity and authorisation.
// Cloudflare Access authenticates every request before the Worker runs; this module only
// reads the verified identity from ctx.access and never trusts a plain email header.
// If the sign-in provider is ever replaced, this is the module that changes.

/**
 * The signed-in user, or null. Fails closed: no ctx.access, no or wrong audience, or no email → null.
 * @returns {Promise<{email: string, name: string} | null>}
 */
export async function getActor(ctx, env) {
  const access = ctx?.access;
  if (!access || typeof access.getIdentity !== "function") return null;
  // The audience must be configured and match: a token for another Access app is never accepted.
  if (!env?.ACCESS_AUD || access.aud !== env.ACCESS_AUD) return null;

  let identity;
  try {
    identity = await access.getIdentity();
  } catch {
    return null;
  }
  const email = typeof identity?.email === "string" ? identity.email.trim().toLowerCase() : "";
  if (!email) return null;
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
