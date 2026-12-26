-- ============================================================================
-- AN PHIM World 3D Campus — Supabase Strict Row Level Security (RLS) Lockdown
-- Run this script ONCE in Supabase Dashboard -> SQL Editor.
--
-- Effect:
--   1. Enables RLS on `clients`, `projects`, `incomes`, `documents`.
--   2. Revokes ALL privileges from `anon` (unauthenticated visitors get 0 rows
--      and CANNOT insert/update/delete anything).
--   3. Allows ONLY signed-in `authenticated` AN PHIM staff to read/write.
--      (Optional: uncomment the email whitelist below to lock to specific emails.)
-- ============================================================================

BEGIN;

-- 1. Enable RLS & revoke anonymous access on all 4 core tables
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['clients', 'projects', 'incomes', 'documents']
  LOOP
    IF to_regclass(format('public.%I', tbl)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY;', tbl);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon;', tbl);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated;', tbl);

      -- Drop any legacy permissive anon/public policies
      EXECUTE format('DROP POLICY IF EXISTS "allow_anon_read_%s" ON public.%I;', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "allow_anon_write_%s" ON public.%I;', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Enable read access for all users" ON public.%I;', tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Enable insert for all users" ON public.%I;', tbl);
      EXECUTE format('DROP POLICY IF EXISTS "anphim_authenticated_all" ON public.%I;', tbl);

      -- Strict authenticated-only policy
      -- To restrict further to specific AN PHIM emails, replace `auth.role() = ''authenticated''` with:
      --   auth.role() = ''authenticated'' AND (auth.jwt() ->> ''email'') IN (''boss@anphim.vn'', ''pm@anphim.vn'')
      EXECUTE format($pol$
        CREATE POLICY "anphim_authenticated_all"
        ON public.%I
        FOR ALL
        TO authenticated
        USING (auth.role() = 'authenticated')
        WITH CHECK (auth.role() = 'authenticated');
      $pol$, tbl);
    END IF;
  END LOOP;
END $$;

COMMIT;

-- Verification query (all 4 rows must show rowsecurity = true and 0 anon policies):
SELECT schemaname, tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN ('clients', 'projects', 'incomes', 'documents')
ORDER BY tablename;

SELECT tablename, policyname, roles, cmd
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('clients', 'projects', 'incomes', 'documents')
ORDER BY tablename, policyname;
