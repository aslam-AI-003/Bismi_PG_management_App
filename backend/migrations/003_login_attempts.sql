-- Migration 003: login lockout storage (needed because Vercel serverless has no shared memory)
CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT PRIMARY KEY,
  fail_count INTEGER DEFAULT 0,
  locked_until TIMESTAMP WITH TIME ZONE
);
ALTER TABLE login_attempts ENABLE ROW LEVEL SECURITY;  -- no policies: backend (service role) only
