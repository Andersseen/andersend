#!/usr/bin/env node
// Inspects a packed tarball and fails on anything that must never ship. Usage:
//   node scripts/verify-package.mjs [tarball] [--release]
// `--release` additionally requires a real license (owner decision before first publication).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { resolveTarball } from "./lib.mjs";

const tarball = resolveTarball(process.argv.slice(2));
const release = process.argv.includes("--release");

const dir = mkdtempSync(join(tmpdir(), "andersend-verify-"));
const problems = [];
const fail = (m) => problems.push(m);

try {
  execFileSync("tar", ["-xzf", tarball, "-C", dir]);
  const pkgDir = join(dir, "package");
  const files = walk(pkgDir).map((f) => relative(pkgDir, f).split("\\").join("/"));
  const manifest = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));

  const allowed = new Set([
    "package.json",
    "README.md",
    "CHANGELOG.md",
    "LICENSE",
    "dist/index.js",
    "dist/index.d.ts",
  ]);
  for (const f of files) if (!allowed.has(f)) fail(`unexpected file in tarball: ${f}`);
  for (const f of ["package.json", "README.md", "dist/index.js", "dist/index.d.ts"]) {
    if (!files.includes(f)) fail(`missing required file: ${f}`);
  }

  if (manifest.name !== "@andersseen/andersend") fail(`unexpected name ${manifest.name}`);
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(manifest.version)) fail("version is not SemVer");
  if (manifest.private) fail("published manifest is private");
  for (const field of ["scripts", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    if (manifest[field] !== undefined) fail(`manifest must not contain ${field}`);
  }
  if (JSON.stringify(Object.keys(manifest.dependencies ?? {})) !== '["zod"]') {
    fail(`dependencies must be exactly zod, got ${Object.keys(manifest.dependencies ?? {})}`);
  }
  if (/workspace:|file:|link:|\.\.\//.test(JSON.stringify(manifest))) {
    fail("manifest contains a workspace/file/link/relative specifier");
  }
  if (manifest.type !== "module") fail("type must be module");
  if (!manifest.engines?.node) fail("engines.node missing");
  for (const field of ["description", "license", "repository", "homepage", "bugs"]) {
    if (!manifest[field]) fail(`manifest.${field} missing`);
  }
  if (
    release &&
    (!manifest.license || manifest.license === "UNLICENSED" || !files.includes("LICENSE"))
  ) {
    fail("release requires a real SPDX license and a LICENSE file (owner decision)");
  }
  const targets = [
    manifest.main,
    manifest.types,
    manifest.exports?.["."]?.types,
    manifest.exports?.["."]?.default,
  ];
  for (const t of targets) {
    if (!t || !files.includes(t.replace(/^\.\//, "")))
      fail(`export target missing from tarball: ${t}`);
  }

  // No monorepo leakage in the shipped code or declarations.
  const leak =
    /@andersseen\/(contracts|typescript-config|eslint-config)|workspace:|\.\.\/contracts|packages\/|\/home\/|\/Users\/|node_modules/;
  for (const f of ["dist/index.js", "dist/index.d.ts"]) {
    const text = readFileSync(join(pkgDir, f), "utf8");
    const hit = text.match(leak);
    if (hit) fail(`${f} references a monorepo-only path or package: ${hit[0]}`);
    const imports = [
      ...text.matchAll(/^(?:import|export)\b[^;"'\n]*?(?:\bfrom\s*)?["']([^"'\n]+)["']\s*;?$/gm),
      ...text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g),
    ].map((m) => m[1]);
    for (const spec of imports)
      if (spec !== "zod") fail(`${f} imports unexpected module "${spec}"`);
    if (f.endsWith(".js") && /from\s*["']node:|require\(/.test(text))
      fail(`${f} uses a Node-only module`);
    if (/(and_(live|test|dev)_[A-Za-z0-9]{8,}|Bearer [A-Za-z0-9._-]{16,})/.test(text))
      fail(`${f} contains a credential-like string`);
  }

  const size = statSync(tarball).size;
  if (size > 150_000) fail(`tarball unexpectedly large: ${size} bytes`);
  console.log(
    JSON.stringify(
      { tarball, name: manifest.name, version: manifest.version, bytes: size, files },
      null,
      2,
    ),
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}

if (problems.length > 0) {
  console.error(`\nPackage verification FAILED:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log("\nPackage verification passed.");

function walk(d) {
  return readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)],
  );
}
