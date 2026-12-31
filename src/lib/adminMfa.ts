import { supabase } from "@/integrations/supabase/client";

/**
 * Second factor for admins: a TOTP authenticator app, through Supabase Auth.
 * This is only the client side; public.admin_mfa_is_verified() enforces it in the database.
 */
export type AdminMfaFactors = {
  /** Factor already activated: ask for its code. */
  verifiedId: string | null;
  /** Setup started but not confirmed (e.g. the PWA was reloaded while in the authenticator app). */
  pendingId: string | null;
};

export type AdminMfaEnrollment = { factorId: string; qr: string; secret: string; uri: string };

export type AdminMfaResult = { ok: boolean; error?: string };

/** Asks the server, so a factor added on another device is seen. Throws on failure. */
export async function getAdminMfaFactors(): Promise<AdminMfaFactors> {
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) throw error;
  const totp = data.all.filter((f) => f.factor_type === "totp");
  return {
    verifiedId: totp.find((f) => f.status === "verified")?.id ?? null,
    pendingId: totp.find((f) => f.status === "unverified")?.id ?? null,
  };
}

/** Starts a new setup, dropping any that was never finished. Throws on failure. */
export async function startAdminMfaEnrollment(): Promise<AdminMfaEnrollment> {
  const { data: existing, error: listError } = await supabase.auth.mfa.listFactors();
  if (listError) throw listError;
  for (const factor of existing.all) {
    if (factor.status === "unverified") {
      await supabase.auth.mfa.unenroll({ factorId: factor.id });
    }
  }
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: "totp",
    issuer: "Kipper",
    friendlyName: `Kipper ${new Date().toISOString()}`,
  });
  if (error) throw error;
  return {
    factorId: data.id,
    qr: data.totp.qr_code,
    secret: data.totp.secret,
    uri: data.totp.uri,
  };
}

/** Checks a code; on success the session becomes aal2 (and a pending factor becomes active). */
export async function verifyAdminMfaCode(factorId: string, code: string): Promise<AdminMfaResult> {
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (!error) return { ok: true };
  if (error.code === "mfa_verification_failed") {
    return { ok: false, error: "El código no es correcto o ya venció. Probá con el que aparece ahora." };
  }
  if (error.code === "mfa_factor_not_found") {
    return { ok: false, error: "Esa configuración ya no existe. Generá un código QR nuevo." };
  }
  if (error.status === 429) {
    return { ok: false, error: "Demasiados intentos. Esperá un momento y probá de nuevo." };
  }
  return { ok: false, error: "No pudimos verificar el código. Revisá tu conexión y probá de nuevo." };
}

/**
 * Factor this session still has to pass, or null. Supabase refuses password changes
 * from a session that has not passed the user's second factor.
 */
export async function getPendingSecondFactor(): Promise<string | null> {
  const { verifiedId } = await getAdminMfaFactors();
  if (!verifiedId) return null;
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return data?.currentLevel === "aal2" ? null : verifiedId;
}
