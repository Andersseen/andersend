import { prepare, type Stmt } from "./sql";

/**
 * Strict fixed-window allowance counters (migration 0009).
 *
 * A counter row is `(scope, bucket, window_start)`; the table's CHECK (count <= max_count) makes an
 * over-limit increment fail, and a failed statement inside a D1 batch rolls the whole batch back.
 * So an allowance can be consumed in the SAME transaction as the thing it guards (an accepted
 * email): either both happen or neither does, and parallel requests can never exceed the limit.
 *
 * Fixed windows allow up to 2x the limit across a window boundary (end of one + start of the
 * next); that is documented behaviour, not a bug. Scopes are internal ids, never raw API keys.
 */
export const ALLOWANCE_BUCKETS = {
  "req-minute": 60,
  "email-hour": 3_600,
  "email-day": 86_400,
} as const;

export type AllowanceBucket = keyof typeof ALLOWANCE_BUCKETS;

export interface AllowanceSpec {
  /** `key:<api key id>` or `project:<project id>`. */
  scope: string;
  bucket: AllowanceBucket;
  /** Maximum units in one window. `0` blocks everything. */
  limit: number;
}

export function windowStartSeconds(bucket: AllowanceBucket, now: Date): number {
  const length = ALLOWANCE_BUCKETS[bucket];
  return Math.floor(now.getTime() / 1000 / length) * length;
}

/** Whole seconds until the current window of `bucket` ends (always >= 1). */
export function secondsUntilWindowEnd(bucket: AllowanceBucket, now: Date): number {
  const end = windowStartSeconds(bucket, now) + ALLOWANCE_BUCKETS[bucket];
  return Math.max(1, Math.ceil(end - now.getTime() / 1000));
}

/** The increment statement: creates the window row at 1, or adds 1 and refreshes the limit. */
export function allowanceStatement(spec: AllowanceSpec, now: Date): Stmt {
  return {
    sql: `INSERT INTO send_allowance_counters (scope, bucket, window_start, count, max_count)
          VALUES (?1, ?2, ?3, 1, ?4)
          ON CONFLICT (scope, bucket, window_start)
          DO UPDATE SET count = count + 1, max_count = excluded.max_count`,
    params: [spec.scope, spec.bucket, windowStartSeconds(spec.bucket, now), spec.limit],
  };
}

export type AllowanceResult = { ok: true } | { ok: false; retryAfterSeconds: number };

/**
 * After a failed consumption, tells a genuine limit hit apart from any other failure by looking
 * at the counters. `null` = none of them is exhausted (the failure was something else).
 */
export async function findExhaustedAllowance(
  db: D1Database,
  specs: AllowanceSpec[],
  now: Date,
): Promise<AllowanceResult | null> {
  let retryAfter = 0;
  for (const spec of specs) {
    const row = await db
      .prepare(
        "SELECT count, max_count FROM send_allowance_counters WHERE scope = ?1 AND bucket = ?2 AND window_start = ?3",
      )
      .bind(spec.scope, spec.bucket, windowStartSeconds(spec.bucket, now))
      .first<{ count: number; max_count: number }>();
    const exhausted = row ? row.count >= spec.limit : spec.limit <= 0;
    if (exhausted) retryAfter = Math.max(retryAfter, secondsUntilWindowEnd(spec.bucket, now));
  }
  return retryAfter > 0 ? { ok: false, retryAfterSeconds: retryAfter } : null;
}

/**
 * Consumes one unit of every spec atomically (all or none). Returns `{ ok: false }` when a limit
 * stopped it; any other failure (storage unavailable) is thrown so the caller fails closed.
 */
export async function consumeAllowances(
  db: D1Database,
  specs: AllowanceSpec[],
  now: Date = new Date(),
): Promise<AllowanceResult> {
  try {
    await db.batch(specs.map((spec) => prepare(db, allowanceStatement(spec, now))));
    return { ok: true };
  } catch (error) {
    const exhausted = await findExhaustedAllowance(db, specs, now);
    if (exhausted) return exhausted;
    throw error;
  }
}

/** Deletes counter rows of windows that ended long ago. Bounded per call; safe to repeat. */
export async function purgeExpiredAllowances(
  db: D1Database,
  p: { now: Date; limit: number; olderThanSeconds?: number },
): Promise<{ purged: number }> {
  // Longest window is one day; keep two so a clock-skewed Worker never revives a deleted window.
  const cutoff = Math.floor(p.now.getTime() / 1000) - (p.olderThanSeconds ?? 2 * 86_400);
  const result = await db
    .prepare(
      `DELETE FROM send_allowance_counters
        WHERE rowid IN (SELECT rowid FROM send_allowance_counters WHERE window_start < ?1 LIMIT ?2)`,
    )
    .bind(cutoff, p.limit)
    .run();
  return { purged: result.meta.changes ?? 0 };
}
