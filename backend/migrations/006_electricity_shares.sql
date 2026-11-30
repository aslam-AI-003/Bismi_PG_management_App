-- Migration 006: split a room's electricity bill among its tenants
CREATE TABLE IF NOT EXISTS electricity_shares (
  id SERIAL PRIMARY KEY,
  electricity_id INTEGER NOT NULL REFERENCES electricity(id) ON DELETE CASCADE,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  payment_id INTEGER REFERENCES payments(id) ON DELETE SET NULL,
  amount NUMERIC NOT NULL,
  mode TEXT,  -- 'merged' (added to the rent bill), 'new' (new bill with rent + EB), 'separate' (own Electricity bill)
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  UNIQUE (electricity_id, customer_id)
);
ALTER TABLE electricity_shares ENABLE ROW LEVEL SECURITY;  -- no policies: backend (service role) only
-- electricity.status: 'Pending' (not split yet) or 'Billed' (added to tenant bills)
