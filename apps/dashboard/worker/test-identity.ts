/** Test-only Access identities: a throwaway RSA key pair stands in for the team's signing keys. */
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { KeyResolver } from "./access";

export const TEAM = "https://test-team.cloudflareaccess.com";
export const AUDIENCE = "test-audience-tag";
export const OWNER = "owner@example.com";
export const ORIGIN = "https://dashboard.example.com";

export async function createTestAccess() {
  const real = await generateKeyPair("RS256");
  const impostor = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(real.publicKey)), kid: "test-key", alg: "RS256" };
  const local = createLocalJWKSet({ keys: [jwk] });
  const keys: KeyResolver = () => local;

  function token(
    options: {
      claims?: Record<string, unknown>;
      issuer?: string;
      audience?: string;
      expiresAt?: number;
      notBefore?: number;
      forged?: boolean;
    } = {},
  ): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const jwt = new SignJWT({ type: "app", email: OWNER, ...options.claims })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer(options.issuer ?? TEAM)
      .setAudience([options.audience ?? AUDIENCE])
      .setSubject("test-subject")
      .setIssuedAt(now - 60)
      .setExpirationTime(options.expiresAt ?? now + 600);
    if (options.notBefore) jwt.setNotBefore(options.notBefore);
    return jwt.sign(options.forged ? impostor.privateKey : real.privateKey);
  }

  return { keys, token };
}
