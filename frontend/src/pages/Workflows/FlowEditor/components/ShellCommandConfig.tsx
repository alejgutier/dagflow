import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ListOrdered, ShieldCheck, Terminal } from "lucide-react";

import { SystemApi } from "../../../../lib/api";
import { checkShellCommands, SHELL_MAX_TOTAL_LENGTH } from "../nodeConfig/shellCommands";

type Translate = (es: string, en: string) => string;

interface ShellCommandConfigProps {
  config: Record<string, unknown>;
  setCfg: (key: string, value: unknown) => void;
  tr: Translate;
}

export function ShellCommandConfig({ config, setCfg, tr }: ShellCommandConfigProps) {
  const command = String(config.command ?? "");
  const cwd = String(config.cwd ?? "");
  const policy = useQuery({
    queryKey: ["system-info"],
    queryFn: SystemApi.info,
    staleTime: 60_000,
  });
  const rawPolicyCommands = policy.data?.shell_allowed_commands;
  const policyAvailable = Array.isArray(rawPolicyCommands);
  const policyCommands = policyAvailable
    ? rawPolicyCommands.filter((item): item is string => typeof item === "string")
    : [];
  const awsSsoAvailable = policyCommands.some((item) => item.toLowerCase().replace(/\.exe$/, "") === "aws");
  const check = checkShellCommands(command, policyCommands);
  const ready = check.steps.length > 0 && check.errors.length === 0 && policyAvailable && policy.data?.shell_commands_enabled === true;
  const maxSteps = policy.data?.shell_max_steps || 25;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-800 bg-slate-950 text-slate-100 shadow-inner">
        <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900 px-3 py-2">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
            <Terminal className="h-4 w-4 text-cyan-300" />
            {tr("Terminal del nodo", "Node terminal")}
          </div>
          <span
            className={
              "rounded-md border px-2 py-0.5 text-[11px] font-semibold " +
              (ready
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                : "border-amber-500/40 bg-amber-500/10 text-amber-200")
            }
          >
            {ready
              ? tr(`${check.steps.length} paso(s) listo(s)`, `${check.steps.length} step(s) ready`)
              : tr(`${check.errors.length || 1} ajuste(s) pendiente(s)`, `${check.errors.length || 1} pending adjustment(s)`)}
          </span>
        </div>
        <div className="space-y-3 p-3">
          <textarea
            className="min-h-[170px] w-full resize-y rounded-lg border border-slate-800 bg-[#020617] px-3 py-3 font-mono text-sm leading-6 text-slate-100 outline-none transition focus:border-cyan-400/70 focus:ring-2 focus:ring-cyan-400/15"
            value={command}
            onChange={(event) => setCfg("command", event.target.value)}
            placeholder={"pwd\ndir /b\nwhoami"}
            spellCheck={false}
            maxLength={SHELL_MAX_TOTAL_LENGTH}
            aria-label={tr("Sentencias de terminal", "Terminal statements")}
          />
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 text-cyan-200">
              <ShieldCheck className="h-3 w-3" />
              {tr("sin intérprete de shell", "no shell interpreter")}
            </span>
            <span className="rounded-md border border-slate-800 bg-slate-900 px-2 py-1">
              {check.steps.length}/{maxSteps} {tr("pasos", "steps")}
            </span>
            <span className="rounded-md border border-slate-800 bg-slate-900 px-2 py-1">
              {cwd.trim() ? tr("carpeta personalizada", "custom directory") : tr("workspace protegido", "protected workspace")}
            </span>
          </div>
          {check.steps.length > 0 && (
            <div className="max-h-36 space-y-1 overflow-auto rounded-lg border border-slate-800 bg-slate-900/70 p-2">
              {check.steps.map((step, index) => (
                <div key={`${step.lineNumber}:${step.text}`} className="flex min-w-0 items-center gap-2 font-mono text-[11px] text-slate-300">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-slate-800 text-[10px] text-cyan-300">
                    {index + 1}
                  </span>
                  <span className="truncate">$ {step.text}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {policy.data?.shell_commands_enabled === false && (
        <div className="flex gap-3 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-sm text-rose-700 dark:text-rose-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{tr("Shell está deshabilitado por la política de este equipo.", "Shell is disabled by this computer's policy.")}</span>
        </div>
      )}

      {(policy.isError || (policy.data && !policyAvailable)) && (
        <div className="flex gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{tr("No se pudo verificar la lista de comandos autorizados. Actualiza la configuración e inténtalo de nuevo.", "The list of authorized commands could not be verified. Refresh the configuration and try again.")}</span>
        </div>
      )}

      {check.errors.length > 0 && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
            <AlertTriangle className="h-4 w-4" />
            {tr("Corrige antes de ejecutar", "Fix before running")}
          </div>
          <ul className="mt-2 space-y-1 text-xs leading-5 text-amber-800 dark:text-amber-100">
            {check.errors.map((error) => <li key={error}>• {error}</li>)}
          </ul>
        </div>
      )}

      <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
          <ShieldCheck className="h-4 w-4" />
          {tr("Ejecución protegida", "Protected execution")}
        </div>
        <div className="mt-2 grid gap-2 text-xs leading-5 text-ink-secondary sm:grid-cols-2">
          <div className="flex gap-2"><ListOrdered className="mt-0.5 h-3.5 w-3.5 shrink-0" />{tr("Una sentencia por línea; se ejecutan en orden. cd cambia la carpeta de las líneas siguientes.", "One statement per line; they run in order. cd changes the directory for subsequent lines.")}</div>
          <div className="flex gap-2"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />{tr("No se aceptan scripts, shells, pipes, redirecciones, descargas ni comandos destructivos.", "Scripts, shells, pipes, redirects, downloads, and destructive commands are not accepted.")}</div>
        </div>
        {policyCommands.length > 0 ? (
          <div className="mt-3">
            <div className="text-[11px] font-semibold text-ink-secondary">{tr("Comandos autorizados en este equipo", "Commands authorized on this computer")}</div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {policyCommands.map((item) => <span key={item} className="rounded-md border border-line bg-bg-panel px-2 py-1 font-mono text-[11px] text-ink-primary">{item}</span>)}
            </div>
          </div>
        ) : null}
        {awsSsoAvailable && (
          <div className="mt-3 rounded-lg border border-cyan-400/25 bg-cyan-500/5 px-3 py-2 text-xs leading-5 text-ink-secondary">
            <span className="font-semibold text-ink-primary">AWS SSO:</span>{" "}
            {tr("puedes autenticar cualquier perfil configurado con", "you can authenticate any configured profile with")}{" "}
            <code>aws sso login --profile mi-perfil</code>. {tr("No se habilitan operaciones sobre recursos AWS.", "AWS resource operations remain disabled.")}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-line bg-bg-panel p-3">
        <label className="label">{tr("Directorio de ejecución", "Working directory")}</label>
        <input
          className="input-mono mt-1"
          value={cwd}
          onChange={(event) => setCfg("cwd", event.target.value)}
          placeholder={tr("Vacío = workspace del backend", "Empty = backend workspace")}
        />
        <div className="helper">
          {tr(
            "Esta es la carpeta inicial. También puedes usar cd o cd /d en las sentencias; la ruta debe estar dentro de las ubicaciones aprobadas por Dagflow.",
            "This is the starting directory. You can also use cd or cd /d in the statements; the path must remain inside Dagflow's approved locations.",
          )}
        </div>
      </div>
    </div>
  );
}
