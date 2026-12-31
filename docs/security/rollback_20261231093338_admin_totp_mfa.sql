-- Rollback of 20261231093338_admin_totp_mfa.sql: back to codes sent by email.
-- Also redeploy the previous frontend and the admin-mfa Edge Function (git history).

CREATE OR REPLACE FUNCTION public.admin_mfa_is_verified()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  sid text;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  sid := nullif(auth.jwt() ->> 'session_id', '');

  RETURN EXISTS (
    SELECT 1
    FROM public.admin_mfa_verifications v
    WHERE v.user_id = auth.uid()
      AND v.expires_at > now()
      AND (
        (sid IS NOT NULL AND v.session_id = sid)
        OR (sid IS NULL AND v.session_id = '')
      )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_mfa_is_verified() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mfa_is_verified() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_mfa_is_verified() TO service_role;
