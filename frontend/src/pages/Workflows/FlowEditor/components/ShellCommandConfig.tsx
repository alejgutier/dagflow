import { NodeVariableCheck } from "./NodeDependencyCheck";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, FolderOpen, ListOrdered, ShieldCheck, Terminal, X } from "lucide-react";

import { ProjectsApi, SystemApi } from "../../../../lib/api";
import { checkShellCommands, shellBatchFiles, shellMode, SHELL_MAX_BATCH_FILES, SHELL_MAX_TOTAL_LENGTH } from "../nodeConfig/shellCommands";

type Translate = (es: string, en: string) => string;

interface ShellCommandConfigProps {
  config: Record<string, unknown>;
  setCfg: (key: string, value: unknown) => void;
  tr: Translate;
}

export function ShellCommandConfig(props: ShellCommandConfigProps) {
  const { config, setCfg, tr } = props;
  const mode = shellMode(config);
  return (
    <div className="space-y-4">
      <label className="block">
        <span className="label">{tr("Modo de ejecución", "Execution mode")}</span>
        <select className="input mt-1" value={mode} onChange={(event) => setCfg("shell_mode", event.target.value)}>
          <option value="protected">{tr("Comandos autorizados", "Approved commands")}</option>
          <option value="cmd">CMD (Windows)</option>
          <option value="powershell">PowerShell</option>
          <option value="bash">Bash (Linux / macOS)</option>
          <option value="batch">{tr("Archivos .bat (Windows)", ".bat files (Windows)")}</option>
        </select>
      </label>
      {mode === "protected" ? <ProtectedShellConfig {...props} /> : <InterpreterConfig {...props} />}
    </div>
  );
}

function InterpreterConfig({ config, setCfg, tr }: ShellCommandConfigProps) {
  const mode = shellMode(config);
  const files = shellBatchFiles(config);
  const policy = useQuery({ queryKey: ["system-info"], queryFn: SystemApi.info, staleTime: 60_000 });
  const pick = useMutation({
    mutationFn: async () => {
      const selected = await ProjectsApi.pickFile(files[files.length - 1], ["bat"], true);
      if (selected.error) throw new Error(selected.error);
      const paths = selected.paths ?? (selected.path ? [selected.path] : []);
      if (paths.some((file) => !/\.bat$/i.test(file))) {
        throw new Error(tr("Selecciona únicamente archivos .bat.", "Select only .bat files."));
      }
      const merged = [...new Set([...files, ...paths])];
      if (merged.length > SHELL_MAX_BATCH_FILES) {
        throw new Error(tr("Se admiten hasta 25 archivos .bat.", "Up to 25 .bat files are supported."));
      }
      return merged;
    },
    onSuccess: (paths) => setCfg("batch_files", paths),
  });
  const moveFile = (index: number, direction: number) => {
    const next = [...files];
    [next[index], next[index + direction]] = [next[index + direction], next[index]];
    setCfg("batch_files", next);
  };
  const platform = policy.data?.platform?.toLowerCase();
  const requiresWindows = mode === "cmd" || mode === "batch";
  const wrongPlatform = platform && (requiresWindows ? platform !== "windows" : mode === "bash" && platform === "windows");

  return (
    <div className="space-y-3">
      {mode === "batch" ? (
        <div className="space-y-2">
          <button type="button" className="btn-secondary" disabled={pick.isPending} onClick={() => pick.mutate()}>
            <FolderOpen className="h-4 w-4" />
            {pick.isPending ? tr("Seleccionando…", "Selecting…") : tr("Examinar .bat", "Browse .bat files")}
          </button>
          {pick.error && <p role="alert" className="text-sm text-rose-600">{String(pick.error.message)}</p>}
          <ol className="space-y-1">
            {files.map((path, index) => (
              <li key={`${index}:${path}`} className="flex min-w-0 items-center gap-1 rounded-lg border border-line bg-bg-panel p-2">
                <span className="text-xs text-ink-muted">{index + 1}</span>
                <span title={path} className="min-w-0 flex-1 truncate font-mono text-xs">{path}</span>
                <button type="button" className="btn-icon" disabled={pick.isPending || index === 0}
                        aria-label={tr("Subir archivo", "Move file up")} onClick={() => moveFile(index, -1)}><ArrowUp className="h-4 w-4" /></button>
                <button type="button" className="btn-icon" disabled={pick.isPending || index === files.length - 1}
                        aria-label={tr("Bajar archivo", "Move file down")} onClick={() => moveFile(index, 1)}><ArrowDown className="h-4 w-4" /></button>
                <button type="button" className="btn-icon" disabled={pick.isPending}
                        aria-label={tr("Quitar archivo", "Remove file")} onClick={() => setCfg("batch_files", files.filter((_, i) => i !== index))}><X className="h-4 w-4" /></button>
              </li>
            ))}
          </ol>
          <p className="helper">{tr("Los archivos se ejecutan en este orden, cada uno desde su propia carpeta. Viajan con el flujo al exportar en ZIP.", "Files run in this order, each from its own folder. They are included in ZIP exports.")}</p>
        </div>
      ) : (
        <>
          <label className="block">
            <span className="label">{tr("Sentencias de terminal", "Terminal statements")}</span>
            <textarea className="input-mono mt-1 min-h-40 resize-y" spellCheck={false} maxLength={SHELL_MAX_TOTAL_LENGTH}
                      value={String(config.command ?? "")} onChange={(event) => setCfg("command", event.target.value)}
                      placeholder={mode === "powershell" ? "Get-Date" : mode === "cmd" ? "dir /b" : "pwd"} />
          </label>
          <p className="helper">
            {mode === "powershell" ? tr(
              'Usa python script.py, call "preparar.ps1" o call "preparar.bat" (Windows).',
              'Use python script.py, call "prepare.ps1", or call "prepare.bat" (Windows).',
            ) : mode === "cmd" ? tr(
              'Usa call "preparar.bat" para ejecutar el archivo y continuar con la línea siguiente, por ejemplo python script.py.',
              'Use call "prepare.bat" to run the file and continue with the next line, for example python script.py.',
            ) : tr('Usa python script.py o call "preparar.sh".', 'Use python script.py or call "prepare.sh".')}
            {" "}{tr(
              "Las herramientas instaladas se pueden invocar por su nombre, por ejemplo conda activate datos, dbt run o aws --version.",
              "Run installed tools by name, for example conda activate data, dbt run, or aws --version.",
            )}
          </p>
          <label className="block">
            <span className="label">{tr("Directorio de ejecución", "Working directory")}</span>
            <input className="input-mono mt-1" value={String(config.cwd ?? "")}
                   placeholder={tr("Vacío = workspace del backend", "Empty = backend workspace")}
                   onChange={(event) => setCfg("cwd", event.target.value)} />
          </label>
        </>
      )}
      {wrongPlatform && (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          {tr("Configura este nodo para ejecutarlo en un equipo compatible.", "Configure this node for a compatible execution host.")}
        </p>
      )}
      {policy.data?.shell_interpreters_enabled === false && (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          {tr("La ejecución con intérpretes está deshabilitada en este equipo.", "Interpreter execution is disabled on this host.")}
        </p>
      )}
    </div>
  );
}

function ProtectedShellConfig({ config, setCfg, tr }: ShellCommandConfigProps) {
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
            data-config-field="command" value={command}
            onChange={(event) => setCfg("command", event.target.value)}
            placeholder={"pwd\ndir /b\nwhoami"}
            spellCheck={false}
            maxLength={SHELL_MAX_TOTAL_LENGTH}
            aria-label={tr("Sentencias de terminal", "Terminal statements")}
          />
        <NodeVariableCheck value={command} />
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
        <p className="helper mt-2">{tr("Para ejecutar Python o scripts, elige el intérprete correspondiente en Modo de ejecución.", "To run Python or scripts, choose the corresponding interpreter under Execution mode.")}</p>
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
