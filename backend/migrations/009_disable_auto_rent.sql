-- Migration 009: the owner enters rent and EB by hand on the Bills page,
-- so the daily job no longer creates rent bills automatically.
INSERT INTO settings (key, value) VALUES ('auto_generate_rent', 'false')
ON CONFLICT (key) DO UPDATE SET value = 'false';
-- To turn automatic rent bills back on: update settings set value = 'true' where key = 'auto_generate_rent';
