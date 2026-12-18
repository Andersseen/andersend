/**
 * Operator tooling for stuck or uncertain emails. Repository-owned, explicit, project-scoped.
 *
 *   pnpm queue:recovery inspect --project <slug> [--remote] [--limit 50]
 *   pnpm queue:recovery retention --project <slug> [--remote] [--content-days 30] [--recipient-days 90]
 *   pnpm queue:recovery resolve --project <slug> --email <email_id> --outcome sent|failed|resend
 *       [--provider-message-id <id>] [--apply] [--accept-duplicate-risk] [--remote]
 *
 * `retention` is a read-only dry run: counts of what the retention policy would erase right now.
 * Erasure itself only ever happens in the scheduled Worker (`RETENTION_MODE=enforce`), never here.
 * `inspect` is read-only and prints identifiers, statuses, counters and sanitised codes only (never
 * recipients, subjects, bodies or keys). `resolve` is a DRY RUN unless `--apply` is given, touches
 * exactly one `delivery_unknown` email of the named project, and records an operator event. Without
 * `--remote` it targets the local D1; `--remote` targets production (`--env production`) and
 * wrangler asks for confirmation. Authorization = your Cloudflare credentials for that database.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  inspectStatements,
  resendPreflightSql,
  resendRefusal,
  resolveStatements,
  retentionStatements,
  validateRecoveryArgs,
  type RecoveryArgs,
} from "./lib/recovery";

const apiDir = path.resolve(import.meta.dirname, "..");

function d1(sql: string, remote: boolean): unknown[] {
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
  const start = result.stdout.indexOf("[");
  return JSON.parse(result.stdout.slice(start)) as unknown[];
}

function rowsOf(output: unknown[]): Record<string, unknown>[] {
  const last = output[output.length - 1] as { results?: Record<string, unknown>[] } | undefined;
  return last?.results ?? [];
}

function main() {
  const argv = process.argv.slice(2).filter((arg) => arg !== "--");
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      project: { type: "string" },
      email: { type: "string" },
      outcome: { type: "string" },
      "provider-message-id": { type: "string" },
      limit: { type: "string", default: "50" },
      "content-days": { type: "string", default: "30" },
      "recipient-days": { type: "string", default: "90" },
      remote: { type: "boolean", default: false },
      apply: { type: "boolean", default: false },
      "accept-duplicate-risk": { type: "boolean", default: false },
    },
  });
  const command = positionals[0];
  if (command !== "inspect" && command !== "resolve" && command !== "retention") {
    console.error(
      "Usage: queue:recovery inspect|resolve|retention --project <slug> [options] (see file header)",
    );
    process.exit(1);
  }
  const args: RecoveryArgs = {
    command,
    project: values.project ?? "",
    remote: values.remote,
    limit: Number(values.limit),
    email: values.email,
    outcome: values.outcome as RecoveryArgs["outcome"],
    providerMessageId: values["provider-message-id"],
    apply: values.apply,
    acceptDuplicateRisk: values["accept-duplicate-risk"],
  };
  const problem = validateRecoveryArgs(args);
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
  const where = args.remote ? "PRODUCTION" : "local";

  if (command === "retention") {
    const policy = {
      contentDays: Number(values["content-days"]),
      recipientDays: Number(values["recipient-days"]),
    };
    if (
      !Number.isInteger(policy.contentDays) ||
      policy.contentDays < 1 ||
      !Number.isInteger(policy.recipientDays) ||
      policy.recipientDays < 0
    ) {
      console.error("--content-days must be >= 1 and --recipient-days >= 0 (integers).");
      process.exit(1);
    }
    console.log(
      `Retention dry run for project "${args.project}" (${where} database). Nothing is changed.\n`,
    );
    for (const [name, sql] of Object.entries(retentionStatements(args.project, policy))) {
      const n = rowsOf(d1(sql, args.remote))[0]?.n;
      console.log(`${name}: ${String(n ?? 0)}`);
    }
    return;
  }

  if (command === "inspect") {
    console.log(`Recovery report for project "${args.project}" (${where} database)\n`);
    for (const [name, sql] of Object.entries(inspectStatements(args.project, args.limit))) {
      const rows = rowsOf(d1(sql, args.remote));
      console.log(`## ${name} (${rows.length})`);
      console.log(rows.length ? JSON.stringify(rows, null, 2) : "  none");
    }
    return;
  }

  const statements = resolveStatements(args);
  console.log(
    `Resolve email ${args.email} as "${args.outcome}" in project "${args.project}" (${where} database).`,
  );
  if (!args.apply) {
    console.log("DRY RUN: nothing was changed. Re-run with --apply to execute. Statements:\n");
    console.log(statements.join("\n"));
    return;
  }
  if (args.outcome === "resend") {
    const refusal = resendRefusal(rowsOf(d1(resendPreflightSql(args), args.remote))[0], new Date());
    if (refusal) {
      console.error(`Refused: ${refusal} Nothing was changed.`);
      process.exit(1);
    }
  }
  d1(statements.join("\n"), args.remote);
  const after = rowsOf(
    d1(
      `SELECT status FROM emails WHERE id = '${args.email}' AND project_id = (SELECT id FROM projects WHERE slug = '${args.project}');`,
      args.remote,
    ),
  );
  console.log(`Email is now: ${String(after[0]?.status ?? "not found in this project")}`);
}

main();
