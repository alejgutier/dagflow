import { T, useTr } from "../../lib/i18n";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { UserPlus, Zap } from "lucide-react";
import { apiErrorMessage, AuthApi } from "../../lib/api";
import { ThemeToggle } from "../../components/ThemeToggle";

export function RegisterPage() {
  const tr = useTr();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await AuthApi.register({
        username: username.trim(),
        password,
        full_name: fullName.trim() || null,
      });
      navigate("/", { replace: true });
    } catch (err: any) {
      setError(apiErrorMessage(err, "No se pudo crear la cuenta"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="relative flex min-h-screen items-center justify-center bg-bg-base px-4 py-10"
      style={{
        backgroundImage:
          "radial-gradient(circle at 80% 0%, rgba(99,102,241,0.10) 0%, transparent 40%), radial-gradient(circle at 20% 100%, rgba(6,182,212,0.08) 0%, transparent 40%)",
      }}
    >
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>

      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-center gap-2.5">
          <div
            className="flex h-10 w-10 items-center justify-center rounded-lg text-white shadow-glow"
            style={{ background: "linear-gradient(135deg, #6366f1, #4338ca)" }}
          >
            <Zap className="h-5 w-5" />
          </div>
          <span className="text-2xl font-bold tracking-tight text-ink-primary">
            Dagflow
          </span>
        </div>

        <div className="card p-7">
          <h1 className="text-xl font-semibold text-ink-primary">
            <T es={"Crear administrador inicial"} en={"Create initial administrator"} />
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            <T es={"Solo está disponible cuando todavía no existen usuarios. Después, los usuarios se crean desde Admin → Usuarios."} en={"It is only available when there are no users yet. Users are then created from Admin → Users."} />
          </p>

          <form onSubmit={onSubmit} className="mt-6 space-y-4">
            <div>
              <label className="label"><T es={"Nombre completo"} en={"Full name"} /></label>
              <input
                className="input mt-1.5"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder={tr("Opcional", "Optional")}
              />
            </div>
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
              <p className="helper"><T es={"Mínimo 6 caracteres."} en={"Minimum 6 characters."} /></p>
            </div>

            {error && (
              <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-600 dark:text-rose-300">
                {error}
              </div>
            )}

            <button className="btn-primary w-full" disabled={submitting}>
              <UserPlus className="h-4 w-4" />
              {submitting ? "Creando..." : tr("Crear administrador", "Create administrator")}
            </button>
          </form>
        </div>

        <p className="mt-5 text-center text-sm text-ink-secondary">
          <T es={"¿Ya tienes cuenta?"} en={"Do you already have an account?"} />{" "}
          <Link
            to="/login"
            className="font-medium text-brand-600 transition-colors hover:text-brand-500 dark:text-brand-400 dark:hover:text-brand-300"
          >
            <T es={"Iniciar sesión"} en={"Sign in"} />
          </Link>
        </p>
      </div>
    </div>
  );
}
