import { createApiKeysResource, type ApiKeysResource } from "./api-keys";
import { createEmailsResource, type EmailsResource } from "./emails";
import { createHealthResource, type HealthResource } from "./health";
import { createHttpClient } from "./http-client";
import {
  createSend,
  type EmailSender,
  type SendMessage,
  type SendOptions,
  type SendResult,
} from "./send";
import { createStatsResource, type StatsResource } from "./stats";
import { createTemplatesResource, type TemplatesResource } from "./templates";
import { resolveConfig, type AndersendClientOptions } from "./transport";

export interface AndersendClient extends EmailSender {
  /**
   * Send one transactional email. Resolves once the API has durably accepted (queued) it; that is
   * NOT delivery: poll `emails.getStatus(id)` for `sent`/`delivered`/`failed`/`delivery_unknown`.
   */
  send(message: SendMessage, options?: SendOptions): Promise<SendResult>;
  emails: EmailsResource;
  templates: TemplatesResource;
  stats: StatsResource;
  health: HealthResource;
  apiKeys: ApiKeysResource;
}

export function createAndersendClient(options: AndersendClientOptions): AndersendClient {
  const config = resolveConfig(options);
  const http = createHttpClient(config);

  return {
    send: createSend(config),
    emails: createEmailsResource(http),
    templates: createTemplatesResource(http),
    stats: createStatsResource(http),
    health: createHealthResource(http),
    apiKeys: createApiKeysResource(http),
  };
}
