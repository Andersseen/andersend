-- Sending limits (first-consumer-readiness): strict, atomic fixed-window counters plus optional
-- per-key overrides. Purely additive: an older Worker ignores both, i.e. it simply does not limit.
-- Rollout order and rollback are documented in docs/production-runbook.md.

-- One row per (scope, bucket, window). `scope` is `key:<api_keys.id>` or `project:<projects.id>`:
-- internal identifiers only, never a raw API key, hash, address or message content. The CHECK is
-- the enforcement point: an increment past `max_count` violates it, which aborts the statement
-- (or the whole D1 batch, so the email insert rolls back with it). That is what makes the
-- allowance strict under concurrency: SQLite serialises writers, there is no read-then-write gap.
CREATE TABLE send_allowance_counters (
  scope        TEXT    NOT NULL,
  bucket       TEXT    NOT NULL CHECK (bucket IN ('req-minute', 'email-hour', 'email-day')),
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL CHECK (count >= 0),
  max_count    INTEGER NOT NULL CHECK (max_count >= 0),
  CHECK (count <= max_count),
  PRIMARY KEY (scope, bucket, window_start)
);

-- Bounded cleanup (expired windows are deleted by the scheduled pass) reads this index.
CREATE INDEX idx_send_allowance_window ON send_allowance_counters(window_start);

-- NULL = use the deployment default (SEND_LIMIT_* variables). Set by `pnpm api-key:limits`.
ALTER TABLE api_keys ADD COLUMN limit_requests_per_minute INTEGER;
ALTER TABLE api_keys ADD COLUMN limit_emails_per_hour INTEGER;
ALTER TABLE api_keys ADD COLUMN limit_emails_per_day INTEGER;
