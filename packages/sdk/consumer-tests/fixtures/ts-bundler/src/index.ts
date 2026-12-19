// Type-level consumer check under Bundler resolution: compiled by `tsc --noEmit` only.
import {
  createAndersendClient,
  API_SCOPES,
  EMAIL_STATUSES,
  type AndersendClientOptions,
  type ApiScope,
  type EmailContentResponse,
  type EmailEvent,
  type EmailListResponse,
  type EmailResponse,
  type SendEmailAcceptedResponse,
  type SendOptions,
  type SendResult,
  type Template,
} from "@andersseen/andersend";

const options: AndersendClientOptions = { apiKey: "and_test_x", timeoutMs: 1000 };
const client = createAndersendClient(options);

async function types(opts: SendOptions) {
  const result: SendResult = await client.send({ to: "a@b.co", subject: "s", text: "t" }, opts);
  const accepted: SendEmailAcceptedResponse = await client.emails.send({
    to: ["a@b.co"],
    subject: "s",
    text: "t",
    idempotencyKey: "k",
  });
  const one: EmailResponse = await client.emails.get(result.id);
  const list: EmailListResponse = await client.emails.list({ page: 1 });
  const content: EmailContentResponse = await client.emails.getContent(result.id);
  const events: EmailEvent[] = await client.emails.getEvents(result.id);
  const templates: Template[] = await client.templates.list();
  return [accepted, one, list, content, events, templates, API_SCOPES, EMAIL_STATUSES] as const;
}
const scope: ApiScope = "emails:send";
void types;
void scope;
