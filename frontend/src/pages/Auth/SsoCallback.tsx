import { T } from "../../lib/i18n";
import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Building2, Loader2 } from "lucide-react";

import { ThemeToggle } from "../../components/ThemeToggle";
import { apiErrorMessage, AuthApi } from "../../lib/api";

export function SsoCallbackPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const code = params.get("code");
    const state = params.get("state");
    const entraError = params.get("error_description") || params.get("error");
    if (entraError) {
      setError(entraError);
      return;
    }
    if (!code || !state) {
      setError("Respuesta de SSO incompleta.");
      return;
    }
    AuthApi.ssoCallback({ code, state })
      .then((response) => navigate(response.return_to || "/", { replace: true }))
      .catch((err) => {
        setError(apiErrorMessage(err, "No se pudo completar el SSO corporativo."));
      });
  }, [navigate, params]);

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-bg-base px-4 py-10">
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>
      <div className="card w-full max-w-md p-7 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg bg-brand-500 text-white shadow-glow">
          {error ? <Building2 className="h-5 w-5" /> : <Loader2 className="h-5 w-5 animate-spin" />}
        </div>
        <h1 className="mt-4 text-xl font-semibold text-ink-primary">
          {error ? "SSO no completado" : "Validando SSO corporativo"}
        </h1>
        <p className="mt-2 text-sm text-ink-secondary">
          {error ?? "Estamos verificando tu identidad con Microsoft Entra ID."}
        </p>
        {error && (
          <button className="btn-secondary mt-5 w-full" onClick={() => navigate("/login", { replace: true })}>
            <T es={"Volver al inicio de sesión"} en={"Return to login"} />
          </button>
        )}
      </div>
    </div>
  );
}
