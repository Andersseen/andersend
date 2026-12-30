-- What the recipient's mail server did with each message, as reported by Cloudflare's delivery
-- events. Purely additive: an older Worker ignores it. See docs/production-runbook.md.

-- One row per recipient: `field` and `position` say which one ("the first in `to`"). The address, the
-- subject and the server's reply are never stored here.
CREATE TABLE email_deliveries (
  email_id        TEXT    NOT NULL REFERENCES emails(id),
  field           TEXT    NOT NULL CHECK (field IN ('to', 'cc', 'bcc')),
  position        INTEGER NOT NULL CHECK (position >= 0),
  result          TEXT    NOT NULL
    CHECK (result IN ('deferred', 'delivered', 'bounced', 'failed', 'rejected', 'complained')),
  -- SMTP status such as `5.1.1`; NULL when Cloudflare gave none.
  code            TEXT,
  occurred_at     TEXT    NOT NULL,
  -- Different addresses the message was sent to. Kept because the addresses are erased later.
  recipient_total INTEGER NOT NULL CHECK (recipient_total >= 1),
  PRIMARY KEY (email_id, field, position)
);

-- An event names a message only by the identifier Cloudflare gave when it was sent.
CREATE INDEX idx_emails_provider_message
  ON emails(provider_message_id) WHERE provider_message_id IS NOT NULL;
