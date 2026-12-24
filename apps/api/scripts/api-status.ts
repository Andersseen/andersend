/**
 * Owner tooling: which commit of the API is live, and which migrations its database has. READ ONLY.
 *
 *   pnpm api:status            # production; needs Cloudflare credentials
 *   pnpm api:status --local    # migrations of the local database only
 *
 * It is a command and not part of `/health` on purpose: this repository is public, so publishing the
 * live commit would tell anyone which known defects are still unfixed in production.
 */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { deployedCommit, migrationStatus, type DeployedVersion } from "./lib/api-status";

const apiDir = path.resolve(import.meta.dirname, "..");
const migrationsDir = path.resolve(apiDir, "../../packages/database/migrations");

function wrangler<T>(args: string[]): T {
  const result = spawnSync("wrangler", [...args, "--json"], {
    cwd: apiDir,
    encoding: "utf8",
    stdio: ["inherit", "pipe", "inherit"],
  });
  if (result.status !== 0) {
    console.error(`wrangler ${args.slice(0, 2).join(" ")} failed.`);
    process.exit(result.status ?? 1);
  }
  return JSON.parse(result.stdout.slice(result.stdout.search(/[[{]/))) as T;
}

/** Commits on this checkout's HEAD that are not live, or null when git does not know the commit. */
function commitsBehind(commit: string): number | null {
  const result = spawnSync("git", ["rev-list", "--count", `${commit}..HEAD`], {
    cwd: apiDir,
    encoding: "utf8",
  });
  return result.status === 0 ? Number(result.stdout.trim()) : null;
}

function printDeployment(): void {
  const { versions, created_on } = wrangler<{
    versions: { version_id: string; percentage: number }[];
    created_on: string;
  }>(["deployments", "status", "--env", "production"]);
  console.log(`Deployed: ${created_on}`);
  for (const { version_id, percentage } of versions) {
    const version = wrangler<DeployedVersion>([
      "versions",
      "view",
      version_id,
      "--env",
      "production",
    ]);
    const commit = deployedCommit(version);
    const behind = commit === null ? null : commitsBehind(commit.replace("-dirty", ""));
    console.log(
      `Commit:   ${commit ?? "unknown (not deployed with `pnpm deploy:api`)"} (${percentage}% of traffic)` +
        (behind === null ? "" : `, ${behind} commits behind this checkout`),
    );
  }
}

function printMigrations(target: string[]): void {
  const [result] = wrangler<{ results: { name: string }[] }[]>([
    "d1",
    "execute",
    "andersend-db",
    ...target,
    "--command",
    "SELECT name FROM d1_migrations ORDER BY id",
  ]);
  const files = readdirSync(migrationsDir).filter((file) => file.endsWith(".sql"));
  const status = migrationStatus(files, result?.results.map((row) => row.name) ?? []);
  console.log(`Last migration: ${status.last ?? "none"}`);
  console.log(`Pending:        ${status.pending.join(", ") || "none"}`);
  if (status.unknown.length > 0) {
    console.log(`Not in this checkout (is it out of date?): ${status.unknown.join(", ")}`);
  }
}

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: { local: { type: "boolean", default: false } },
});
if (!values.local) printDeployment();
printMigrations(values.local ? ["--local"] : ["--env", "production", "--remote"]);
