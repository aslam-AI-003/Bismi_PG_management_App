-- Migration 012: optional UTR / reference number the tenant types when uploading a payment screenshot
ALTER TABLE payments ADD COLUMN IF NOT EXISTS payment_ref TEXT;
