import {
  emailEventListResponseSchema,
  emailListResponseSchema,
  emailContentResponseSchema,
  emailResponseSchema,
  emailStatusResponseSchema,
  sendEmailAcceptedResponseSchema,
  isValidIdempotencyKey,
  sendEmailRequestSchema,
  type EmailContentResponse,
  type EmailEvent,
  type EmailListQuery,
  type EmailListResponse,
  type EmailResponse,
  type EmailStatusResponse,
  type SendEmailAcceptedResponse,
  type SendEmailRequest,
} from "@andersseen/contracts";
import type { HttpClient } from "./http-client";

export interface SendEmailInput extends SendEmailRequest {
  idempotencyKey?: string;
}

export interface EmailsResource {
  send(input: SendEmailInput): Promise<SendEmailAcceptedResponse>;
  list(query?: Partial<EmailListQuery>): Promise<EmailListResponse>;
  /** Operational metadata (needs `emails:read`): no body, variables or idempotency key. */
  get(id: string): Promise<EmailResponse>;
  /** Narrow delivery status (needs `emails:status`, the only read a sender key holds). */
  getStatus(id: string): Promise<EmailStatusResponse>;
  /**
   * Stored content of a NON-sensitive message (needs `emails:content`). For sensitive or purged
   * messages the content fields are null and `contentState` says why.
   */
  getContent(id: string): Promise<EmailContentResponse>;
  getEvents(id: string): Promise<EmailEvent[]>;
}

export function createEmailsResource(http: HttpClient): EmailsResource {
  return {
    async send(input) {
      const { idempotencyKey, ...body } = input;
      const payload = sendEmailRequestSchema.parse(body);
      if (idempotencyKey !== undefined && !isValidIdempotencyKey(idempotencyKey)) {
        throw new TypeError("Invalid idempotencyKey: use 1-255 visible ASCII characters");
      }

      return http.request(
        "/v1/emails",
        {
          method: "POST",
          body: JSON.stringify(payload),
          headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
        },
        sendEmailAcceptedResponseSchema,
      );
    },

    async list(query = {}) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) params.set(key, String(value));
      }
      const search = params.toString();

      return http.request(
        `/v1/emails${search ? `?${search}` : ""}`,
        { method: "GET" },
        emailListResponseSchema,
      );
    },

    async get(id) {
      return http.request(
        `/v1/emails/${encodeURIComponent(id)}`,
        { method: "GET" },
        emailResponseSchema,
      );
    },

    async getStatus(id) {
      return http.request(
        `/v1/emails/${encodeURIComponent(id)}/status`,
        { method: "GET" },
        emailStatusResponseSchema,
      );
    },

    async getContent(id) {
      return http.request(
        `/v1/emails/${encodeURIComponent(id)}/content`,
        { method: "GET" },
        emailContentResponseSchema,
      );
    },

    async getEvents(id) {
      const response = await http.request(
        `/v1/emails/${encodeURIComponent(id)}/events`,
        { method: "GET" },
        emailEventListResponseSchema,
      );
      return response.data;
    },
  };
}
