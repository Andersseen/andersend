import { sqlString } from "./api-key-scopes";

export interface RevokeTarget {
  project: string;
  name?: string;
  prefix?: string;
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A key is chosen by name, or by prefix when two active keys share a name. */
export function validateRevokeTarget(target: RevokeTarget): string | null {
  if (!SLUG.test(target.project)) return "--project <slug> is required.";
  if (Boolean(target.name) === Boolean(target.prefix)) {
    return "Give either --name <key name> or --prefix <key prefix>.";
  }
  return null;
}

/** Matches only ACTIVE keys of one project, so a revoked key keeps its original date. */
function activeKey(target: RevokeTarget): string {
  const by = target.name
    ? `name = ${sqlString(target.name)}`
    : `prefix = ${sqlString(target.prefix ?? "")}`;
  return `project_id = (SELECT id FROM projects WHERE slug = ${sqlString(target.project)}) AND ${by} AND revoked_at IS NULL`;
}

export const findKeysSql = (target: RevokeTarget) =>
  `SELECT name, prefix, created_at AS createdAt, last_used_at AS lastUsedAt FROM api_keys WHERE ${activeKey(target)};`;

export const revokeKeySql = (target: RevokeTarget, now: Date) =>
  `UPDATE api_keys SET revoked_at = ${sqlString(now.toISOString())} WHERE ${activeKey(target)};`;
