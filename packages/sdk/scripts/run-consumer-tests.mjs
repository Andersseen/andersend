#!/usr/bin/env node
// Installs the PACKED tarball into isolated temp projects (outside the pnpm workspace, no
// symlinks, no path aliases, no src/ imports) and exercises it. Usage:
//   node scripts/run-consumer-tests.mjs <tarball> [fixture ...]
// Runs fixtures with the current Node.js; CI repeats it on Node 22 and 24.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveTarball } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const suite = resolve(here, "../consumer-tests");
const tarball = resolveTarball(process.argv.slice(2));
const wanted = process.argv.slice(2).filter((a) => !a.endsWith(".tgz") && !a.startsWith("--"));
const fixtures = readdirSync(join(suite, "fixtures")).filter(
  (f) => wanted.length === 0 || wanted.includes(f),
);

const root = mkdtempSync(join(tmpdir(), "andersend-consumers-"));
// Fixtures import ../../lib/mock-api.mjs; keep that relative layout inside the temp root.
cpSync(join(suite, "lib"), join(root, "lib"), { recursive: true });
const sh = (cmd, args, cwd, extra = {}) =>
  execFileSync(cmd, args, {
    cwd,
    stdio: "pipe",
    encoding: "utf8",
    env: { ...process.env, ...extra },
  });
const npm = (args, cwd) =>
  sh("npm", [...args, "--no-audit", "--no-fund", "--loglevel=error"], cwd, {
    npm_config_update_notifier: "false",
  });

const results = [];
let failed = false;
try {
  for (const name of fixtures) {
    const dir = join(root, "fixtures", name);
    cpSync(join(suite, "fixtures", name), dir, { recursive: true });
    const started = Date.now();
    try {
      npm(["install", tarball], dir); // clean install of the tarball + the fixture's own deps
      const pkgDir = join(dir, "node_modules/@andersseen/andersend");
      if (lstatSync(pkgDir).isSymbolicLink()) throw new Error("installed package is a symlink");
      if (existsSync(join(pkgDir, "src"))) throw new Error("installed package contains src/");
      if (existsSync(join(dir, "node_modules/@andersseen/contracts")))
        throw new Error("contracts leaked");
      const dependencies = npm(["ls", "--all", "--parseable", "--omit=dev", "--depth=1"], dir);
      if (/@andersseen\/(contracts|typescript-config)/.test(dependencies))
        throw new Error("private dep installed");

      let output;
      if (name === "node-esm") output = sh(process.execPath, ["index.mjs"], dir);
      else if (name === "worker") output = sh(process.execPath, ["test.mjs"], dir);
      else if (name === "ts-bundler") {
        sh(join(dir, "node_modules/.bin/tsc"), ["-p", "tsconfig.json"], dir);
        output = "types ok (Bundler)";
      } else {
        sh(join(dir, "node_modules/.bin/tsc"), ["-p", "tsconfig.json"], dir);
        output = sh(process.execPath, ["out/index.js"], dir);
      }
      results.push({
        name,
        ok: true,
        ms: Date.now() - started,
        output: output.trim().split("\n").pop(),
      });
    } catch (error) {
      failed = true;
      const detail = `${error.stdout ?? ""}${error.stderr ?? ""}${error.message}`.trim();
      results.push({ name, ok: false, ms: Date.now() - started, output: detail.slice(-3000) });
    }
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}

console.log(`Consumer tests on Node ${process.version}`);
for (const r of results)
  console.log(`${r.ok ? "PASS" : "FAIL"} ${r.name} (${r.ms} ms) ${r.output}`);
if (failed) process.exit(1);
