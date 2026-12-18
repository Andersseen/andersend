import { isProductionEnvironment } from "./config";

/** Unknown `ENVIRONMENT` values count as production (fail closed); see `lib/config.ts`. */
export function isProduction(env: Env): boolean {
  return isProductionEnvironment(env);
}
