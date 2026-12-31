/**
 * The dashboard's own API adapter. It talks only to the same-origin backend (`/bff`), holds no
 * credential, and validates every response with the shared contracts. The public SDK is not used
 * here on purpose: it requires an API key, which a browser must never have.
 */
import {
  apiKeyListResponseSchema,
  dashboardStatsSchema,
  emailContentResponseSchema,
  emailEventListResponseSchema,
  emailListResponseSchema,
  emailResponseSchema,
  healthResponseSchema,
  previewTemplateResponseSchema,
  sendEmailAcceptedResponseSchema,
  templateListResponseSchema,
  templateSchema,
  type CreateTemplateInput,
  type EmailListQuery,
  type SendEmailRequest,
  type TemplateVariables,
  type UpdateTemplateInput,
} from "@andersseen/contracts";
import { DASHBOARD_HEADER, type DashboardSession } from "../../../shared/session";

export class DashboardApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "DashboardApiError";
  }
}

interface Schema<T> {
  safeParse(input: unknown): { success: true; data: T } | { success: false };
}

export interface DashboardApiOptions {
  fetch?: typeof fetch;
  /** Sent with every project operation; `null` for a dashboard with one unnamed project. */
  project?: string | null;
  /** Called when the identity is no longer accepted, so the app can take the content down. */
  onAuthFailure?: (status: 401 | 403) => void;
}

const sessionSchema: Schema<DashboardSession> = {
  safeParse(input) {
    const value = input as Partial<DashboardSession> | null;
    return value &&
      (value.mode === "access" || value.mode === "local") &&
      typeof value.apiConfigured === "boolean" &&
      Array.isArray(value.projects) &&
      Array.isArray(value.missingConfig)
      ? { success: true, data: value as DashboardSession }
      : { success: false };
  },
};

export type DashboardApi = ReturnType<typeof createDashboardApi>;

export function createDashboardApi(options: DashboardApiOptions = {}) {
  const fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  async function request<T>(
    path: string,
    schema: Schema<T>,
    init: { method?: "POST" | "PUT"; body?: unknown } = {},
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      // Makes Access answer 401 (not a login redirect) when the session has expired.
      "X-Requested-With": "XMLHttpRequest",
      [DASHBOARD_HEADER]: "1",
    };
    if (init.body !== undefined) headers["Content-Type"] = "application/json";

    const scope = options.project && path.startsWith("/v1/") ? `/p/${options.project}` : "";
    let response: Response;
    try {
      response = await fetchImpl(`/bff${scope}${path}`, {
        method: init.method ?? "GET",
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        credentials: "same-origin",
        cache: "no-store",
        redirect: "manual",
      });
    } catch {
      throw new DashboardApiError(0, "network_error", "Could not reach the dashboard server.");
    }

    // A redirect here can only be Access sending us to its login page.
    if (response.type === "opaqueredirect") {
      options.onAuthFailure?.(401);
      throw new DashboardApiError(401, "auth_required", "Sign in again to continue.");
    }

    const body: unknown = await response.json().catch(() => undefined);
    const error = (body as { error?: { code?: unknown; message?: unknown } } | undefined)?.error;
    const code = typeof error?.code === "string" ? error.code : "unknown_error";

    // Health is meaningful even when degraded, and the BFF returns it as a success.
    if (!response.ok) {
      if (response.status === 401) options.onAuthFailure?.(401);
      // `api_forbidden` is a missing key scope, not a problem with who is signed in.
      if (response.status === 403 && code !== "api_forbidden") options.onAuthFailure?.(403);
      const message = typeof error?.message === "string" ? error.message : "The request failed.";
      throw new DashboardApiError(response.status, code, message);
    }

    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      throw new DashboardApiError(response.status, "bad_response", "Unexpected response.");
    }
    return parsed.data;
  }

  const id = encodeURIComponent;

  return {
    session: { get: () => request("/session", sessionSchema) },
    health: { get: () => request("/health", healthResponseSchema) },
    stats: { get: () => request("/v1/stats", dashboardStatsSchema) },
    emails: {
      list(query: Partial<EmailListQuery> = {}) {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(query)) {
          if (value !== undefined) params.set(key, String(value));
        }
        const search = params.toString();
        return request(`/v1/emails${search ? `?${search}` : ""}`, emailListResponseSchema);
      },
      send: (input: SendEmailRequest) =>
        request("/v1/emails", sendEmailAcceptedResponseSchema, { method: "POST", body: input }),
      get: (emailId: string) => request(`/v1/emails/${id(emailId)}`, emailResponseSchema),
      getEvents: async (emailId: string) =>
        (await request(`/v1/emails/${id(emailId)}/events`, emailEventListResponseSchema)).data,
      getContent: (emailId: string) =>
        request(`/v1/emails/${id(emailId)}/content`, emailContentResponseSchema),
    },
    templates: {
      list: async () => (await request("/v1/templates", templateListResponseSchema)).data,
      get: (templateId: string) => request(`/v1/templates/${id(templateId)}`, templateSchema),
      create: (input: CreateTemplateInput) =>
        request("/v1/templates", templateSchema, { method: "POST", body: input }),
      update: (templateId: string, input: UpdateTemplateInput) =>
        request(`/v1/templates/${id(templateId)}`, templateSchema, { method: "PUT", body: input }),
      preview: (templateId: string, variables: TemplateVariables = {}) =>
        request(`/v1/templates/${id(templateId)}/preview`, previewTemplateResponseSchema, {
          method: "POST",
          body: { variables },
        }),
    },
    apiKeys: {
      list: async () => (await request("/v1/api-keys", apiKeyListResponseSchema)).data,
    },
  };
}
