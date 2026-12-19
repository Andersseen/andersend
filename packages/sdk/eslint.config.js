import { config } from "@andersseen/eslint-config/base";
import globals from "globals";

export default [
  ...config,
  // Build artifacts and the isolated consumer fixtures (which install the packed tarball into
  // temp projects and have their own deps/tsconfig) are not part of the library source.
  { ignores: [".package/**", "artifacts/**", "consumer-tests/fixtures/**"] },
  {
    files: ["scripts/**", "consumer-tests/lib/**", "tsdown.config.ts"],
    languageOptions: { globals: globals.node },
  },
];
