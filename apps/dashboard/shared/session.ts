/** Shapes shared by the dashboard Worker and the browser app (not part of the public API). */

/** Header every browser request to the BFF carries; required on writes (CSRF defence in depth). */
export const DASHBOARD_HEADER = "X-Andersend-Dashboard";

/** A project's name in the dashboard's address (`/p/<name>/…`) and in its backend's. */
export const PROJECT_PATH = /^\/p\/([a-z0-9][a-z0-9-]{0,62})(\/.*)?$/;

export interface DashboardSession {
  mode: "access" | "local";
  /** Verified identity; `null` in local development. */
  email: string | null;
  /** False when the Worker has no usable API credential or URL. */
  apiConfigured: boolean;
  /** Names of the projects this dashboard manages; empty when its one key has no name. */
  projects: string[];
  /** Names (never values) of the settings that are missing or malformed. */
  missingConfig: string[];
}
