import { createId } from "../ids";
import { mapTemplateRow } from "../mappers";
import type { Template } from "@andersseen/contracts";
import type { TemplateRow } from "../rows";

export async function listTemplates(db: D1Database, projectId: string): Promise<Template[]> {
  const result = await db
    .prepare("SELECT * FROM templates WHERE project_id = ?1 ORDER BY created_at DESC")
    .bind(projectId)
    .all<TemplateRow>();
  return result.results.map(mapTemplateRow);
}

export async function getTemplateById(
  db: D1Database,
  projectId: string,
  id: string,
): Promise<Template | null> {
  const row = await db
    .prepare("SELECT * FROM templates WHERE project_id = ?1 AND id = ?2")
    .bind(projectId, id)
    .first<TemplateRow>();
  return row ? mapTemplateRow(row) : null;
}

export async function getTemplateBySlug(
  db: D1Database,
  projectId: string,
  slug: string,
): Promise<Template | null> {
  const row = await db
    .prepare("SELECT * FROM templates WHERE project_id = ?1 AND slug = ?2")
    .bind(projectId, slug)
    .first<TemplateRow>();
  return row ? mapTemplateRow(row) : null;
}

/** What is stored: whoever calls has already generated the bodies of a design. */
export type TemplateContent = Pick<
  Template,
  "name" | "subject" | "html" | "text" | "variables" | "design"
>;

/** Returns `null` when the project already has a template with this slug. */
export async function createTemplate(
  db: D1Database,
  projectId: string,
  input: TemplateContent & { slug: string },
): Promise<Template | null> {
  const id = createId("tmpl");
  const now = new Date().toISOString();
  const result = await db
    .prepare(
      `INSERT INTO templates (id, project_id, name, slug, subject, html, text, variables, design, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)
       ON CONFLICT (project_id, slug) DO NOTHING`,
    )
    .bind(
      id,
      projectId,
      input.name,
      input.slug,
      input.subject,
      input.html,
      input.text,
      JSON.stringify(input.variables),
      input.design ? JSON.stringify(input.design) : null,
      now,
    )
    .run();
  if ((result.meta.changes ?? 0) === 0) return null;

  return {
    id,
    projectId,
    name: input.name,
    slug: input.slug,
    subject: input.subject,
    html: input.html,
    text: input.text,
    variables: input.variables,
    design: input.design ?? null,
    createdAt: now,
    updatedAt: now,
  };
}

export async function updateTemplate(
  db: D1Database,
  projectId: string,
  id: string,
  input: Partial<TemplateContent>,
): Promise<Template | null> {
  const existing = await getTemplateById(db, projectId, id);
  if (!existing) return null;

  const next: Template = {
    ...existing,
    ...input,
    variables: input.variables ?? existing.variables,
    updatedAt: new Date().toISOString(),
  };

  await db
    .prepare(
      `UPDATE templates
       SET name = ?1, subject = ?2, html = ?3, text = ?4, variables = ?5, design = ?6, updated_at = ?7
       WHERE project_id = ?8 AND id = ?9`,
    )
    .bind(
      next.name,
      next.subject,
      next.html,
      next.text,
      JSON.stringify(next.variables),
      next.design ? JSON.stringify(next.design) : null,
      next.updatedAt,
      projectId,
      id,
    )
    .run();

  return next;
}

export type DeleteTemplateResult = "deleted" | "in_use" | "not_found";

/** Stored emails reference their template, so one that was used is kept (`in_use`). */
export async function deleteTemplate(
  db: D1Database,
  projectId: string,
  id: string,
): Promise<DeleteTemplateResult> {
  const result = await db
    .prepare(
      `DELETE FROM templates WHERE project_id = ?1 AND id = ?2
         AND NOT EXISTS (SELECT 1 FROM emails WHERE emails.template_id = ?2)`,
    )
    .bind(projectId, id)
    .run();
  if ((result.meta.changes ?? 0) > 0) return "deleted";
  return (await getTemplateById(db, projectId, id)) ? "in_use" : "not_found";
}
