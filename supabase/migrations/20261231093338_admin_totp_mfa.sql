-- Admin second factor: authenticator app (TOTP) instead of a code sent by email.
--
-- Every admin check (is_admin_session(), RLS policies, RPCs and Edge Functions) already goes
-- through admin_mfa_is_verified(), so only that function changes. It is now true when:
--   * the session passed a second factor (aal2 claim, signed by Supabase Auth),
--   * the TOTP code was entered in the last 12 hours (same limit as the emailed code), and
--   * the user still has a verified factor (removing it cuts access at once).
-- Producers and clients are not affected.
--
-- Deploy together with the frontend that enrolls the app: from here on emailed codes are ignored.
-- Lost phone: delete that user's factor in Supabase > Authentication > Users; they enroll again.
-- Rollback: docs/security/rollback_20261231093338_admin_totp_mfa.sql. For that reason the
-- admin_mfa_challenges / admin_mfa_verifications tables are kept (no longer read).

CREATE OR REPLACE FUNCTION public.admin_mfa_is_verified()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
    AND EXISTS (
      SELECT 1
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(auth.jwt() -> 'amr') = 'array'
             THEN auth.jwt() -> 'amr' ELSE '[]'::jsonb END
      ) AS m
      WHERE m ->> 'method' = 'totp'
        AND (m ->> 'timestamp')::numeric > extract(epoch FROM now() - interval '12 hours')
    )
    AND EXISTS (
      SELECT 1
      FROM auth.mfa_factors f
      WHERE f.user_id = auth.uid()
        AND f.status = 'verified'
    );
$$;

REVOKE ALL ON FUNCTION public.admin_mfa_is_verified() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mfa_is_verified() TO authenticated, service_role;
