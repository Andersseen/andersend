import { Injectable, isDevMode } from "@angular/core";
import { createAndersendClient, type AndersendClient } from "@andersseen/andersend";

const DEFAULT_BASE_URL = "http://localhost:8787";
const DEFAULT_API_KEY = "and_dev_local";

/**
 * Thin wrapper around the `@andersseen/andersend` client so the whole dashboard
 * shares one instance and one place to read the local dev configuration
 * from. Every page talks to the API exclusively through `client`.
 */
@Injectable({ providedIn: "root" })
export class ApiClientService {
  readonly baseUrl = import.meta.env.VITE_API_BASE_URL ?? DEFAULT_BASE_URL;

  readonly client: AndersendClient = createAndersendClient({
    baseUrl: this.baseUrl,
    // A key from the environment is honoured ONLY in local development builds. A production bundle
    // is static and public: it must never carry an owner or production key (production dashboard
    // authentication is a separate, later piece of work). The seeded dev key is refused by the
    // production API, so a production bundle simply shows restricted/error states.
    apiKey: isDevMode()
      ? (import.meta.env.VITE_ANDERSEND_API_KEY ?? DEFAULT_API_KEY)
      : DEFAULT_API_KEY,
  });
}
