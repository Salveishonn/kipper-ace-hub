import { useCallback, useEffect, useState } from "react";
import { Loader2, ShieldCheck } from "lucide-react";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Button } from "@/components/ui/button";
import {
  getAdminMfaFactors,
  startAdminMfaEnrollment,
  type AdminMfaEnrollment,
  type AdminMfaResult,
} from "@/lib/adminMfa";

type AdminMfaStepProps = {
  onVerify: (factorId: string, code: string) => Promise<AdminMfaResult>;
  onSignOut: () => Promise<void>;
};

type Step =
  | { name: "loading" }
  | { name: "error" }
  | { name: "challenge"; factorId: string }
  | { name: "intro" }
  /** Setup started before a reload: the key is in the app, only the code is missing. */
  | { name: "resume"; factorId: string }
  | { name: "scan"; enrollment: AdminMfaEnrollment };

export function AdminMfaStep({ onVerify, onSignOut }: AdminMfaStepProps) {
  const [step, setStep] = useState<Step>({ name: "loading" });
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState(false);

  const load = useCallback(async () => {
    setStep({ name: "loading" });
    try {
      const { verifiedId, pendingId } = await getAdminMfaFactors();
      if (verifiedId) setStep({ name: "challenge", factorId: verifiedId });
      else if (pendingId) setStep({ name: "resume", factorId: pendingId });
      else setStep({ name: "intro" });
    } catch {
      // Never fall back to setup: the account may already have a factor.
      setStep({ name: "error" });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const start = async () => {
    setStarting(true);
    setStartError(false);
    try {
      setStep({ name: "scan", enrollment: await startAdminMfaEnrollment() });
    } catch {
      setStartError(true);
    } finally {
      setStarting(false);
    }
  };

  const startErrorText = startError && (
    <p role="alert" className="text-sm text-destructive">
      No pudimos iniciar la configuración. Probá de nuevo.
    </p>
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <ShieldCheck size={22} className="text-primary" aria-hidden />
        <h1 className="text-3xl font-bold text-foreground">Verificá tu identidad</h1>
      </div>

      {step.name === "loading" && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 size={16} className="animate-spin" aria-hidden />
          Cargando...
        </div>
      )}

      {step.name === "error" && (
        <div className="space-y-4">
          <p role="alert" className="text-sm text-destructive">
            No pudimos cargar la verificación en dos pasos. Revisá tu conexión.
          </p>
          <Button type="button" onClick={() => void load()}>
            Reintentar
          </Button>
        </div>
      )}

      {step.name === "challenge" && (
        <>
          <p className="text-muted-foreground">
            Abrí tu app de autenticación e ingresá el código de 6 dígitos de Kipper.
          </p>
          <CodeForm
            factorId={step.factorId}
            submitLabel="Ingresar a administración"
            onVerify={onVerify}
          />
          <p className="text-sm text-muted-foreground">
            ¿Perdiste el celular? Pedile a quien administra el sistema que restablezca tu verificación.
          </p>
        </>
      )}

      {step.name === "intro" && (
        <div className="space-y-4">
          <p className="text-muted-foreground">
            Las cuentas de administración usan verificación en dos pasos: además de la contraseña,
            vas a ingresar un código que genera tu celular.
          </p>
          <p className="text-sm text-muted-foreground">
            Necesitás una app como Google Authenticator, Microsoft Authenticator o 1Password.
          </p>
          {startErrorText}
          <Button type="button" className="w-full" onClick={() => void start()} disabled={starting}>
            {starting && <Loader2 size={16} className="mr-2 animate-spin" aria-hidden />}
            Configurar ahora
          </Button>
        </div>
      )}

      {step.name === "resume" && (
        <>
          <p className="text-muted-foreground">
            Ya empezaste la configuración. Si agregaste Kipper a tu app de autenticación, ingresá el
            código de 6 dígitos que te muestra.
          </p>
          <CodeForm factorId={step.factorId} submitLabel="Activar e ingresar" onVerify={onVerify} />
          {startErrorText}
          <Button type="button" variant="outline" onClick={() => void start()} disabled={starting}>
            {starting && <Loader2 size={16} className="mr-2 animate-spin" aria-hidden />}
            Generar un código QR nuevo
          </Button>
        </>
      )}

      {step.name === "scan" && (
        <>
          <p className="text-muted-foreground">
            Escaneá este QR con tu app de autenticación y después ingresá los 6 dígitos que te muestra.
          </p>
          <img
            src={step.enrollment.qr}
            alt="Código QR para tu app de autenticación"
            className="mx-auto h-48 w-48 rounded bg-white p-2"
          />
          <div className="space-y-2 text-sm text-muted-foreground">
            <p>
              ¿Estás en el celular?{" "}
              <a href={step.enrollment.uri} className="text-primary font-medium underline">
                Abrir en la app
              </a>{" "}
              o cargá esta clave a mano:
            </p>
            <code className="block select-all break-all text-foreground">{step.enrollment.secret}</code>
            <p>No compartas esta clave: con ella se generan tus códigos.</p>
          </div>
          <CodeForm
            factorId={step.enrollment.factorId}
            submitLabel="Activar e ingresar"
            onVerify={onVerify}
          />
        </>
      )}

      <Button
        type="button"
        variant="ghost"
        className="justify-start px-0"
        onClick={() => void onSignOut()}
      >
        Cerrar sesión
      </Button>
    </div>
  );
}

function CodeForm({
  factorId,
  submitLabel,
  onVerify,
}: {
  factorId: string;
  submitLabel: string;
  onVerify: AdminMfaStepProps["onVerify"];
}) {
  const [code, setCode] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleVerify = async (value: string) => {
    if (value.length !== 6 || verifying) return;
    setVerifying(true);
    setError(null);
    const result = await onVerify(factorId, value);
    // On success the login page navigates away.
    if (result.ok) return;
    setError(result.error ?? "No pudimos verificar el código.");
    setCode("");
    setVerifying(false);
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void handleVerify(code);
      }}
      className="space-y-5"
    >
      <div>
        <label htmlFor="admin-mfa-code" className="block text-sm font-medium text-foreground mb-3">
          Código de seguridad
        </label>
        <InputOTP
          id="admin-mfa-code"
          maxLength={6}
          value={code}
          onChange={setCode}
          onComplete={(value) => void handleVerify(value)}
          disabled={verifying}
          autoFocus
        >
          <InputOTPGroup>
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <InputOTPSlot key={i} index={i} />
            ))}
          </InputOTPGroup>
        </InputOTP>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={verifying || code.length !== 6}
        className="btn-hero w-full flex items-center justify-center gap-2"
      >
        {verifying ? (
          <>
            <Loader2 size={18} className="animate-spin" aria-hidden />
            Verificando...
          </>
        ) : (
          submitLabel
        )}
      </button>
    </form>
  );
}
