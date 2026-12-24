import { exports } from "cloudflare:workers";
import { emailResponseSchema } from "@andersseen/contracts";
import { describe, expect, it } from "vitest";
import { basicBody, get, post, queuedEmail, readJson, row } from "./helpers";

const emailCount = async () => (await row<{ n: number }>("SELECT COUNT(*) AS n FROM emails"))?.n;
const addresses = (count: number, prefix: string) =>
  Array.from({ length: count }, (_, i) => `${prefix}${i}@example.com`);

const templates = (method: string, path: string, body?: unknown) =>
  exports.default.fetch(`https://example.com/v1/templates${path}`, {
    method,
    headers: { Authorization: "Bearer and_dev_local", "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const template = (slug: string, overrides: Record<string, unknown> = {}) => ({
  name: "T",
  slug,
  subject: "Hi",
  html: "<p>Hi</p>",
  text: "Hi",
  ...overrides,
});

describe("POST /v1/emails rejects before accepting what could only fail later", () => {
  const invalid: [string, Record<string, unknown>][] = [
    ["a comma in an unquoted display name", { to: ["Pérez, Ana <ana@example.com>"] }],
    ["a comma in the mailbox", { to: ["a,b@example.com"] }],
    ["a malformed cc", { cc: ["a;b@example.com"] }],
    ["a malformed bcc", { bcc: ["a(b)@example.com"] }],
    ["a malformed replyTo", { replyTo: 'x"y@example.com' }],
    [
      "more than 50 recipients in total",
      { to: addresses(20, "t"), cc: addresses(20, "c"), bcc: addresses(11, "b") },
    ],
    ["a line break in the subject", { subject: "Hi\r\nBcc: x@example.com" }],
    ["another control character in the subject", { subject: "Hi\u0007there" }],
    ["attachments", { attachments: [{ filename: "a.pdf" }] }],
    ["headers", { headers: { "X-Test": "1" } }],
    [
      "multi-byte bodies above the byte limit",
      { html: "€".repeat(500_000), text: "€".repeat(500_000) },
    ],
  ];

  it.each(invalid)("%s", async (_label, overrides) => {
    const before = await emailCount();
    const response = await post(basicBody(overrides));
    expect(response.status).toBe(422);
    expect((await readJson(response)).error.code).toBe("validation_error");
    expect(await emailCount()).toBe(before);
  });

  it("measures the rendered content and the stored variables, not the request", async () => {
    const created = await templates(
      "POST",
      "",
      template("bytes", { html: "{{a}}{{a}}{{a}}{{a}}", text: "{{a}}{{a}}{{a}}{{a}}" }),
    );
    expect(created.status).toBe(201);
    const expanded = await post({
      to: ["user@example.com"],
      template: "bytes",
      variables: { a: "x".repeat(300_000) },
    });
    expect(expanded.status).toBe(422);
    const variables = await post(basicBody({ variables: { big: "x".repeat(2_100_000) } }));
    expect(variables.status).toBe(422);
  });

  it("still accepts the largest documented ASCII bodies and exactly 50 recipients", async () => {
    const body = basicBody({
      to: addresses(20, "t"),
      cc: addresses(20, "c"),
      bcc: addresses(10, "b"),
      html: "x".repeat(500_000),
      text: "x".repeat(500_000),
    });
    expect((await post(body)).status).toBe(202);
  });
});

describe("stored emails stay readable", () => {
  it("returns an address the current rule would reject", async () => {
    const stored = await queuedEmail({ to: ["Pérez, Ana <ana@example.com>", "a,b@example.com"] });
    const response = await get(`/v1/emails/${stored.id}`);
    expect(response.status).toBe(200);
    const parsed = emailResponseSchema.parse(await readJson(response));
    expect(parsed.to).toEqual(["Pérez, Ana <ana@example.com>", "a,b@example.com"]);
  });
});

describe("template conflicts", () => {
  it("answers 409 for a repeated slug and keeps the original", async () => {
    expect((await templates("POST", "", template("taken"))).status).toBe(201);
    const repeated = await templates("POST", "", template("taken", { name: "Other" }));
    expect(repeated.status).toBe(409);
    expect((await readJson(repeated)).error.code).toBe("conflict");
    expect(
      (await row<{ name: string }>("SELECT name FROM templates WHERE slug='taken'"))?.name,
    ).toBe("T");
  });

  it("answers 409 when deleting a template that was used, and deletes an unused one", async () => {
    const used = await readJson(await templates("POST", "", template("used")));
    expect((await post({ to: ["user@example.com"], template: "used" })).status).toBe(202);
    const refused = await templates("DELETE", `/${used.id}`);
    expect(refused.status).toBe(409);
    expect((await templates("GET", `/${used.id}`)).status).toBe(200);

    const unused = await readJson(await templates("POST", "", template("unused")));
    expect((await templates("DELETE", `/${unused.id}`)).status).toBe(204);
    expect((await templates("DELETE", `/${unused.id}`)).status).toBe(404);
  });

  it("rejects templates above the byte limit on create and on update", async () => {
    const big = "€".repeat(500_000);
    expect((await templates("POST", "", template("big", { html: big, text: big }))).status).toBe(
      422,
    );
    const half = await templates("POST", "", template("half", { html: "€".repeat(400_000) }));
    expect(half.status).toBe(201);
    const { id } = await readJson(half);
    expect((await templates("PUT", `/${id}`, { text: big })).status).toBe(422);
  });
});
