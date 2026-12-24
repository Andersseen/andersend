import { TestBed } from "@angular/core/testing";
import { describe, expect, it, vi } from "vitest";
import { DashboardApiError, createDashboardApi } from "./dashboard-api";
import { projectFromPath } from "./project";
import { SessionService } from "./session.service";

const failure = (status: number, code: string) =>
  Response.json({ error: { code, message: "nope", requestId: "r" } }, { status });

describe("createDashboardApi", () => {
  it("calls the same-origin backend without any credential", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ data: [] }));
    await createDashboardApi({ fetch }).apiKeys.list();

    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("/bff/v1/api-keys");
    expect(init.headers).not.toHaveProperty("Authorization");
    expect(init.headers["X-Requested-With"]).toBe("XMLHttpRequest");
    expect(init.cache).toBe("no-store");
  });

  it("names the project in its operations, not in the session or the health check", async () => {
    const fetch = vi.fn().mockImplementation(async () => Response.json({}));
    const api = createDashboardApi({ fetch, project: "portfolio" });
    for (const call of [api.stats.get, api.session.get, api.health.get]) {
      await call().catch(() => undefined);
    }
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "/bff/p/portfolio/v1/stats",
      "/bff/session",
      "/bff/health",
    ]);
  });

  it.each([
    ["/", null],
    ["/emails/p", null],
    ["/p/portfolio", "portfolio"],
    ["/p/forge-cms/emails/1", "forge-cms"],
    ["/p/Not%20A%20Name/emails", null],
  ])("reads the project in %s", (path, project) => {
    expect(projectFromPath(path)).toBe(project);
  });

  it.each([
    [failure(401, "auth_required"), 401],
    [failure(403, "forbidden_identity"), 403],
    [{ type: "opaqueredirect", ok: false, status: 0 } as Response, 401],
  ])("reports a lost identity (%#)", async (response, status) => {
    const onAuthFailure = vi.fn();
    const api = createDashboardApi({ fetch: vi.fn().mockResolvedValue(response), onAuthFailure });
    await expect(api.stats.get()).rejects.toBeInstanceOf(DashboardApiError);
    expect(onAuthFailure).toHaveBeenCalledWith(status);
  });

  it("does not sign the owner out when the API key lacks a scope", async () => {
    const onAuthFailure = vi.fn();
    const fetch = vi.fn().mockResolvedValue(failure(403, "api_forbidden"));
    await expect(createDashboardApi({ fetch, onAuthFailure }).stats.get()).rejects.toMatchObject({
      status: 403,
    });
    expect(onAuthFailure).not.toHaveBeenCalled();
  });

  it.each([
    [401, "unauthenticated"],
    [403, "forbidden"],
    [503, "unavailable"],
  ])("turns a %i session answer into the %s state", async (status, kind) => {
    const sessions = TestBed.inject(SessionService);
    const fetch = vi.fn().mockResolvedValue(failure(status, "x"));
    await sessions.load(createDashboardApi({ fetch }));
    expect(sessions.state().kind).toBe(kind);
    expect(sessions.session()).toBeNull();
  });
});
