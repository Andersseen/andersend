import { DASHBOARD_HEADER, PROJECT_PATH, type DashboardSession } from "../shared/session";
import { remoteKeys, verifyAccess, type KeyResolver } from "./access";
import { isLoopbackUrl, readApiConfig, readAuthConfig, type DashboardEnv } from "./config";
import { errorJson, errorPage, json, secured } from "./responses";
import { ROUTES, type BffRoute } from "./routes";
import { UPSTREAM_TIMEOUT_MS, callUpstream, readBody } from "./upstream";

export interface DashboardDeps {
  fetch?: typeof fetch;
  keys?: KeyResolver;
  timeoutMs?: number;
  log?: (entry: Record<string, unknown>) => void;
}

const BFF_PREFIX = "/bff";
const STATUS_TITLE: Record<number, string> = {
  401: "Sign-in required",
  403: "Access denied",
  503: "Dashboard unavailable",
};

/**
 * The whole dashboard Worker. Order matters: configuration, approved host, identity, and only then
 * anything else, static assets included.
 */
export function createDashboardWorker(deps: DashboardDeps = {}) {
  const upstream = {
    fetch: deps.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init)),
    timeoutMs: deps.timeoutMs ?? UPSTREAM_TIMEOUT_MS,
  };
  const keys = deps.keys ?? remoteKeys;
  const log = deps.log ?? ((entry) => console.log(JSON.stringify(entry)));

  async function handle(request: Request, env: DashboardEnv): Promise<Response> {
    const started = Date.now();
    const requestId = crypto.randomUUID();
    const url = new URL(request.url);
    const isBff = url.pathname === BFF_PREFIX || url.pathname.startsWith(`${BFF_PREFIX}/`);
    let routeName = isBff ? "bff" : "asset";

    /** Logs carry names, codes and timings only: never headers, paths with ids, bodies or errors. */
    const done = (response: Response, reason?: string) => {
      if (isBff || reason) {
        log({
          event: "dashboard_request",
          requestId,
          route: routeName,
          method: request.method,
          status: response.status,
          reason,
          durationMs: Date.now() - started,
        });
      }
      return response;
    };
    const refuse = (status: number, code: string, message: string) =>
      done(
        isBff
          ? errorJson(status, code, message, requestId)
          : errorPage(status, STATUS_TITLE[status] ?? "Unavailable", message),
        code,
      );

    const auth = readAuthConfig(env);
    if (auth.mode === "invalid") {
      return refuse(
        503,
        "auth_not_configured",
        `The dashboard is closed until it is configured. Missing or invalid: ${auth.missing.join(", ")}.`,
      );
    }

    let email: string | null = null;
    if (auth.mode === "local") {
      if (!isLoopbackUrl(url)) {
        return refuse(403, "unapproved_host", "Local mode only serves loopback addresses.");
      }
    } else {
      if (url.origin !== auth.access.origin) {
        return refuse(
          403,
          "unapproved_host",
          "This address is not the approved dashboard address.",
        );
      }
      const result = await verifyAccess(request, auth.access, keys);
      if (!result.ok) {
        const message = {
          401: "Sign in through Cloudflare Access to continue.",
          403: "This account is not allowed to use the dashboard.",
          503: "Sign-in cannot be verified right now. Try again shortly.",
        }[result.status];
        const code = { 401: "auth_required", 403: "forbidden_identity", 503: "auth_unavailable" };
        return done(
          isBff
            ? errorJson(result.status, code[result.status], message, requestId)
            : errorPage(result.status, STATUS_TITLE[result.status]!, message),
          result.reason,
        );
      }
      email = result.email;
    }

    if (!isBff) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return refuse(405, "method_not_allowed", "Method not allowed.");
      }
      if (!env.ASSETS) return refuse(503, "assets_unavailable", "Assets are not available.");
      const asset = await env.ASSETS.fetch(request);
      const immutable = asset.ok && url.pathname.startsWith("/assets/");
      // The assets binding answers unknown paths with the app's page. For a build artifact that means
      // the file is gone: as a page it could not run, and a browser would keep it for a year.
      if (immutable && asset.headers.get("Content-Type")?.startsWith("text/html")) {
        return secured(new Response(null, { status: 404 }));
      }
      // Build artifacts have hashed names and no data; documents must always be revalidated.
      return secured(asset, immutable ? "private, max-age=31536000, immutable" : undefined);
    }

    // Browsers label the initiator; nothing from another site may talk to the backend.
    const site = request.headers.get("Sec-Fetch-Site");
    if (site === "cross-site" || site === "same-site") {
      return refuse(403, "forbidden_origin", "Cross-site requests are not allowed.");
    }

    const fullPath = url.pathname.slice(BFF_PREFIX.length);
    // `/p/<project>/v1/…` names the project; its key is looked up here and never leaves the Worker.
    const [, project, projectPath] = PROJECT_PATH.exec(fullPath) ?? [];
    const path = project && projectPath?.startsWith("/v1/") ? projectPath : fullPath;
    const api = readApiConfig(env);

    if (path === "/session") {
      routeName = "session";
      if (request.method !== "GET") return refuse(405, "method_not_allowed", "Method not allowed.");
      const session: DashboardSession = {
        mode: auth.mode,
        email,
        apiConfigured: api.missing.length === 0,
        projects: [...api.projects.keys()],
        missingConfig: api.missing,
      };
      return done(json(session));
    }

    const matches = ROUTES.filter((candidate) => candidate.pattern.test(path));
    if (matches.length === 0) return refuse(404, "not_found", "Unknown dashboard operation.");
    const route: BffRoute | undefined = matches.find(
      (candidate) => candidate.method === request.method,
    );
    if (!route) return refuse(405, "method_not_allowed", "Method not allowed.");
    routeName = route.name;

    if (route.method !== "GET") {
      const expected = auth.mode === "access" ? auth.access.origin : url.origin;
      const type = request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
      if (
        request.headers.get("Origin") !== expected ||
        request.headers.get(DASHBOARD_HEADER) !== "1" ||
        type !== "application/json"
      ) {
        return refuse(403, "forbidden_origin", "This request did not come from the dashboard.");
      }
    }

    const params = [...url.searchParams.keys()];
    if (params.length > 0) {
      const allowed =
        route.query &&
        params.length === new Set(params).size &&
        params.every((key) => route.query!.keys.includes(key)) &&
        route.query.schema.safeParse(Object.fromEntries(url.searchParams)).success;
      if (!allowed) return refuse(400, "validation_error", "Unsupported query parameters.");
    }

    if (!api.url || api.missing.length > 0) {
      return refuse(503, "not_configured", `Missing or invalid: ${api.missing.join(", ")}.`);
    }
    // No fallback to another project: the owner would read, or send from, the wrong one.
    const key = project ? api.projects.get(project) : api.key;
    if (!key && route.authenticated !== false) {
      return refuse(404, "unknown_project", "This dashboard does not manage that project.");
    }

    let body: string | undefined;
    if (route.body) {
      const read = await readBody(request, route);
      if ("status" in read) {
        return refuse(read.status, "validation_error", "The request body was rejected.");
      }
      body = read.body;
    }

    const response = await callUpstream(
      upstream,
      route,
      {
        url: api.url,
        key: key ?? "",
        id: route.pattern.exec(path)?.[1] ?? "",
        search: params.length > 0 ? `?${url.searchParams}` : "",
      },
      { body, idempotencyKey: request.headers.get("Idempotency-Key"), requestId },
    );
    return done(response);
  }

  return {
    async fetch(request: Request, env: DashboardEnv): Promise<Response> {
      try {
        return await handle(request, env);
      } catch (error) {
        log({
          event: "dashboard_error",
          error: error instanceof Error ? error.name : "unknown",
        });
        return errorJson(500, "internal_error", "Something went wrong.", crypto.randomUUID());
      }
    },
  };
}
