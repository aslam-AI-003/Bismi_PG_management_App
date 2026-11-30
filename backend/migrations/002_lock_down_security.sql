-- Migration 002: lock down database and file storage
-- Run AFTER the new backend is deployed and working (the backend now serves files through signed URLs).

-- 1. Remove the "allow everything" policies. They applied to every role, including the public anon key.
--    The backend uses the service_role key, which bypasses RLS, so nothing breaks.
DROP POLICY IF EXISTS "Service role full access" ON rooms;
DROP POLICY IF EXISTS "Service role full access" ON beds;
DROP POLICY IF EXISTS "Service role full access" ON customers;
DROP POLICY IF EXISTS "Service role full access" ON payments;
DROP POLICY IF EXISTS "Service role full access" ON electricity;
DROP POLICY IF EXISTS "Service role full access" ON expenses;
DROP POLICY IF EXISTS "Service role full access" ON issues;
DROP POLICY IF EXISTS "Service role full access" ON settings;

-- 2. Make the uploads bucket private (ID proofs, photos, payment screenshots).
DROP POLICY IF EXISTS "Public read access" ON storage.objects;
DROP POLICY IF EXISTS "Service role upload" ON storage.objects;
DROP POLICY IF EXISTS "Service role delete" ON storage.objects;
UPDATE storage.buckets SET public = false WHERE id = 'uploads';
