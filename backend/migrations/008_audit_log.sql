-- Migration 008: audit log (who changed what)
CREATE TABLE IF NOT EXISTS audit_log (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  actor_role TEXT,          -- admin / tenant / cron / unknown
  actor_id INTEGER,
  actor_name TEXT,
  action TEXT NOT NULL,     -- plain sentence, e.g. "Payment #12 marked PAID after screenshot check"
  method TEXT,
  path TEXT,
  entity TEXT,              -- customer, payment, room ...
  entity_id INTEGER,
  details JSONB,            -- request fields (passwords and Aadhaar are never stored)
  ip TEXT
);
CREATE INDEX IF NOT EXISTS audit_log_created_idx ON audit_log (created_at DESC);
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;  -- no policies: backend (service role) only
