-- Migration 004: reminder tracking + rent schedule settings
ALTER TABLE payments ADD COLUMN IF NOT EXISTS reminder_count INTEGER DEFAULT 0;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS last_reminded_at TIMESTAMP WITH TIME ZONE;

INSERT INTO settings (key, value) VALUES
  ('due_day', '10'),               -- rent due on this day of the month
  ('rent_generate_day', '1'),      -- bills are created automatically from this day
  ('reminder_days_before', '3')    -- first reminder this many days before the due date
ON CONFLICT (key) DO NOTHING;
