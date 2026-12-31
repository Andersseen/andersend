import { DEV_API_KEY_PLAINTEXT } from "@andersseen/database";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { readJson } from "./helpers";

const authHeaders = { Authorization: `Bearer ${DEV_API_KEY_PLAINTEXT}` };

function request(path: string, init?: RequestInit) {
  return exports.default.fetch(`https://example.com${path}`, {
    ...init,
    headers: { ...authHeaders, ...init?.headers },
  });
}

async function findTemplateBySlug(slug: string) {
  const response = await request("/v1/templates");
  const body = await readJson(response);
  return body.data.find((template: { slug: string }) => template.slug === slug);
}

describe("GET /v1/templates", () => {
  it("lists the three seeded built-in templates", async () => {
    const response = await request("/v1/templates");
    expect(response.status).toBe(200);

    const body = await readJson(response);
    expect(body.data.map((t: { slug: string }) => t.slug).sort()).toEqual([
      "email-verification",
      "project-notification",
      "welcome",
    ]);
  });
});

describe("GET /v1/templates/:id", () => {
  it("returns 404 for an unknown id", async () => {
    const response = await request("/v1/templates/does-not-exist");
    expect(response.status).toBe(404);
  });
});

describe("POST /v1/templates/:id/preview", () => {
  it("renders the template with supplied variables", async () => {
    const welcome = await findTemplateBySlug("welcome");

    const response = await request(`/v1/templates/${welcome.id}/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ variables: { name: "Ada" } }),
    });

    expect(response.status).toBe(200);
    const body = await readJson(response);
    expect(body.subject).toContain("Ada");
    expect(body.html).toContain("Ada");
  });

  it("falls back to the template's example variables when none are supplied", async () => {
    const welcome = await findTemplateBySlug("welcome");

    const response = await request(`/v1/templates/${welcome.id}/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    expect(response.status).toBe(200);
    const body = await readJson(response);
    expect(body.missingVariables).toEqual([]);
  });
});

describe("POST /v1/templates", () => {
  it("creates a new template", async () => {
    const response = await request("/v1/templates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Test template",
        slug: "test-template",
        subject: "Hi {{name}}",
        html: "<p>Hi {{name}}</p>",
        text: "Hi {{name}}",
      }),
    });

    expect(response.status).toBe(201);
    const body = await readJson(response);
    expect(body.slug).toBe("test-template");
  });

  it("rejects an invalid slug", async () => {
    const response = await request("/v1/templates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Bad slug",
        slug: "Not A Valid Slug!",
        subject: "Hi",
        html: "<p>Hi</p>",
        text: "Hi",
      }),
    });

    expect(response.status).toBe(422);
    const body = await readJson(response);
    expect(body.error.code).toBe("validation_error");
  });
});

describe("placeholders a template cannot fill", () => {
  const body = (overrides: Record<string, unknown> = {}) =>
    JSON.stringify({
      name: "Placeholders",
      slug: `placeholders-${crypto.randomUUID().slice(0, 8)}`,
      subject: "Hi {{name}}",
      html: "<p>Hi {{ name }}</p>",
      text: "Hi {{name}}",
      ...overrides,
    });
  const save = (path: string, method: string, payload: string) =>
    request(path, { method, headers: { "Content-Type": "application/json" }, body: payload });

  it.each(["subject", "html", "text"])("rejects them on create, naming the %s", async (field) => {
    const response = await save("/v1/templates", "POST", body({ [field]: "Hi {{first-name}}" }));
    expect(response.status).toBe(422);
    const { error } = await readJson(response);
    expect(error.details).toEqual([
      expect.objectContaining({
        path: [field],
        message: expect.stringContaining("{{first-name}}"),
      }),
    ]);
  });

  it("rejects them on update and keeps the stored template", async () => {
    const created = await readJson(await save("/v1/templates", "POST", body()));
    const path = `/v1/templates/${created.id}`;
    const response = await save(path, "PUT", JSON.stringify({ html: "{{user.name}} {{#if a}}" }));
    expect(response.status).toBe(422);
    const { error } = await readJson(response);
    expect(error.details[0].message).toContain("{{user.name}}");
    expect(error.details[0].message).toContain("{{#if a}}");
    expect((await readJson(await request(path))).html).toBe("<p>Hi {{ name }}</p>");
  });

  it("accepts braces that are not placeholders, such as CSS", async () => {
    const html =
      "<style>@media (max-width:600px){.a{color:red}} .b{color:{{color}}}</style><p>{x}</p>";
    expect((await save("/v1/templates", "POST", body({ html }))).status).toBe(201);
  });
});

describe("DELETE /v1/templates/:id", () => {
  it("deletes an existing template", async () => {
    const created = await request("/v1/templates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Disposable",
        slug: "disposable",
        subject: "Hi",
        html: "<p>Hi</p>",
        text: "Hi",
      }),
    });
    const template = await readJson(created);

    const deleteResponse = await request(`/v1/templates/${template.id}`, { method: "DELETE" });
    expect(deleteResponse.status).toBe(204);

    const getResponse = await request(`/v1/templates/${template.id}`);
    expect(getResponse.status).toBe(404);
  });
});

describe("templates made of blocks", () => {
  const send = (path: string, method: string, body: unknown) =>
    request(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const design = (text: string) => ({ version: 1, theme: {}, blocks: [{ type: "text", text }] });
  const create = async () => {
    const response = await send("/v1/templates", "POST", {
      name: "Blocks",
      slug: `blocks-${crypto.randomUUID().slice(0, 8)}`,
      subject: "Hi {{name}}",
      variables: { name: "Ana" },
      design: design("Hello **{{name}}**"),
    });
    expect(response.status).toBe(201);
    return readJson(response);
  };

  it("generates both bodies and keeps the blocks", async () => {
    const created = await create();
    expect(created.html).toContain("Hello <strong>{{name}}</strong>");
    expect(created.text).toBe("Hello {{name}}");
    const stored = await readJson(await request(`/v1/templates/${created.id}`));
    expect(stored).toEqual(created);
    expect(stored.design.blocks).toEqual([
      { type: "text", text: "Hello **{{name}}**", align: "left" },
    ]);

    const preview = await send(`/v1/templates/${created.id}/preview`, "POST", {});
    expect((await readJson(preview)).text).toBe("Hello Ana");
  });

  it("generates them again when the blocks change, and only then", async () => {
    const { id, html, variables } = await create();
    const renamed = await readJson(await send(`/v1/templates/${id}`, "PUT", { name: "New name" }));
    expect(renamed).toMatchObject({ name: "New name", html, variables });
    expect(renamed.design).not.toBeNull();

    const edited = await send(`/v1/templates/${id}`, "PUT", { design: design("Bye {{name}}") });
    expect(await readJson(edited)).toMatchObject({ text: "Bye {{name}}", variables });
  });

  it("does not let its HTML drift from its blocks", async () => {
    const { id, html } = await create();
    const mixed = await send(`/v1/templates/${id}`, "PUT", { design: design("x"), html: "<p>" });
    expect(mixed.status).toBe(422);
    const lost = await send(`/v1/templates/${id}`, "PUT", { html: "<p>Mine</p>" });
    expect(lost.status).toBe(409);
    expect((await readJson(await request(`/v1/templates/${id}`))).html).toBe(html);
  });

  it("turns into HTML for good, keeping what it had", async () => {
    const { id, html, text } = await create();
    const detached = await send(`/v1/templates/${id}`, "PUT", { design: null });
    expect(await readJson(detached)).toMatchObject({ design: null, html, text });
    const edited = await send(`/v1/templates/${id}`, "PUT", { html: "<p>Mine</p>" });
    expect(await readJson(edited)).toMatchObject({ design: null, html: "<p>Mine</p>", text });
  });

  it("answers design: null for a template written by hand", async () => {
    expect((await findTemplateBySlug("welcome")).design).toBeNull();
  });
});
