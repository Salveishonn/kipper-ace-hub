import { supabase } from "@/integrations/supabase/client";
import { getSupabaseFunctionUrl } from "@/lib/siteConfig";

export type AdminMfaResult = {
  ok: boolean;
  email?: string;
  error?: string;
  retryAfterSeconds?: number;
};

async function callAdminMfa(body: Record<string, unknown>): Promise<AdminMfaResult> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) {
    return { ok: false, error: "Sesión requerida" };
  }

  const res = await fetch(getSupabaseFunctionUrl("admin-mfa"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify(body),
  });

  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    email?: string;
    error?: string;
    retryAfterSeconds?: number;
  };

  if (!res.ok) {
    return {
      ok: false,
      error: json.error ?? "No se pudo completar la verificación",
      retryAfterSeconds: json.retryAfterSeconds,
    };
  }

  return { ok: true, email: json.email };
}

export function requestAdminMfaCode() {
  return callAdminMfa({ action: "send" });
}

export function verifyAdminMfaCode(code: string) {
  return callAdminMfa({ action: "verify", code });
}

/**
 * Remembers when the last admin code was emailed, so the MFA step does not
 * request a new one (which invalidates the previous code) every time it
 * remounts: e.g. after the admin leaves the PWA to copy the code from the mail
 * app and comes back, or the OS reloads the backgrounded app.
 */
const MFA_SENT_KEY = "kipper:admin-mfa-sent";
/** Matches CODE_TTL_MS in the admin-mfa Edge Function. */
export const ADMIN_MFA_CODE_TTL_MS = 10 * 60 * 1000;
/** Matches RESEND_COOLDOWN_MS in the admin-mfa Edge Function. */
export const ADMIN_MFA_RESEND_COOLDOWN_MS = 60 * 1000;

export function markAdminMfaSent(email: string, at = Date.now()) {
  try {
    localStorage.setItem(MFA_SENT_KEY, JSON.stringify({ email: email.toLowerCase(), at }));
  } catch {
    // Storage unavailable (private mode): fall back to sending on mount.
  }
}

/** Ms since a still-valid code was sent to this email, or null if none. */
export function getAdminMfaSentAgo(email: string, now = Date.now()): number | null {
  try {
    const raw = localStorage.getItem(MFA_SENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { email?: string; at?: number };
    if (parsed.email !== email.toLowerCase() || typeof parsed.at !== "number") return null;
    const ago = now - parsed.at;
    if (ago < 0 || ago >= ADMIN_MFA_CODE_TTL_MS) return null;
    return ago;
  } catch {
    return null;
  }
}

export function clearAdminMfaSent() {
  try {
    localStorage.removeItem(MFA_SENT_KEY);
  } catch {
    // ignore
  }
}
