/**
 * Owner tooling: show or change the per-key sending-limit overrides of an EXISTING API key
 * (migration 0009). Never exposed over HTTP. Unset values use the deployment's SEND_LIMIT_*.
 *
 *   pnpm api-key:limits list --project <slug> [--remote]
 *   pnpm api-key:limits set --project <slug> --name <key name>
 *       [--requests-per-minute N|default] [--emails-per-hour N|default] [--emails-per-day N|default]
 *       [--remote] [--apply]
 *
 * `set` is a DRY RUN unless `--apply` is given and matches exactly one ACTIVE key by name. Only key
 * names, prefixes and numbers are printed; hashes and plaintext keys are never read.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { parseArgs } from "node:util";
import { limitsSetClause, selectLimits } from "./lib/api-key-limits";
import { sqlString } from "./lib/api-key-scopes";

const apiDir = path.resolve(import.meta.dirname, "..");
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function d1(sql: string, remote: boolean): { results?: Record<string, unknown>[] }[] {
  const target = remote ? ["--env", "production", "--remote"] : ["--local"];
  const result = spawnSync(
    "wrangler",
    ["d1", "execute", "andersend-db", ...target, "--json", "--command", sql],
    { cwd: apiDir, encoding: "utf8", stdio: ["inherit", "pipe", "inherit"] },
  );
  if (result.status !== 0) {
    console.error("wrangler d1 execute failed; nothing further was run.");
    process.exit(result.status ?? 1);
  }
  return JSON.parse(result.stdout.slice(result.stdout.indexOf("["))) as {
    results?: Record<string, unknown>[];
  }[];
}

function main() {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2).filter((arg) => arg !== "--"),
    allowPositionals: true,
    options: {
      project: { type: "string" },
      name: { type: "string" },
      "requests-per-minute": { type: "string" },
      "emails-per-hour": { type: "string" },
      "emails-per-day": { type: "string" },
      remote: { type: "boolean", default: false },
      apply: { type: "boolean", default: false },
    },
  });
  const command = positionals[0];
  const project = values.project ?? "";
  if ((command !== "list" && command !== "set") || !SLUG.test(project)) {
    console.error("Usage: api-key:limits list|set --project <slug> [options] (see file header)");
    process.exit(1);
  }
  const where = values.remote ? "PRODUCTION" : "local";
  const projectFilter = `project_id = (SELECT id FROM projects WHERE slug = ${sqlString(project)})`;

  if (command === "list") {
    const rows = d1(
      `SELECT name, prefix, limit_requests_per_minute AS requestsPerMinute, limit_emails_per_hour AS emailsPerHour, limit_emails_per_day AS emailsPerDay, revoked_at AS revokedAt FROM api_keys WHERE ${projectFilter} ORDER BY created_at;`,
      values.remote,
    ).at(-1)?.results;
    console.log(`Sending-limit overrides of project "${project}" (${where} database):`);
    console.log(JSON.stringify(rows ?? [], null, 2));
    console.log("null = no override (the deployment's SEND_LIMIT_* values apply).");
    return;
  }

  const name = values.name?.trim();
  if (!name) {
    console.error("--name <key name> is required.");
    process.exit(1);
  }
  const selection = selectLimits({
    requestsPerMinute: values["requests-per-minute"],
    emailsPerHour: values["emails-per-hour"],
    emailsPerDay: values["emails-per-day"],
  });
  if ("error" in selection) {
    console.error(selection.error);
    process.exit(1);
  }
  const match = `${projectFilter} AND name = ${sqlString(name)} AND revoked_at IS NULL`;
  const found = d1(`SELECT COUNT(*) AS n FROM api_keys WHERE ${match};`, values.remote).at(-1)
    ?.results?.[0]?.n;
  if (found !== 1) {
    console.error(
      `Expected exactly one active key named "${name}" in "${project}", found ${String(found)}. Nothing changed.`,
    );
    process.exit(1);
  }
  const clause = limitsSetClause(selection);
  console.log(`Set sending limits of key "${name}" (project "${project}", ${where}): ${clause}`);
  if (!values.apply) {
    console.log("DRY RUN: nothing was changed. Re-run with --apply to execute.");
    return;
  }
  d1(`UPDATE api_keys SET ${clause} WHERE ${match};`, values.remote);
  console.log("Done. The change applies to the next request that uses this key.");
}

main();
