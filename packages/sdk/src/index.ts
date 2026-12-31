// Public entry point of the published package. Anything not exported here is private: consumers
// never need to (and cannot) import `@andersseen/contracts`, which is bundled at build time.
export { createAndersendClient, type AndersendClient } from "./client";
export {
  AndersendApiError,
  AndersendAuthError,
  AndersendConfigError,
  AndersendInvalidInputError,
  AndersendProviderError,
  AndersendRateLimitError,
  AndersendSendError,
  type SendErrorKind,
} from "./errors";
export type { EmailSender, SendMessage, SendOptions, SendResult } from "./send";
export type { AndersendClientOptions, RequestOptions } from "./transport";
export type { EmailsResource, SendEmailInput } from "./emails";
export type { TemplatesResource } from "./templates";
export type { StatsResource } from "./stats";
export type { HealthResource } from "./health";
export type { ApiKeysResource } from "./api-keys";

// Shared HTTP contract types, re-exported from the single source of truth (Zod schemas in
// `@andersseen/contracts`), so they appear in the public declarations without being duplicated.
export type {
  ApiErrorCode,
  ApiKey,
  ApiKeyPreset,
  ApiKeySendLimits,
  ApiScope,
  ContentBlock,
  CreateTemplateInput,
  DashboardStats,
  DeliveryResult,
  DeliverySummary,
  DesignBlock,
  DesignTheme,
  EmailContentResponse,
  EmailContentState,
  EmailDelivery,
  EmailEvent,
  EmailEventType,
  EmailListQuery,
  EmailListResponse,
  EmailResponse,
  EmailStatus,
  EmailStatusResponse,
  HealthResponse,
  PreviewTemplateResponse,
  RecipientDelivery,
  SendEmailAcceptedResponse,
  SendEmailRequest,
  Template,
  TemplateDesign,
  TemplateVariables,
  UpdateTemplateInput,
} from "@andersseen/contracts";
export {
  API_KEY_PRESETS,
  API_SCOPES,
  DEFAULT_SENSITIVE_EXPIRES_IN_SECONDS,
  EMAIL_STATUSES,
  MAX_EXPIRES_IN_SECONDS,
  MAX_SENSITIVE_EXPIRES_IN_SECONDS,
  MIN_EXPIRES_IN_SECONDS,
  isValidIdempotencyKey,
} from "@andersseen/contracts";
