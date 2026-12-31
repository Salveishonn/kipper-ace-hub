// @vitest-environment node
// Admin access needs an authenticator-app session; an emailed code or the password alone is not enough.
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createMigratedDb, createUser, runAs, totpClaims, verifyAdminMfa } from "./supabaseDb";

describe("admin TOTP MFA", () => {
  let db: PGlite;
  let admin: string;
  const isAdminSession = async (userId: string, claims?: Record<string, unknown>) => {
    const res = await runAs<{ ok: boolean }>(
      db, { role: "authenticated", userId, claims }, "select public.is_admin_session() as ok");
    expect(res.error).toBeNull();
    return res.rows[0].ok;
  };

  beforeAll(async () => {
    db = await createMigratedDb();
    admin = await createUser(db, { email: "admin@test.com", roles: ["admin"] });
    await verifyAdminMfa(db, admin);
  }, 60_000);

  it("accepts a recent authenticator code", async () => {
    expect(await isAdminSession(admin)).toBe(true);
  });

  it("rejects the password alone, odd claims and a code older than 12 hours", async () => {
    expect(await isAdminSession(admin, { aal: "aal1" })).toBe(false);
    expect(await isAdminSession(admin, { aal: null, amr: null })).toBe(false);
    expect(await isAdminSession(admin, { amr: ["totp"] })).toBe(false);
    expect(await isAdminSession(admin, totpClaims(12 * 3600 + 60))).toBe(false);
    expect(await isAdminSession(admin, totpClaims(11 * 3600))).toBe(true);
  });

  it("ignores verifications made with the old emailed code", async () => {
    const old = await createUser(db, { email: "old@test.com", roles: ["admin"] });
    await db.query(
      `insert into public.admin_mfa_verifications (user_id, session_id, expires_at)
       values ($1, $2, now() + interval '1 hour')`, [old, `s-${old}`]);
    expect(await isAdminSession(old)).toBe(false);
  });

  it("does not make a producer an admin", async () => {
    const producer = await createUser(db, { email: "pas@test.com", roles: ["productor"] });
    await verifyAdminMfa(db, producer);
    expect(await isAdminSession(producer)).toBe(false);
  });

  it("cuts access when the factor is removed", async () => {
    await db.query("delete from auth.mfa_factors where user_id = $1", [admin]);
    expect(await isAdminSession(admin)).toBe(false);
  });
});
