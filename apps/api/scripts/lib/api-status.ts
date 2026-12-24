/** Pure parts of `pnpm api:status`; the command itself is `../api-status.ts`. */

export interface DeployedVersion {
  id: string;
  annotations?: Record<string, string | undefined>;
}

/**
 * The commit `pnpm deploy:api` recorded as the version's tag. `null` for a version deployed another
 * way, or before the tag existed: that means "unknown", never "up to date".
 */
export function deployedCommit(version: DeployedVersion): string | null {
  const tag = version.annotations?.["workers/tag"];
  return tag && /^[0-9a-f]{7,40}(-dirty)?$/.test(tag) ? tag : null;
}

export interface MigrationStatus {
  last: string | null;
  /** In this checkout but not applied. */
  pending: string[];
  /** Applied but not in this checkout, which is then older than the database. */
  unknown: string[];
}

export function migrationStatus(files: string[], applied: string[]): MigrationStatus {
  const done = new Set(applied);
  const known = new Set(files);
  return {
    last: applied.at(-1) ?? null,
    pending: files.filter((file) => !done.has(file)).sort(),
    unknown: applied.filter((name) => !known.has(name)),
  };
}
