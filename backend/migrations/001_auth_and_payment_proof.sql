-- Migration 001: login accounts + payment screenshot proof
-- Run in Supabase SQL Editor BEFORE deploying the new backend. Safe to run more than once.

-- Admin accounts (passwords stored as bcrypt hashes; the backend creates the first admin on startup)
CREATE TABLE IF NOT EXISTS admins (
  id SERIAL PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  must_change_password BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
ALTER TABLE admins ENABLE ROW LEVEL SECURITY;  -- no policies: only the backend (service role) can read it

-- Tenant password (bcrypt hash). Empty until the tenant first logs in; initial password = last 4 digits of phone.
ALTER TABLE customers ADD COLUMN IF NOT EXISTS password_hash TEXT;

-- Payment screenshot proof + admin review
ALTER TABLE payments ADD COLUMN IF NOT EXISTS proof_url TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS proof_uploaded_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMP WITH TIME ZONE;
-- payments.status values: 'Pending' (unpaid), 'Under Review' (screenshot uploaded), 'Paid'
