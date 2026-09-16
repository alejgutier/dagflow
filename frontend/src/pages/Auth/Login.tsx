import { T } from "../../lib/i18n";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Building2, LogIn } from "lucide-react";
import { apiErrorMessage, AuthApi } from "../../lib/api";
import { CircuitBolt } from "../../components/CircuitBolt";
import { ThemeToggle } from "../../components/ThemeToggle";

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? "/";

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [ssoEnabled, setSsoEnabled] = useState(false);
  const [ssoLoading, setSsoLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    AuthApi.ssoConfig()
      .then((config) => setSsoEnabled(config.enabled))
      .catch(() => setSsoEnabled(false));
  }, []);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await AuthApi.login({ username: username.trim(), password });
      navigate(from, { replace: true });
    } catch (err: any) {
      setError(apiErrorMessage(err, "No se pudo iniciar sesión"));
    } finally {
      setSubmitting(false);
    }
  };

  const startSso = async () => {
    setError(null);
    setSsoLoading(true);
    try {
      const response = await AuthApi.ssoStart(from);
      window.location.assign(response.authorization_url);
    } catch (err: any) {
      setError(apiErrorMessage(err, "No se pudo iniciar SSO corporativo"));
      setSsoLoading(false);
    }
  };

  return (
    <div
      className="relative flex min-h-screen items-center justify-center bg-bg-base px-4 py-10"
      style={{
        backgroundImage:
          "radial-gradient(circle at 20% 0%, rgb(var(--color-accent) / 0.10) 0%, transparent 38%), radial-gradient(circle at 80% 100%, rgba(14,116,144,0.08) 0%, transparent 42%)",
      }}
    >
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>

      <div className="w-full max-w-md">
        <div className="mb-6 flex flex-col items-center justify-center gap-3 text-center">
          <div className="flex h-20 w-20 items-center justify-center rounded-3xl border border-[#d39a5c]/40 bg-[#d39a5c]/10 shadow-[0_18px_34px_-22px_rgba(120,68,26,0.85)]">
            <CircuitBolt className="h-14 w-14 text-[#b87535] dark:text-[#f0b16a]" tone="copper" />
          </div>
          <div>
            <div className="text-3xl font-bold tracking-tight text-ink-primary">Dagflow</div>
            <div className="mt-1 text-sm font-medium text-ink-secondary"><T es={"Orquestación local de datos"} en={"Local data orchestration"} /></div>
          </div>
        </div>

        <div className="card p-7">
          <h1 className="text-xl font-semibold text-ink-primary">
            <T es={"Iniciar sesión"} en={"Sign in"} />
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            <T es={"Accede con tu cuenta para ver tus flujos."} en={"Log in with your account to see your flows."} />
          </p>

          {ssoEnabled && (
            <button
              type="button"
              className="btn-primary mt-6 w-full"
              onClick={startSso}
              disabled={ssoLoading}
            >
              <Building2 className="h-4 w-4" />
              {ssoLoading ? "Conectando..." : "Entrar con SSO corporativo"}
            </button>
          )}

          <form onSubmit={onSubmit} className={ssoEnabled ? "mt-5 space-y-4 border-t border-line pt-5" : "mt-6 space-y-4"}>
            <div>
              <label className="label"><T es={"Usuario de red"} en={"Network username"} /></label>
              <input
                className="input mt-1.5"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                autoFocus
                placeholder="amartinez"
              />
            </div>
            <div>
              <label className="label"><T es={"Contraseña"} en={"Password"} /></label>
              <input
                className="input mt-1.5"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
              />
            </div>

            {error && (
              <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-600 dark:text-rose-300">
                {error}
              </div>
            )}

            <button className="btn-primary w-full" disabled={submitting}>
              <LogIn className="h-4 w-4" />
              {submitting ? "Entrando..." : "Entrar"}
            </button>
          </form>
        </div>

        <p className="mt-5 text-center text-sm text-ink-secondary">
          <T es={"¿Necesitas acceso? Solicítalo al administrador de Dagflow."} en={"Do you need access? Request it from the Dagflow administrator."} />
        </p>
      </div>
    </div>
  );
}
