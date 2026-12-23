import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { AccessSettings } from "./config";

export type AccessResult =
  | { ok: true; email: string }
  | { ok: false; status: 401 | 403 | 503; reason: string };

export type KeyResolver = (teamDomain: string) => JWTVerifyGetKey;

const remoteSets = new Map<string, JWTVerifyGetKey>();

/** The team's published signing keys, cached per isolate and refetched by `jose` on rotation. */
export const remoteKeys: KeyResolver = (teamDomain) => {
  let set = remoteSets.get(teamDomain);
  if (!set) {
    set = createRemoteJWKSet(new URL(`${teamDomain}/cdn-cgi/access/certs`));
    remoteSets.set(teamDomain, set);
  }
  return set;
};

/** Errors that mean "this token is bad", as opposed to "the keys could not be obtained". */
const TOKEN_ERRORS = [
  errors.JWSSignatureVerificationFailed,
  errors.JWTExpired,
  errors.JWTClaimValidationFailed,
  errors.JWTInvalid,
  errors.JWSInvalid,
  errors.JWKSNoMatchingKey,
  errors.JOSEAlgNotAllowed,
  errors.JOSENotSupported,
];

/**
 * Verifies the application token Access adds to every request it lets through. Only this header is
 * trusted: not the cookie, and never the unsigned `Cf-Access-Authenticated-User-Email`.
 */
export async function verifyAccess(
  request: Request,
  settings: AccessSettings,
  keys: KeyResolver,
): Promise<AccessResult> {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return { ok: false, status: 401, reason: "token_missing" };

  try {
    const { payload } = await jwtVerify(token, keys(settings.teamDomain), {
      issuer: settings.teamDomain,
      audience: settings.audience,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "iat"],
      clockTolerance: 5,
    });
    const email = typeof payload["email"] === "string" ? payload["email"].toLowerCase() : "";
    // `type: "org"` is the team-wide session token; service tokens carry no email.
    if (payload["type"] !== "app" || !email) {
      return { ok: false, status: 403, reason: "not_a_user_token" };
    }
    if (!settings.ownerEmails.has(email)) return { ok: false, status: 403, reason: "not_an_owner" };
    return { ok: true, email };
  } catch (error) {
    return TOKEN_ERRORS.some((type) => error instanceof type)
      ? { ok: false, status: 401, reason: "token_invalid" }
      : { ok: false, status: 503, reason: "keys_unavailable" };
  }
}
