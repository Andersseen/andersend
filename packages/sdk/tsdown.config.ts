import { readFileSync, writeFileSync } from "node:fs";
import { defineConfig } from "tsdown";

// ESM-only, runtime-neutral output (Node >= 22, Workers, bundlers). `@andersseen/contracts` is a
// private workspace package, so it is INLINED into both the JS and the .d.ts; `zod` stays a real
// runtime dependency of the published package.
export default defineConfig({
  entry: ["src/index.ts"],
  format: "esm",
  platform: "neutral",
  target: "es2022",
  dts: { tsc: { eager: true }, sourcemap: false },
  clean: true,
  sourcemap: false,
  minify: false,
  treeshake: true,
  // The bundler marks each inlined module with a `// ../contracts/src/x.ts` line; drop them so the
  // artifact does not leak monorepo-relative paths.
  onSuccess: () => {
    const file = "dist/index.js";
    const cleaned = readFileSync(file, "utf8").replace(/^\/\/ (?:\.\.\/|src\/)\S+\.ts\n/gm, "");
    writeFileSync(file, cleaned);
  },
  outExtensions: () => ({ js: ".js", dts: ".d.ts" }),
  deps: { alwaysBundle: ["@andersseen/contracts"], neverBundle: ["zod"] },
});
