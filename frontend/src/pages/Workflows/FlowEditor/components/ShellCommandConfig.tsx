import { Terminal } from "lucide-react";

type Translate = (es: string, en: string) => string;

interface ShellCommandConfigProps {
  config: Record<string, unknown>;
  setCfg: (key: string, value: unknown) => void;
  tr: Translate;
}

export function ShellCommandConfig({ config, setCfg, tr }: ShellCommandConfigProps) {
  const command = String(config.command ?? "");
  const cwd = String(config.cwd ?? "").trim();
  const firstLine = command.trim().split(/\r?\n/)[0] ?? "";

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
              (command.trim()
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                : "border-amber-500/40 bg-amber-500/10 text-amber-200")
            }
          >
            {command.trim() ? tr("Comando listo", "Command ready") : tr("Comando pendiente", "Command pending")}
          </span>
        </div>
        <div className="space-y-3 p-3">
          <textarea
            className="min-h-[170px] w-full resize-y rounded-lg border border-slate-800 bg-[#020617] px-3 py-3 font-mono text-sm leading-6 text-slate-100 outline-none transition focus:border-cyan-400/70 focus:ring-2 focus:ring-cyan-400/15"
            value={command}
            onChange={(event) => setCfg("command", event.target.value)}
            placeholder={'echo "hola"\\npython scripts/job.py --fecha $fechahoy'}
            spellCheck={false}
          />
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
            <span className="rounded-md border border-slate-800 bg-slate-900 px-2 py-1 font-mono">
              sh
            </span>
            <span className="rounded-md border border-slate-800 bg-slate-900 px-2 py-1">
              {cwd ? tr("cwd personalizado", "custom cwd") : tr("cwd del workspace", "workspace cwd")}
            </span>
            {firstLine && (
              <span className="min-w-0 truncate rounded-md border border-slate-800 bg-slate-900 px-2 py-1 font-mono">
                $ {firstLine}
              </span>
            )}
          </div>
        </div>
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
            "Déjalo vacío salvo que este comando deba ejecutarse desde una carpeta específica.",
            "Leave it empty unless this command must run from a specific folder.",
          )}
        </div>
      </div>
    </div>
  );
}
