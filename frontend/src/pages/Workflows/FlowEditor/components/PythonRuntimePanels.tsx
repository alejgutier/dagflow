import { T } from "../../../../lib/i18n";
import type { RefObject } from "react";
import { Download, ListChecks, Loader2, RefreshCw, Search, Terminal } from "lucide-react";

import type { PythonPackageInstallResult, PythonPackageListResult } from "../../../../lib/types";

export type PythonTerminalLineTone = "command" | "system" | "stdout" | "stderr" | "muted" | "success" | "warning";

export interface PythonTerminalLine {
  id: string;
  text: string;
  tone: PythonTerminalLineTone;
}

type Tr = (es: string, en: string) => string;

interface PythonTerminalPanelProps {
  className: string;
  bodyClassName: string;
  scriptLabel: string;
  statusTone: string;
  status: string;
  runLabel: string;
  runDescription: string;
  running: boolean;
  lines: PythonTerminalLine[];
  scrollRef: RefObject<HTMLDivElement>;
  tr: Tr;
}

interface PythonPackagesPanelProps {
  className?: string;
  packageSpecs: string[];
  packageText: string;
  upgrade: boolean;
  installResult: PythonPackageInstallResult | null;
  installError: string | null;
  listResult: PythonPackageListResult | null;
  listError: string | null;
  listPending: boolean;
  installPending: boolean;
  packageSearch: string;
  filteredInstalledPackages: PythonPackageListResult["packages"];
  onPackageTextChange: (value: string) => void;
  onUpgradeChange: (value: boolean) => void;
  onPackageSearchChange: (value: string) => void;
  onListPackages: () => void;
  onInstallPackages: () => void;
  tr: Tr;
}

function pythonTerminalLineClass(tone: PythonTerminalLineTone) {
  return tone === "stderr"
    ? "text-rose-300"
    : tone === "stdout"
      ? "text-slate-100"
      : tone === "success"
        ? "text-emerald-300"
        : tone === "warning"
          ? "text-amber-300"
          : tone === "command"
            ? "text-slate-300"
            : tone === "system"
              ? "text-sky-200"
              : "text-slate-500";
}

export function PythonTerminalPanel({
  className,
  bodyClassName,
  scriptLabel,
  statusTone,
  status,
  runLabel,
  runDescription,
  running,
  lines,
  scrollRef,
  tr,
}: PythonTerminalPanelProps) {
  const visibleLines = lines.length > 800 ? lines.slice(-800) : lines;
  const omittedLines = lines.length - visibleLines.length;
  return (
    <div className={`${className} overflow-hidden rounded-lg border border-slate-800 bg-slate-950 shadow-inner`}>
      <div className="flex min-h-12 items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/95 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-amber-300/35 bg-amber-300/10 shadow-[0_0_18px_rgba(245,158,11,0.25)]">
            <img src="/dagflow-fox-head.png" alt="" className="h-5 w-5 object-contain" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-sm font-semibold text-amber-100">Dagflow</span>
              <span className="font-mono text-[11px] uppercase text-slate-500">
                <T es={"Tiempo de ejecución de Python"} en={"Python runtime"} />
              </span>
            </div>
            <div className="truncate font-mono text-[11px] text-slate-400">{scriptLabel}</div>
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className={`font-mono text-[11px] font-bold ${statusTone}`}>{status}</div>
          <div className="font-mono text-[10px] text-slate-500">{runLabel}</div>
        </div>
      </div>
      <div
        ref={scrollRef}
        className={`${bodyClassName} overflow-auto p-4 font-mono text-xs leading-6`}
      >
        <div className="mb-4 rounded-lg border border-slate-800 bg-slate-900/70 p-3 font-sans">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold uppercase text-amber-200">
                {runLabel}
              </div>
              <div className="mt-1 text-sm text-slate-200">{runDescription}</div>
            </div>
            {running && (
              <span className="rounded-full border border-sky-300/40 bg-sky-400/10 px-2.5 py-1 text-xs font-semibold text-sky-200">
                <span className="mr-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-sky-300" />
                {tr("Ejecutando...", "Running...")}
              </span>
            )}
          </div>
        </div>
        {omittedLines > 0 && (
          <div className="mb-2 text-slate-500">
            {tr(
              `${omittedLines} líneas anteriores omitidas para mantener la consola fluida.`,
              `${omittedLines} earlier lines hidden to keep the console responsive.`,
            )}
          </div>
        )}
        {visibleLines.map((line) => (
          <div
            key={line.id}
            className={`whitespace-pre-wrap break-words ${pythonTerminalLineClass(line.tone)}`}
          >
            {line.text || " "}
          </div>
        ))}
      </div>
    </div>
  );
}

export function PythonPackagesPanel({
  className = "",
  packageSpecs,
  packageText,
  upgrade,
  installResult,
  installError,
  listResult,
  listError,
  listPending,
  installPending,
  packageSearch,
  filteredInstalledPackages,
  onPackageTextChange,
  onUpgradeChange,
  onPackageSearchChange,
  onListPackages,
  onInstallPackages,
  tr,
}: PythonPackagesPanelProps) {
  return (
    <div className={`${className} rounded-lg border border-line bg-bg-panel p-4`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <div className="rounded-lg border border-emerald-300/50 bg-emerald-500/10 p-2 text-emerald-600 dark:text-emerald-200">
              <Terminal className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-semibold text-ink-primary">
                {tr("pip install", "pip install")}
              </div>
              <div className="text-xs text-ink-muted">
                {tr(
                  "Dagflow ya incluye pandas, polars y numpy. Agrega solo librerías extra para este runtime local.",
                  "Dagflow already includes pandas, polars, and numpy. Add only extra libraries for this local runtime.",
                )}
              </div>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {["pandas", "polars", "numpy"].map((name) => (
              <span
                key={name}
                className="rounded-md border border-emerald-300/45 bg-emerald-500/10 px-2 py-1 font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-200"
              >
                {name}
              </span>
            ))}
            {packageSpecs.map((name) => (
              <span
                key={name}
                className="rounded-md border border-sky-300/45 bg-sky-500/10 px-2 py-1 font-mono text-[11px] font-bold text-sky-700 dark:text-sky-200"
              >
                {name}
              </span>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-secondary"
            disabled={listPending}
            onClick={onListPackages}
            title={tr("Lista las librerías instaladas en este ambiente.", "List libraries installed in this environment.")}
          >
            {listPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ListChecks className="h-4 w-4" />}
            {tr("Ver instaladas", "Installed")}
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={packageSpecs.length === 0 || installPending}
            onClick={onInstallPackages}
            title={tr("Instala en el mismo Python que ejecuta Dagflow.", "Install into the same Python runtime that runs Dagflow.")}
          >
            {installPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            {installPending ? tr("Instalando...", "Installing...") : tr("Instalar", "Install")}
          </button>
        </div>
      </div>
      <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_190px]">
        <div>
          <label className="label text-[11px]">{tr("Librerías adicionales", "Additional libraries")}</label>
          <textarea
            className="input-mono mt-1 min-h-[120px] resize-y"
            value={packageText}
            onChange={(event) => onPackageTextChange(event.target.value)}
            placeholder={"openpyxl\nscikit-learn==1.3.2\npyarrow"}
            spellCheck={false}
          />
          <div className="helper">
            {tr(
              "Usa un paquete por línea. Evita rutas locales o URLs para mantener instalaciones reproducibles.",
              "Use one package per line. Avoid local paths or URLs to keep installs reproducible.",
            )}
          </div>
        </div>
        <label className="flex h-fit items-start gap-2 rounded-lg border border-line bg-bg-input px-3 py-3 text-sm text-ink-secondary">
          <input
            type="checkbox"
            checked={upgrade}
            onChange={(event) => onUpgradeChange(event.target.checked)}
          />
          <span>
            <span className="block font-semibold text-ink-primary">{tr("Actualizar si existe", "Upgrade if installed")}</span>
            <span className="mt-1 block text-xs text-ink-muted">
              {tr("Equivale a pip install --upgrade.", "Equivalent to pip install --upgrade.")}
            </span>
          </span>
        </label>
      </div>
      {(installError || installResult) && (
        <div
          className={
            "mt-3 rounded-lg border px-3 py-2 text-xs " +
            (installResult?.ok
              ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
              : "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200")
          }
        >
          <div className="font-semibold">
            {installResult?.ok ? tr("Librerías instaladas correctamente.", "Libraries installed successfully.") : installError}
          </div>
          {installResult?.output && (
            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-bg-input p-2 font-mono text-[11px] text-ink-secondary">
              {installResult.output}
            </pre>
          )}
        </div>
      )}
      {(listResult || listError || listPending) && (
        <div className="mt-4 rounded-lg border border-line bg-bg-input/80 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-ink-primary">
                {tr("Librerías instaladas", "Installed libraries")}
              </div>
              <div className="text-xs text-ink-muted">
                {listResult
                  ? tr(
                      `${listResult.packages.length} paquete(s) en este ambiente Python.`,
                      `${listResult.packages.length} package(s) in this Python environment.`,
                    )
                  : tr("Leyendo pip list del ambiente local.", "Reading pip list from the local environment.")}
              </div>
            </div>
            <button
              type="button"
              className="btn-secondary"
              disabled={listPending}
              onClick={onListPackages}
            >
              {listPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              {tr("Actualizar", "Refresh")}
            </button>
          </div>
          {listError && (
            <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              {listError}
            </div>
          )}
          {listResult && (
            <>
              <div className="relative mt-3">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                <input
                  className="input pl-9"
                  value={packageSearch}
                  onChange={(event) => onPackageSearchChange(event.target.value)}
                  placeholder={tr("Buscar paquete instalado...", "Search installed package...")}
                />
              </div>
              <div className="mt-3 max-h-56 overflow-auto rounded-lg border border-line bg-bg-panel">
                {filteredInstalledPackages.length === 0 ? (
                  <div className="px-3 py-4 text-sm text-ink-muted">
                    {tr("No hay librerías que coincidan con la búsqueda.", "No libraries match the search.")}
                  </div>
                ) : (
                  filteredInstalledPackages.map((packageInfo) => (
                    <div
                      key={`${packageInfo.name}:${packageInfo.version}`}
                      className="flex items-center justify-between gap-3 border-b border-line px-3 py-2 last:border-b-0"
                    >
                      <span className="min-w-0 truncate font-mono text-xs font-semibold text-ink-primary">
                        {packageInfo.name}
                      </span>
                      <span className="shrink-0 rounded-md border border-sky-300/45 bg-sky-500/10 px-2 py-1 font-mono text-[11px] text-sky-700 dark:text-sky-200">
                        {packageInfo.version || "-"}
                      </span>
                    </div>
                  ))
                )}
              </div>
              {listResult.packages.length > filteredInstalledPackages.length && (
                <div className="mt-2 text-xs text-ink-muted">
                  {packageSearch.trim()
                    ? tr("Mostrando máximo 80 coincidencias.", "Showing up to 80 matches.")
                    : tr("Mostrando las primeras 80 librerías. Usa el buscador para filtrar.", "Showing the first 80 libraries. Use search to filter.")}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
