#!/usr/bin/env node
// Builds the publishable npm tarball from `packages/sdk`.
//
// The source manifest is deliberately `private` and points `exports` at `src/` so monorepo
// consumers (dashboard) always see current source, never a stale build. The PUBLISHED manifest is
// generated here from an allow-list: no workspace:* specifiers, no devDependencies, no scripts,
// exports pointing at compiled `dist/`. Publish the tarball this script prints, never the source
// directory.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const stage = join(root, ".package");
const out = resolve(process.argv[2] ?? join(root, "artifacts"));

const source = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

if (!existsSync(join(root, "dist/index.js")) || !existsSync(join(root, "dist/index.d.ts"))) {
  throw new Error("dist/ is missing: run `pnpm --filter @andersseen/andersend build` first");
}

const manifest = {
  name: source.name,
  version: source.version,
  description: source.description,
  keywords: source.keywords,
  license: source.license,
  author: source.author,
  homepage: source.homepage,
  repository: source.repository,
  bugs: source.bugs,
  type: "module",
  sideEffects: false,
  main: "./dist/index.js",
  types: "./dist/index.d.ts",
  exports: {
    ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
    "./package.json": "./package.json",
  },
  files: ["dist/index.js", "dist/index.d.ts", "README.md", "CHANGELOG.md", "LICENSE"],
  engines: source.engines,
  dependencies: source.dependencies,
  publishConfig: { access: "public", provenance: true },
};

rmSync(stage, { recursive: true, force: true });
mkdirSync(join(stage, "dist"), { recursive: true });
cpSync(join(root, "dist/index.js"), join(stage, "dist/index.js"));
cpSync(join(root, "dist/index.d.ts"), join(stage, "dist/index.d.ts"));
for (const file of ["README.md", "CHANGELOG.md", "LICENSE"]) {
  if (existsSync(join(root, file))) cpSync(join(root, file), join(stage, file));
}
manifest.files = manifest.files.filter((f) => existsSync(join(stage, f)));
writeFileSync(join(stage, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
// `npm pack` (not pnpm): the tarball is exactly what `npm publish <tarball>` uploads. Run in the
// staging directory so no project .npmrc or lifecycle scripts can influence it.
const result = execFileSync(
  "npm",
  ["pack", "--ignore-scripts", "--json", "--pack-destination", out],
  {
    cwd: stage,
    encoding: "utf8",
  },
);
const [info] = JSON.parse(result);
console.log(join(out, info.filename));
