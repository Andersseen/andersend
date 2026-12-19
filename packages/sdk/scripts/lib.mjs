import { existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** First positional argument, or the single tarball in `artifacts/` (what `pack.mjs` produced). */
export function resolveTarball(args) {
  const explicit = args.find((a) => !a.startsWith("--") && a.endsWith(".tgz"));
  if (explicit) return resolve(explicit);
  const dir = join(packageRoot, "artifacts");
  const found = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".tgz")) : [];
  if (found.length !== 1) {
    throw new Error(
      "pass a tarball path, or run `pnpm pack:artifact` first (expected one .tgz in artifacts/)",
    );
  }
  return join(dir, found[0]);
}
