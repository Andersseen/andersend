/**
 * Owner tooling: inspect or change the permissions of an EXISTING API key. This is the explicit
 * upgrade path for keys migrated to least privilege by migration 0008. Never exposed over HTTP.
 *
 *   pnpm api-key:scopes list --project <slug> [--remote]
 *   pnpm api-key:scopes set --project <slug> --name <key name> (--preset <p> | --scopes a,b) [--remote] [--apply]
 *
 * `set` is a DRY RUN unless `--apply` is given. It matches exactly one ACTIVE key by name within
 * the named project (an ambiguous or missing name changes nothing). It prints key names, prefixes
 * and scope names only; hashes and plaintext keys are never read.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { parseArgs } from "node:util";
import { isElevated, scopesSql, selectScopes, sqlString } from "./lib/api-key-scopes";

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
      preset: { type: "string" },
      scopes: { type: "string" },
      remote: { type: "boolean", default: false },
      apply: { type: "boolean", default: false },
    },
  });
  const command = positionals[0];
  const project = values.project ?? "";
  if ((command !== "list" && command !== "set") || !SLUG.test(project)) {
    console.error("Usage: api-key:scopes list|set --project <slug> [options] (see file header)");
    process.exit(1);
  }
  const where = values.remote ? "PRODUCTION" : "local";
  const projectFilter = `project_id = (SELECT id FROM projects WHERE slug = ${sqlString(project)})`;

  if (command === "list") {
    const rows = d1(
      `SELECT name, prefix, scopes, revoked_at AS revokedAt FROM api_keys WHERE ${projectFilter} ORDER BY created_at;`,
      values.remote,
    ).at(-1)?.results;
    console.log(`API keys of project "${project}" (${where} database):`);
    console.log(JSON.stringify(rows ?? [], null, 2));
    console.log('scopes: null = legacy key (treated as the "sender" preset).');
    return;
  }

  const name = values.name?.trim();
  if (!name) {
    console.error("--name <key name> is required.");
    process.exit(1);
  }
  const selection = selectScopes({ preset: values.preset, scopes: values.scopes });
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
  console.log(
    `Set permissions of key "${name}" (project "${project}", ${where} database) to ${selection.label}: ${selection.scopes.join(", ")}`,
  );
  if (isElevated(selection.scopes)) {
    console.log("WARNING: this grants more than submitting mail and reading delivery status.");
  }
  if (!values.apply) {
    console.log("DRY RUN: nothing was changed. Re-run with --apply to execute.");
    return;
  }
  d1(`UPDATE api_keys SET scopes = ${scopesSql(selection.scopes)} WHERE ${match};`, values.remote);
  console.log("Done. The change applies to the next request that uses this key.");
}

main();
