-- Queue reliability: idempotency fingerprints, atomic processing claims, retry bookkeeping and a
-- transactional outbox (`email_dispatches`). Purely additive: an older Worker keeps working
-- against this schema (it ignores the new columns/table), see docs/production-runbook.md.

-- Keyed (HMAC) fingerprint of the logical request, used to detect an Idempotency-Key reused with
-- a different payload. NULL for rows created before this migration (compared conservatively).
ALTER TABLE emails ADD COLUMN request_fingerprint TEXT;
-- Correlation id of the HTTP request that accepted the email.
ALTER TABLE emails ADD COLUMN request_id TEXT;
-- Ownership of the active processing attempt. Only the holder of this token may complete it.
ALTER TABLE emails ADD COLUMN processing_token TEXT;
ALTER TABLE emails ADD COLUMN lease_expires_at TEXT;
-- Number of claims ever taken (bounds crash loops) and provider calls ever started (bounds retries).
ALTER TABLE emails ADD COLUMN claim_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE emails ADD COLUMN send_attempts INTEGER NOT NULL DEFAULT 0;
-- Set durably BEFORE the provider is called. NULL on an expired claim proves no send was started.
ALTER TABLE emails ADD COLUMN send_started_at TEXT;
-- A retried email is not claimable before this instant.
ALTER TABLE emails ADD COLUMN next_attempt_at TEXT;

-- Legacy `processing` rows have no lease. Give them a grace period so a worker that is still
-- finishing them is not pre-empted; afterwards they are treated as an unknown outcome (they
-- have claim_count = 0, so recovery never assumes that nothing was sent).
UPDATE emails
   SET lease_expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', updated_at, '+15 minutes')
 WHERE status = 'processing' AND lease_expires_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_emails_stale_claims
  ON emails(lease_expires_at) WHERE status = 'processing';
CREATE INDEX IF NOT EXISTS idx_emails_status_updated ON emails(status, updated_at);

-- Transactional outbox: written in the same D1 transaction as the email and its first event, so
-- an accepted email always has a durable intent to be published to the queue.
CREATE TABLE IF NOT EXISTS email_dispatches (
  id TEXT PRIMARY KEY,
  email_id TEXT NOT NULL REFERENCES emails(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  request_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'dispatched', 'exhausted')),
  -- accepted | retry | claim_released | redispatch | operator
  reason TEXT NOT NULL DEFAULT 'accepted',
  available_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TEXT,
  last_error_code TEXT,
  lock_token TEXT,
  locked_until TEXT,
  dispatched_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dispatches_due
  ON email_dispatches(available_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_dispatches_email ON email_dispatches(email_id, created_at);
CREATE INDEX IF NOT EXISTS idx_dispatches_project_status ON email_dispatches(project_id, status);
-- At most one outstanding publication intent per email.
CREATE UNIQUE INDEX IF NOT EXISTS idx_dispatches_one_pending
  ON email_dispatches(email_id) WHERE status = 'pending';
