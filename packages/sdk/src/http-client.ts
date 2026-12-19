import type { ZodType } from "zod";
import { AndersendProviderError } from "./errors";
import { performRequest, resourceError, type ResolvedConfig } from "./transport";

export interface HttpClient {
  request<T>(path: string, init: RequestInit, schema: ZodType<T>): Promise<T>;
}

export function createHttpClient(config: ResolvedConfig): HttpClient {
  return {
    async request<T>(path: string, init: RequestInit, schema: ZodType<T>): Promise<T> {
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${config.apiKey}`);
      if (init.body && !headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
      }

      const raw = await performRequest(config, path, { ...init, headers });
      if (!raw.ok) throw resourceError(config, path, raw);

      // Validated, not cast: a 204/empty body must satisfy the schema (e.g. `z.void()`), and a
      // malformed body never surfaces a ZodError that could echo response values.
      const parsed = schema.safeParse(raw.status === 204 ? undefined : raw.body);
      if (!parsed.success) {
        throw new AndersendProviderError(
          raw.status,
          "bad_response",
          "Unexpected response from the Andersend API",
          { retryable: false },
        );
      }
      return parsed.data;
    },
  };
}
