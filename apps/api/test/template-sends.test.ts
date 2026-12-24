import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { DEV_PROJECT_ID, get, post, readJson, row } from "./helpers";

const WELCOME = {
  name: "Ana",
  projectName: "Estetica PM",
  actionUrl: "https://consumer.example/start",
};
/** Values that only exist as template examples: none may ever reach a recipient. */
const EXAMPLES = /Andrii|Andersseen|mail\.andersseen\.dev/;

const send = (overrides: Record<string, unknown>) =>
  post({ to: ["user@example.com"], template: "welcome", ...overrides });

const emailCount = async () => (await row<{ n: number }>("SELECT COUNT(*) AS n FROM emails"))?.n;

async function storeTemplate(slug: string, parts: { subject: string; html?: string }) {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO templates (id, project_id, name, slug, subject, html, text, variables, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?3, ?4, ?5, 'text', '{"title":"Example title"}', ?6, ?6)`,
  )
    .bind(`tmpl_${slug}`, DEV_PROJECT_ID, slug, parts.subject, parts.html ?? "<p>x</p>", now)
    .run();
}

describe("template sends never use example values", () => {
  it("rejects a send that omits variables, naming them and storing nothing", async () => {
    const before = await emailCount();
    const response = await send({ variables: { name: "Ana" } });

    expect(response.status).toBe(422);
    const { error } = await readJson(response);
    expect(error.code).toBe("validation_error");
    expect(error.message).toContain("projectName");
    expect(error.message).toContain("actionUrl");
    expect(error.details.map((issue: { path: string[] }) => issue.path)).toEqual(
      expect.arrayContaining([
        ["variables", "projectName"],
        ["variables", "actionUrl"],
      ]),
    );
    expect(JSON.stringify(error)).not.toMatch(EXAMPLES);
    expect(JSON.stringify(error)).not.toContain("Ana");
    expect(await emailCount()).toBe(before);
  });

  it("rejects a misspelled variable name", async () => {
    const { actionUrl, ...rest } = WELCOME;
    const response = await send({ variables: { ...rest, actionURL: actionUrl } });
    expect(response.status).toBe(422);
    const { error } = await readJson(response);
    expect(error.message).toContain("actionUrl");
    expect(JSON.stringify(error)).not.toContain(actionUrl);
  });

  it("rejects a template send without any variables", async () => {
    expect((await send({})).status).toBe(422);
  });

  it("stores exactly the supplied values when complete, and tolerates extra variables", async () => {
    const response = await send({ variables: { ...WELCOME, unused: "x" } });
    expect(response.status).toBe(202);
    const { id } = await readJson(response);
    const content = await readJson(await get(`/v1/emails/${id}/content`));
    expect(`${content.subject}${content.text}`).toContain("Ana");
    const { subject, html, text } = content;
    expect(`${subject}${text}${html}`).toContain(WELCOME.actionUrl);
    expect(`${subject}${text}`).not.toMatch(EXAMPLES);
  });

  it("ignores variables used only by the parts the request replaces", async () => {
    await storeTemplate("audit-parts", { subject: "Hi {{title}}", html: "<p>{{body}}</p>" });
    const replaced = await send({ template: "audit-parts", subject: "Own", html: "<p>Own</p>" });
    expect(replaced.status).toBe(202);

    const partial = await send({ template: "audit-parts", subject: "Own" });
    expect(partial.status).toBe(422);
    const { error } = await readJson(partial);
    expect(error.message).toContain("body");
    expect(error.message).not.toContain("title");
  });

  it("treats inherited object properties as missing variables", async () => {
    await storeTemplate("audit-proto", { subject: "Hi {{constructor}}" });
    const response = await send({ template: "audit-proto" });
    expect(response.status).toBe(422);
    expect((await readJson(response)).error.message).toContain("constructor");
  });
});

describe("rendered subject", () => {
  it.each([
    ["empty", " "],
    ["too-long", "x".repeat(999)],
    ["line-break", "Hi\r\nBcc: other@example.com"],
  ])("rejects a subject that renders %s", async (label, title) => {
    await storeTemplate(`audit-${label}`, { subject: "{{title}}" });
    const response = await send({ template: `audit-${label}`, variables: { title } });
    expect(response.status).toBe(422);
    const { error } = await readJson(response);
    expect(error.details[0].path).toEqual(["subject"]);
    expect(JSON.stringify(error)).not.toContain("other@example.com");
  });

  it("accepts a subject of exactly 998 characters", async () => {
    await storeTemplate("audit-limit", { subject: "{{title}}" });
    const response = await send({
      template: "audit-limit",
      variables: { title: "x".repeat(998) },
    });
    expect(response.status).toBe(202);
  });
});
