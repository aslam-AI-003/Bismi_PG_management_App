-- Migration 005: checkout settlements (deposit, deductions, refund)
CREATE TABLE IF NOT EXISTS settlements (
  id SERIAL PRIMARY KEY,
  customer_id INTEGER NOT NULL UNIQUE REFERENCES customers(id) ON DELETE CASCADE,
  receipt_number TEXT,
  tenant_name TEXT,
  room_label TEXT,
  check_in_date DATE,
  check_out_date DATE,
  monthly_rent NUMERIC DEFAULT 0,
  deposit_held NUMERIC DEFAULT 0,
  dues_total NUMERIC DEFAULT 0,
  dues_adjusted NUMERIC DEFAULT 0,
  deductions JSONB DEFAULT '[]',
  deductions_total NUMERIC DEFAULT 0,
  refund_amount NUMERIC DEFAULT 0,
  balance_due NUMERIC DEFAULT 0,
  refund_method TEXT,
  refund_status TEXT DEFAULT 'Pending',   -- 'Pending' or 'Refunded' (or 'None' when nothing to refund)
  refunded_on DATE,
  notes TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
ALTER TABLE settlements ENABLE ROW LEVEL SECURITY;  -- no policies: backend (service role) only
