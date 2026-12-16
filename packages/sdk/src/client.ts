import { createApiKeysResource, type ApiKeysResource } from "./api-keys";
import { createEmailsResource, type EmailsResource } from "./emails";
import { createHealthResource, type HealthResource } from "./health";
import { createHttpClient, type AndersendClientOptions } from "./http-client";
import { createSend, type EmailSender, type SendMessage } from "./send";
import { createStatsResource, type StatsResource } from "./stats";
import { createTemplatesResource, type TemplatesResource } from "./templates";

export interface AndersendClient extends EmailSender {
  /** Send one transactional email; resolves once the API has accepted (queued) it. */
  send(message: SendMessage): Promise<{ id: string }>;
  emails: EmailsResource;
  templates: TemplatesResource;
  stats: StatsResource;
  health: HealthResource;
  apiKeys: ApiKeysResource;
}

export function createAndersendClient(options: AndersendClientOptions): AndersendClient {
  const http = createHttpClient(options);

  return {
    send: createSend(options),
    emails: createEmailsResource(http),
    templates: createTemplatesResource(http),
    stats: createStatsResource(http),
    health: createHealthResource(http),
    apiKeys: createApiKeysResource(http),
  };
}
