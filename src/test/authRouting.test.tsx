import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "@/hooks/useAuth";
import LoginPage from "@/pages/Login";
import AdminLoginPage from "@/pages/AdminLogin";
import { resolvePostAuthDestination } from "@/lib/authRouting";

/**
 * Mutable state consumed by the supabase client mock below.
 * Each test configures it in beforeEach / at the top of the test.
 */
const mockState = vi.hoisted(() => ({
  session: null as { user: { id: string; email: string } } | null,
  profile: null as Record<string, unknown> | null,
  profileError: null as { message: string } | null,
  roles: { data: [] as Array<{ role: string }> | null, error: null as { message: string } | null },
  application: null as Record<string, unknown> | null,
  adminMfaVerified: false,
  authCallback: null as ((event: string, session: unknown) => void) | null,
}));

/** Supabase Auth MFA API. */
const mfa = vi.hoisted(() => {
  const state = {
    factors: [] as Array<{ id: string; factor_type: string; status: string }>,
    listError: null as { message: string } | null,
    listFactors: async () =>
      state.listError
        ? { data: null, error: state.listError }
        : { data: { all: state.factors }, error: null },
    unenroll: async () => ({ error: null }),
    enroll: vi.fn(async () => {
      state.factors = [{ id: "new-factor", factor_type: "totp", status: "unverified" }];
      return {
        data: {
          id: "new-factor",
          totp: { qr_code: "data:image/svg+xml;utf-8,qr", secret: "SECRET", uri: "otpauth://totp/x" },
        },
        error: null,
      };
    }),
    challengeAndVerify: vi.fn(async (): Promise<{ error: { code: string } | null }> => ({ error: null })),
  };
  return state;
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      mfa,
      getSession: async () => ({ data: { session: mockState.session } }),
      onAuthStateChange: (cb: (event: string, session: unknown) => void) => {
        mockState.authCallback = cb;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
      signInWithPassword: async () => ({ error: null }),
      signOut: async () => ({ error: null }),
      updateUser: async () => ({ data: { user: null }, error: null }),
      refreshSession: async () => ({ data: {}, error: null }),
      getUser: async () => ({ data: { user: mockState.session?.user ?? null } }),
      resend: async () => ({ error: null }),
      resetPasswordForEmail: async () => ({ error: null }),
    },
    rpc: async (name: string) => {
      if (name === "get_my_producer_application") {
        return { data: mockState.application ? [mockState.application] : [], error: null };
      }
      if (name === "admin_mfa_is_verified") {
        return { data: mockState.adminMfaVerified, error: null };
      }
      return { data: null, error: null };
    },
    from: (table: string) => ({
      select: () => ({
        eq: () => {
          if (table === "profiles") {
            return {
              maybeSingle: async () => ({
                data: mockState.profile,
                error: mockState.profileError,
              }),
            };
          }
          // user_roles: the query builder itself is awaited.
          return Promise.resolve(mockState.roles);
        },
        order: () => ({
          limit: async () => ({
            data: mockState.application ? [mockState.application] : [],
            error: null,
          }),
        }),
      }),
    }),
  },
}));

const makeSession = () => ({
  user: { id: "user-1", email: "test@example.com" },
});

const makeProfile = (overrides: Record<string, unknown> = {}) => ({
  id: "profile-1",
  user_id: "user-1",
  email: "test@example.com",
  full_name: "Test User",
  phone: null,
  dni: null,
  address: null,
  city: null,
  province: null,
  postal_code: null,
  avatar_url: null,
  marketing_consent: false,
  preferred_contact: "email",
  account_status: "active",
  ...overrides,
});

const renderAt = (path: string) =>
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/" element={<div>HOME</div>} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/admin/login" element={<AdminLoginPage />} />
          <Route path="/admin" element={<div>ADMIN_DASHBOARD</div>} />
          <Route path="/productor" element={<div>PRODUCTOR_DASHBOARD</div>} />
          <Route path="/productor/solicitud-pendiente" element={<div>PENDING_SCREEN</div>} />
          <Route path="/productor/acceso-no-disponible" element={<div>DENIED_SCREEN</div>} />
          <Route path="/sumate" element={<div>SUMATE</div>} />
          <Route path="/recuperar-contrasena" element={<div>RECOVER</div>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );

beforeEach(() => {
  mockState.session = null;
  mockState.profile = null;
  mockState.profileError = null;
  mockState.roles = { data: [], error: null };
  mockState.application = null;
  mockState.adminMfaVerified = false;
  mockState.authCallback = null;
  mfa.factors = [];
  mfa.listError = null;
  mfa.enroll.mockClear();
  mfa.challengeAndVerify.mockClear();
  localStorage.clear();
  // input-otp probes the DOM on a timer; jsdom lacks this API.
  if (!document.elementFromPoint) document.elementFromPoint = () => null;
});

describe("resolvePostAuthDestination", () => {
  it("routes pending applicants to solicitud-pendiente", () => {
    expect(
      resolvePostAuthDestination({
        user: { id: "1" } as never,
        roles: [],
        application: { status: "pending", email: "a@b.com" },
      }),
    ).toBe("/productor/solicitud-pendiente");
  });

  it("routes admin without MFA to login for the second factor", () => {
    expect(
      resolvePostAuthDestination({
        user: { id: "1" } as never,
        roles: ["admin"],
        application: null,
        adminMfaVerified: false,
      }),
    ).toBe("/login");
  });

  it("routes MFA-verified admin to /admin", () => {
    expect(
      resolvePostAuthDestination({
        user: { id: "1" } as never,
        roles: ["admin"],
        application: null,
        adminMfaVerified: true,
      }),
    ).toBe("/admin");
  });

  it("routes productor ahead of pending application", () => {
    expect(
      resolvePostAuthDestination({
        user: { id: "1" } as never,
        roles: ["productor"],
        application: { status: "pending", email: "a@b.com" },
      }),
    ).toBe("/productor");
  });
});

describe("auth routing", () => {
  it("anonymous user opens /login: the login form renders (no infinite spinner)", async () => {
    renderAt("/login");

    expect(
      await screen.findByRole("heading", { name: /^ingresar$/i }),
    ).toBeInTheDocument();
    expect(screen.getByPlaceholderText("tu@email.com")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /ingresar/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /olvidaste tu contraseña/i })).toHaveAttribute(
      "href",
      "/recuperar-contrasena",
    );
  });

  it("anonymous user opens /admin/login: redirects to the unified login", async () => {
    renderAt("/admin/login");

    expect(
      await screen.findByRole("heading", { name: /^ingresar$/i }),
    ).toBeInTheDocument();
    expect(screen.getByPlaceholderText("tu@email.com")).toBeInTheDocument();
  });

  it("authenticated admin without MFA stays on login for the second factor", async () => {
    mockState.session = makeSession();
    mockState.profile = makeProfile();
    mockState.roles = { data: [{ role: "admin" }], error: null };
    mockState.adminMfaVerified = false;

    renderAt("/login");

    expect(
      await screen.findByRole("heading", { name: /verificá tu identidad/i }),
    ).toBeInTheDocument();
  });

  describe("admin authenticator app", () => {
    beforeEach(() => {
      mockState.session = makeSession();
      mockState.profile = makeProfile();
      mockState.roles = { data: [{ role: "admin" }], error: null };
    });

    const typeCode = (code: string) =>
      fireEvent.change(screen.getByLabelText(/código de seguridad/i), { target: { value: code } });

    it("first time: shows the QR, and a correct code opens /admin", async () => {
      renderAt("/login");
      fireEvent.click(await screen.findByRole("button", { name: /configurar ahora/i }));
      expect(await screen.findByAltText(/código qr/i)).toHaveAttribute("src", "data:image/svg+xml;utf-8,qr");
      expect(screen.getByText("SECRET")).toBeInTheDocument();

      mfa.challengeAndVerify.mockImplementationOnce(async () => {
        mockState.adminMfaVerified = true;
        return { error: null };
      });
      typeCode("123456");
      expect(await screen.findByText("ADMIN_DASHBOARD")).toBeInTheDocument();
      expect(mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: "new-factor", code: "123456" });
    });

    it("already set up: asks for the code, never offers setup, and explains a wrong code", async () => {
      mfa.factors = [{ id: "f1", factor_type: "totp", status: "verified" }];
      mfa.challengeAndVerify.mockResolvedValueOnce({ error: { code: "mfa_verification_failed" } });
      renderAt("/login");
      await screen.findByLabelText(/código de seguridad/i);
      expect(screen.queryByRole("button", { name: /configurar|qr nuevo/i })).toBeNull();
      typeCode("000000");
      expect(await screen.findByRole("alert")).toHaveTextContent(/no es correcto/i);
      expect(screen.queryByText("ADMIN_DASHBOARD")).toBeNull();
    });

    it("stays out when the database does not accept the session", async () => {
      mfa.factors = [{ id: "f1", factor_type: "totp", status: "verified" }];
      renderAt("/login");
      await screen.findByLabelText(/código de seguridad/i);
      typeCode("123456");
      expect(await screen.findByRole("alert")).toHaveTextContent(/no pudimos habilitar/i);
      expect(screen.queryByText("ADMIN_DASHBOARD")).toBeNull();
    });

    it("does not offer setup when the factors cannot be read", async () => {
      mfa.listError = { message: "network" };
      renderAt("/login");
      expect(await screen.findByRole("button", { name: /reintentar/i })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /configurar/i })).toBeNull();
    });

    it("keeps the QR when coming back from the authenticator app, and resumes after a reload", async () => {
      const first = renderAt("/login");
      fireEvent.click(await screen.findByRole("button", { name: /configurar ahora/i }));
      await screen.findByAltText(/código qr/i);

      await act(async () => {
        mockState.authCallback?.("TOKEN_REFRESHED", mockState.session);
        mockState.authCallback?.("SIGNED_IN", mockState.session);
        await new Promise((r) => setTimeout(r, 10));
      });
      expect(screen.getByAltText(/código qr/i)).toBeInTheDocument();

      first.unmount();
      renderAt("/login");
      expect(await screen.findByText(/ya empezaste la configuración/i)).toBeInTheDocument();
      expect(mfa.enroll).toHaveBeenCalledTimes(1);
    });
  });

  it("authenticated admin with MFA opens /login: redirects to /admin", async () => {
    mockState.session = makeSession();
    mockState.profile = makeProfile();
    mockState.roles = { data: [{ role: "admin" }], error: null };
    mockState.adminMfaVerified = true;

    renderAt("/login");

    expect(await screen.findByText("ADMIN_DASHBOARD")).toBeInTheDocument();
  });

  it("authenticated productor opens /login: redirects to /productor", async () => {
    mockState.session = makeSession();
    mockState.profile = makeProfile();
    mockState.roles = { data: [{ role: "productor" }], error: null };

    renderAt("/login");

    expect(await screen.findByText("PRODUCTOR_DASHBOARD")).toBeInTheDocument();
  });

  it("authenticated pending applicant: redirects to pending screen", async () => {
    mockState.session = makeSession();
    mockState.profile = makeProfile({ account_status: "pending" });
    mockState.roles = { data: [], error: null };
    mockState.application = {
      id: "app-1",
      email: "test@example.com",
      full_name: "Test User",
      status: "pending",
      created_at: new Date().toISOString(),
      approved_at: null,
    };

    renderAt("/login");

    expect(await screen.findByText("PENDING_SCREEN")).toBeInTheDocument();
  });

  it("failed role query: loading finishes and an error state appears", async () => {
    mockState.session = makeSession();
    mockState.profile = makeProfile();
    mockState.roles = { data: null, error: { message: "permission denied for table user_roles" } };

    renderAt("/login");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/no pudimos verificar el acceso/i);
    expect(screen.getByPlaceholderText("tu@email.com")).toBeInTheDocument();
  });
});
