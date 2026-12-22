/**
 * Worker configuration. Everything is validated on every request and anything doubtful counts as
 * missing: the dashboard fails closed. Problems are reported by setting NAME only.
 */
export interface DashboardEnv {
  /** `local` enables the development bypass; anything else (or unset) means Cloudflare Access. */
  DASHBOARD_AUTH_MODE?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  ACCESS_OWNER_EMAILS?: string;
  DASHBOARD_ORIGIN?: string;
  ANDERSEND_API_URL?: string;
  ANDERSEND_API_KEY?: string;
  ASSETS?: { fetch(request: Request): Promise<Response> };
}

export interface AccessSettings {
  teamDomain: string;
  audience: string;
  ownerEmails: ReadonlySet<string>;
  origin: string;
}

export type AuthConfig =
  | { mode: "local" }
  | { mode: "access"; access: AccessSettings }
  | { mode: "invalid"; missing: string[] };

export interface ApiConfig {
  url: string | null;
  key: string | null;
  missing: string[];
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const TEAM_DOMAIN = /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/;
/** The seeded development key: never acceptable as a production credential. */
const DEV_KEY_PREFIX = "and_dev_";

export function isLoopbackUrl(value: string | URL): boolean {
  return LOOPBACK_HOSTS.has(new URL(value).hostname);
}

/** An origin-only URL: https, or http on loopback; no credentials, path, query or fragment. */
function parseOrigin(value: string | undefined): string | null {
  const raw = value?.trim().replace(/\/$/, "");
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const secure = url.protocol === "https:" || (url.protocol === "http:" && isLoopbackUrl(url));
    return secure && url.origin === raw ? url.origin : null;
  } catch {
    return null;
  }
}

export function readApiConfig(env: DashboardEnv): ApiConfig {
  const url = parseOrigin(env.ANDERSEND_API_URL);
  let key = env.ANDERSEND_API_KEY?.trim() || null;
  if (key && /\s/.test(key)) key = null;
  // A development key may only ever travel to a development API.
  if (key?.startsWith(DEV_KEY_PREFIX) && !(url && isLoopbackUrl(url))) key = null;

  const missing: string[] = [];
  if (!url) missing.push("ANDERSEND_API_URL");
  if (!key) missing.push("ANDERSEND_API_KEY");
  return { url, key, missing };
}

export function readAuthConfig(env: DashboardEnv): AuthConfig {
  if (env.DASHBOARD_AUTH_MODE === "local") {
    const api = parseOrigin(env.ANDERSEND_API_URL);
    // Local mode is meaningless (and dangerous) against anything but a local API.
    return api && isLoopbackUrl(api)
      ? { mode: "local" }
      : { mode: "invalid", missing: ["ANDERSEND_API_URL"] };
  }

  const teamDomain = env.ACCESS_TEAM_DOMAIN?.trim().replace(/\/$/, "") ?? "";
  const audience = env.ACCESS_AUD?.trim() ?? "";
  const emails = (env.ACCESS_OWNER_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  const origin = parseOrigin(env.DASHBOARD_ORIGIN);

  const missing: string[] = [];
  if (!TEAM_DOMAIN.test(teamDomain)) missing.push("ACCESS_TEAM_DOMAIN");
  if (!audience || /\s/.test(audience)) missing.push("ACCESS_AUD");
  if (emails.length === 0 || !emails.every((email) => /^[^\s@*]+@[^\s@*]+$/.test(email))) {
    missing.push("ACCESS_OWNER_EMAILS");
  }
  if (!origin || !origin.startsWith("https://")) missing.push("DASHBOARD_ORIGIN");
  if (missing.length > 0) return { mode: "invalid", missing };

  return {
    mode: "access",
    access: { teamDomain, audience, ownerEmails: new Set(emails), origin: origin! },
  };
}
