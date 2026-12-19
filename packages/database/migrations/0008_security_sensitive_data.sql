-- Security & sensitive data: scoped API keys, sensitive/expiring messages, content retention.
-- Purely additive and idempotent in effect: an older Worker keeps working against this schema (it
-- ignores the new columns), but it does NOT enforce scopes, expiry or content scrubbing; see
-- docs/production-runbook.md ("Security & sensitive data: rollout") for the deployment order.

-- ── API key scopes ──────────────────────────────────────────────────────────────────────────
-- JSON array of scope names (see packages/contracts/src/scopes.ts). NULL means "predates scopes".
ALTER TABLE api_keys ADD COLUMN scopes TEXT;

-- Seeded local development keys keep full access (the local dashboard workflow). The Worker still
-- refuses the `and_dev_` prefix in production.
UPDATE api_keys
   SET scopes = '["api-keys:read","dev:reset","emails:content","emails:read","emails:send","emails:status","stats:read","templates:read","templates:write"]'
 WHERE scopes IS NULL AND prefix = 'and_dev_';

-- Every other existing key (production consumers, owner keys, revoked keys) is migrated to LEAST
-- privilege: submit + status. Nothing is silently granted administrative access. A key that really
-- needs more is upgraded explicitly by the owner: `pnpm api-key:scopes ... --remote`.
UPDATE api_keys
   SET scopes = '["emails:send","emails:status"]'
 WHERE scopes IS NULL;

-- ── Sensitive messages, expiry and content retention ────────────────────────────────────────
-- 1 = the consumer declared the message sensitive (auth codes, recovery links, ...).
ALTER TABLE emails ADD COLUMN sensitive INTEGER NOT NULL DEFAULT 0 CHECK (sensitive IN (0, 1));
-- The message must never be handed to the provider at or after this instant (NULL = no expiry).
ALTER TABLE emails ADD COLUMN expires_at TEXT;
-- 'purged' = subject/html/text/variables were erased and cannot be reconstructed or resent.
ALTER TABLE emails ADD COLUMN content_state TEXT NOT NULL DEFAULT 'stored'
  CHECK (content_state IN ('stored', 'purged'));
ALTER TABLE emails ADD COLUMN content_purged_at TEXT;
-- Set when to/cc/bcc/reply-to were erased by the (optional) recipient-retention policy.
ALTER TABLE emails ADD COLUMN recipients_purged_at TEXT;

-- Maintenance queries are all bounded and served by these partial indexes (no table scans):
-- queued messages that carry a deadline,
CREATE INDEX IF NOT EXISTS idx_emails_expiring
  ON emails(expires_at) WHERE status = 'queued' AND expires_at IS NOT NULL;
-- sensitive messages whose content is still stored,
CREATE INDEX IF NOT EXISTS idx_emails_sensitive_stored
  ON emails(updated_at) WHERE sensitive = 1 AND content_state = 'stored';
-- settled messages whose content passed the retention window,
CREATE INDEX IF NOT EXISTS idx_emails_content_retention
  ON emails(updated_at)
  WHERE content_state = 'stored' AND status IN ('sent', 'delivered', 'failed', 'delivery_unknown');
-- and purged messages whose recipients are still stored.
CREATE INDEX IF NOT EXISTS idx_emails_recipient_retention
  ON emails(updated_at) WHERE content_state = 'purged' AND recipients_purged_at IS NULL;
