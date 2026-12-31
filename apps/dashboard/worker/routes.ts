/**
 * The complete list of API operations the dashboard can perform. Adding a feature means adding a
 * line here: there is no passthrough.
 */
import {
  apiKeyListResponseSchema,
  createTemplateInputSchema,
  dashboardStatsSchema,
  emailContentResponseSchema,
  emailEventListResponseSchema,
  emailListQuerySchema,
  emailListResponseSchema,
  emailResponseSchema,
  healthResponseSchema,
  previewTemplateInputSchema,
  previewTemplateResponseSchema,
  sendEmailAcceptedResponseSchema,
  sendEmailRequestSchema,
  templateListResponseSchema,
  templateSchema,
  updateTemplateInputSchema,
} from "@andersseen/contracts";

/** The part of a contract schema the backend uses. */
interface Schema {
  safeParse(input: unknown): { success: true; data: unknown } | { success: false };
}

export type Method = "GET" | "POST" | "PUT";

export interface BffRoute {
  /** Low-cardinality label used in logs. */
  name: string;
  method: Method;
  /** Matched against the path after `/bff`; captured ids are reused in `upstream`. */
  pattern: RegExp;
  upstream: (id: string) => string;
  response: Schema;
  /** Required for writes; the body must satisfy it. */
  body?: Schema;
  /** Accepted query parameters; any route without it accepts none. */
  query?: { keys: readonly string[]; schema: Schema };
  /** `false` for the API's public endpoint: no credential is attached. */
  authenticated?: false;
}

const ID = "([A-Za-z0-9_-]{1,128})";
const exact = (path: string) => new RegExp(`^${path}$`);

export const ROUTES: readonly BffRoute[] = [
  {
    name: "health",
    method: "GET",
    pattern: exact("/health"),
    upstream: () => "/health",
    response: healthResponseSchema,
    authenticated: false,
  },
  {
    name: "stats",
    method: "GET",
    pattern: exact("/v1/stats"),
    upstream: () => "/v1/stats",
    response: dashboardStatsSchema,
  },
  {
    name: "emails.list",
    method: "GET",
    pattern: exact("/v1/emails"),
    upstream: () => "/v1/emails",
    response: emailListResponseSchema,
    query: { keys: ["page", "pageSize", "status", "q"], schema: emailListQuerySchema },
  },
  {
    name: "emails.send",
    method: "POST",
    pattern: exact("/v1/emails"),
    upstream: () => "/v1/emails",
    response: sendEmailAcceptedResponseSchema,
    body: sendEmailRequestSchema,
  },
  {
    name: "emails.get",
    method: "GET",
    pattern: exact(`/v1/emails/${ID}`),
    upstream: (id) => `/v1/emails/${id}`,
    response: emailResponseSchema,
  },
  {
    name: "emails.events",
    method: "GET",
    pattern: exact(`/v1/emails/${ID}/events`),
    upstream: (id) => `/v1/emails/${id}/events`,
    response: emailEventListResponseSchema,
  },
  {
    name: "emails.content",
    method: "GET",
    pattern: exact(`/v1/emails/${ID}/content`),
    upstream: (id) => `/v1/emails/${id}/content`,
    response: emailContentResponseSchema,
  },
  {
    name: "templates.list",
    method: "GET",
    pattern: exact("/v1/templates"),
    upstream: () => "/v1/templates",
    response: templateListResponseSchema,
  },
  {
    name: "templates.create",
    method: "POST",
    pattern: exact("/v1/templates"),
    upstream: () => "/v1/templates",
    response: templateSchema,
    body: createTemplateInputSchema,
  },
  {
    name: "templates.get",
    method: "GET",
    pattern: exact(`/v1/templates/${ID}`),
    upstream: (id) => `/v1/templates/${id}`,
    response: templateSchema,
  },
  {
    name: "templates.update",
    method: "PUT",
    pattern: exact(`/v1/templates/${ID}`),
    upstream: (id) => `/v1/templates/${id}`,
    response: templateSchema,
    body: updateTemplateInputSchema,
  },
  {
    name: "templates.preview",
    method: "POST",
    pattern: exact(`/v1/templates/${ID}/preview`),
    upstream: (id) => `/v1/templates/${id}/preview`,
    response: previewTemplateResponseSchema,
    body: previewTemplateInputSchema,
  },
  {
    name: "api-keys.list",
    method: "GET",
    pattern: exact("/v1/api-keys"),
    upstream: () => "/v1/api-keys",
    response: apiKeyListResponseSchema,
  },
];
