-- Migration 011: one Active tenant per phone number (the phone number is the login ID).
-- BEFORE running, check there are no duplicates. This must return no rows:
--   select right(regexp_replace(phone, '\D', '', 'g'), 10) as phone10, count(*), string_agg(name, ', ')
--   from customers where status = 'Active' group by 1 having count(*) > 1;
-- If it returns rows, fix those tenants first (the index below would fail, and nothing is changed).
CREATE UNIQUE INDEX IF NOT EXISTS customers_active_phone_unique
  ON customers ((right(regexp_replace(phone, '\D', '', 'g'), 10)))
  WHERE status = 'Active';
