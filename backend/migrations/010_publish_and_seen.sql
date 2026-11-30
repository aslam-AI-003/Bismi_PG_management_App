-- Migration 010: bills can be saved as drafts and published to tenants; track whether the tenant has seen the bill
-- Existing bills (and bills made anywhere else in the app) count as published.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS published_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();
ALTER TABLE payments ADD COLUMN IF NOT EXISTS bill_seen_at TIMESTAMP WITH TIME ZONE;
-- payments.published_at is NULL for a draft made on the Bills page until the owner taps Publish.
