/**
 * Owner tooling: revoke ONE API key. Never exposed over HTTP. Revoking cannot be undone: mint a new
 * key with `api-key:create`.
 *
 *   pnpm api-key:revoke --project <slug> --name <key name> [--remote] [--apply]
 *   pnpm api-key:revoke --project <slug> --prefix <key prefix> [--remote] [--apply]
 *
 * It is a DRY RUN unless `--apply` is given and matches exactly one ACTIVE key. Only key names,
 * prefixes and dates are printed; hashes and plaintext keys are never read.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { parseArgs } from "node:util";
import { findKeysSql, revokeKeySql, validateRevokeTarget } from "./lib/api-key-revoke";

const apiDir = path.resolve(import.meta.dirname, "..");

function d1(sql: string, remote: boolean): Record<string, unknown>[] {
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
  const output = JSON.parse(result.stdout.slice(result.stdout.indexOf("["))) as {
    results?: Record<string, unknown>[];
  }[];
  return output.at(-1)?.results ?? [];
}

function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((arg) => arg !== "--"),
    options: {
      project: { type: "string", default: "" },
      name: { type: "string" },
      prefix: { type: "string" },
      remote: { type: "boolean", default: false },
      apply: { type: "boolean", default: false },
    },
  });
  const target = {
    project: values.project,
    name: values.name?.trim(),
    prefix: values.prefix?.trim(),
  };
  const problem = validateRevokeTarget(target);
  if (problem) {
    console.error(problem);
    process.exit(1);
  }

  const where = values.remote ? "PRODUCTION" : "local";
  const found = d1(findKeysSql(target), values.remote);
  if (found.length !== 1) {
    console.error(
      `Expected exactly one matching active key in "${target.project}" (${where}), found ${found.length}. Nothing changed.`,
    );
    if (found.length > 1) {
      console.error(JSON.stringify(found, null, 2));
      console.error("Choose one with --prefix.");
    }
    process.exit(1);
  }

  console.log(`Revoke this key of project "${target.project}" (${where} database):`);
  console.log(JSON.stringify(found[0], null, 2));
  if (!values.apply) {
    console.log("DRY RUN: nothing was changed. Re-run with --apply to execute.");
    return;
  }
  d1(revokeKeySql(target, new Date()), values.remote);
  if (d1(findKeysSql(target), values.remote).length > 0) {
    console.error("The key is still active. Nothing was revoked; run the command again.");
    process.exit(1);
  }
  console.log("Done. The next request that uses this key gets 401. This cannot be undone.");
}

main();
