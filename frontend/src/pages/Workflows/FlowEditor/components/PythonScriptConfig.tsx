import { T, useTr } from "../../../../lib/i18n";
import { type Dispatch, type ReactNode, type SetStateAction } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowRight, ArrowUp, Braces, Database, FolderOpen, Loader2, Minimize2, Plus, RefreshCw, X } from "lucide-react";

import type { NodeFormState } from "../NodeConfigModal";
import { etlNodeIdFromPath, etlOutputToken } from "../nodeConfig/etlConfig";
import type { EtlDatasetOption } from "../nodeConfig/types";
import { PythonCodeEditor } from "./CodeEditors";

type Translate = (es: string, en: string) => string;
type PythonScriptPane = "editor" | "terminal" | "packages";

interface MutationLike {
  isPending: boolean;
  mutate: (payload?: any) => void;
}

interface PythonScriptConfigProps {
  state: NodeFormState;
  tr: Translate;
  workflowParameters: Record<string, unknown>;
  etlInputOptions: EtlDatasetOption[];
  setCfg: (key: string, value: unknown) => void;
  pythonScriptItems: any[];
  dirtyPythonScriptCount: number;
  scriptPickError: string | null;
  pythonScriptEditors: Record<string, any>;
  activePythonScript: any | null;
  activePythonScriptEditor: any | null;
  activePythonScriptDirty: boolean;
  activePythonScriptNeedsFirstSave: boolean;
  pythonScriptPane: PythonScriptPane;
  pythonScriptFullscreen: boolean;
  setPythonScriptPane: Dispatch<SetStateAction<PythonScriptPane>>;
  setPythonScriptSplitView: Dispatch<SetStateAction<boolean>>;
  setActivePythonScriptId: (id: string) => void;
  updatePythonScriptItem: (id: string, patch: any) => void;
  patchPythonScriptEditor: (id: string, updater: (current: any) => any) => void;
  movePythonScriptItem: (id: string, offset: -1 | 1) => void;
  removePythonScriptItem: (id: string) => void;
  addPythonScriptDraft: () => void;
  pickPythonScript: MutationLike;
  loadPythonScriptFile: MutationLike;
  renderPythonPackagesPanel: (minHeightClass: string) => ReactNode;
  renderPythonTerminalPanel: (minHeightClass: string, bodyClassName: string) => ReactNode;
  pythonEditorHeaderActions: ReactNode;
  pythonScriptFileName: (path: string) => string;
}

interface PythonScriptFullscreenProps {
  open: boolean;
  tr: Translate;
  workflowParameters: Record<string, unknown>;
  pythonScriptItems: any[];
  activePythonScript: any | null;
  activePythonScriptEditor: any | null;
  activePythonScriptDirty: boolean;
  activePythonScriptNeedsFirstSave: boolean;
  pythonScriptPane: PythonScriptPane;
  pythonScriptSplitView: boolean;
  scriptPickError: string | null;
  setPythonScriptPane: Dispatch<SetStateAction<PythonScriptPane>>;
  setPythonScriptSplitView: Dispatch<SetStateAction<boolean>>;
  setPythonScriptFullscreen: Dispatch<SetStateAction<boolean>>;
  setActivePythonScriptId: (id: string) => void;
  updatePythonScriptItem: (id: string, patch: any) => void;
  patchPythonScriptEditor: (id: string, updater: (current: any) => any) => void;
  addPythonScriptDraft: () => void;
  pickPythonScript: MutationLike;
  renderPythonPackagesPanel: (minHeightClass: string) => ReactNode;
  renderPythonTerminalPanel: (minHeightClass: string, bodyClassName: string) => ReactNode;
  pythonEditorHeaderActions: ReactNode;
  pythonScriptFileName: (path: string) => string;
}

function PythonDataFrameInput({
  state,
  options,
  setCfg,
  tr,
}: {
  state: NodeFormState;
  options: EtlDatasetOption[];
  setCfg: (key: string, value: unknown) => void;
  tr: Translate;
}) {
  const configuredNodeId =
    String(state.config.input_node_key ?? "").trim() ||
    etlNodeIdFromPath(state.config.input_path);
  const selectedOption = options.find((option) => option.nodeId === configuredNodeId) ?? null;
  const engine = String(state.config.dataframe_engine || "polars").toLowerCase() === "pandas"
    ? "pandas"
    : "polars";
  const snippet = engine === "pandas"
    ? `from dagflow_runtime import df, publish_dataframe\n\nresultado = df[df["monto"] > 0]\npublish_dataframe(resultado)`
    : `import polars as pl\nfrom dagflow_runtime import df, publish_dataframe\n\nresultado = df.filter(pl.col("monto") > 0)\npublish_dataframe(resultado)`;

  return (
    <section className="overflow-hidden rounded-xl border border-sky-200 bg-sky-50/45 dark:border-sky-400/25 dark:bg-sky-400/5">
      <div className="flex items-start gap-3 px-4 py-3">
        <Database className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-300" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-ink-primary">
            {tr("DataFrame de entrada", "Input DataFrame")}
          </div>
          <div className="mt-1 text-xs leading-5 text-ink-muted">
            {tr(
              "Usa directamente la salida de Query LZ o de cualquier nodo de datos conectado, sin copiar sus filas por JSON.",
              "Use the output of Query LZ or any connected data node directly, without copying rows through JSON.",
            )}
          </div>
        </div>
      </div>
      <div className="grid gap-3 border-t border-sky-200/80 px-4 py-3 dark:border-sky-400/20 lg:grid-cols-[minmax(0,1fr)_180px]">
        <div>
          <label className="label text-[11px]">{tr("Origen conectado", "Connected source")}</label>
          <select
            className="input mt-1"
            aria-label={tr("Origen conectado", "Connected source")}
            value={configuredNodeId}
            onChange={(event) => {
              const nodeId = event.target.value;
              setCfg("input_node_key", nodeId);
              setCfg("input_path", nodeId ? etlOutputToken(nodeId) : "");
            }}
          >
            <option value="">{tr("Sin DataFrame", "No DataFrame")}</option>
            {configuredNodeId && !selectedOption && (
              <option value={configuredNodeId}>
                {tr("Origen configurado", "Configured source")} · {configuredNodeId}
              </option>
            )}
            {options.map((option) => (
              <option key={option.nodeId} value={option.nodeId}>
                {option.label} · {option.type}
              </option>
            ))}
          </select>
          <div className="helper">
            {selectedOption?.schema?.columns?.length
              ? `${selectedOption.schema.columns.length} ${tr("columnas detectadas", "detected columns")}`
              : options.length === 0
                ? tr("Conecta primero Query LZ o un nodo que produzca datos.", "Connect Query LZ or a data-producing node first.")
                : tr("Elige cuál salida conectada llegará al script.", "Choose which connected output reaches the script.")}
          </div>
        </div>
        <div>
          <label className="label text-[11px]">{tr("Motor", "Engine")}</label>
          <select
            className="input mt-1"
            aria-label={tr("Motor", "Engine")}
            value={engine}
            onChange={(event) => setCfg("dataframe_engine", event.target.value)}
            disabled={!configuredNodeId}
          >
            <option value="polars"><T es={"Polars · recomendado"} en={"Polars · recommended"} /></option>
            <option value="pandas">Pandas</option>
          </select>
        </div>
      </div>
      {configuredNodeId && (
        <details className="group border-t border-sky-200/80 dark:border-sky-400/20">
          <summary className="cursor-pointer list-none px-4 py-2 text-xs font-semibold text-ink-secondary marker:hidden">
            {tr("Ver ejemplo listo para usar", "View ready-to-use example")}
          </summary>
          <div className="border-t border-sky-200/80 px-4 py-3 dark:border-sky-400/20">
            <pre className="overflow-x-auto rounded-lg border border-line bg-bg-panel px-3 py-2 font-mono text-xs leading-5 text-ink-primary">
              <code>{snippet}</code>
            </pre>
            <div className="mt-2 text-[11px] leading-5 text-ink-muted">
              {tr(
                "df es un DataFrame real. publish_dataframe(...) es opcional y publica el resultado como salida reutilizable por otros nodos.",
                "df is a real DataFrame. publish_dataframe(...) is optional and publishes the result for downstream nodes.",
              )}
            </div>
          </div>
        </details>
      )}
    </section>
  );
}

function textInputValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function PythonRuntimeParameters({
  parameters,
  tr,
}: {
  parameters: Record<string, unknown>;
  tr: Translate;
}) {
  const keys = Object.keys(parameters).sort((left, right) => left.localeCompare(right));

  return (
    <section className="overflow-hidden rounded-lg border border-violet-200 bg-violet-50/40 dark:border-violet-400/25 dark:bg-violet-400/5">
      <div className="flex items-start gap-3 px-3 py-2.5">
        <Braces className="mt-0.5 h-4 w-4 shrink-0 text-violet-500" />
        <div className="min-w-0">
          <div className="text-xs font-semibold text-ink-primary">
            {tr("Uso de parámetros en código Python", "Using parameters in Python code")}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
            <span>{tr("En Args y rutas", "In args and paths")}</span>
            <code className="rounded border border-line bg-bg-panel px-1.5 py-0.5 text-ink-secondary">$añomes</code>
            <ArrowRight className="h-3.5 w-3.5" />
            <span>{tr("dentro del archivo .py", "inside the .py file")}</span>
            <code className="rounded border border-line bg-bg-panel px-1.5 py-0.5 text-ink-secondary">
              {tr("param(\"añomes\")", "param(\"years\")")}
            </code>
            <span>
              {tr(
                "$añomes por sí solo no es sintaxis válida de Python.",
                "$añomes by itself is not valid Python syntax.",
              )}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
            <span>{tr("Dentro de un loop", "Inside a loop")}</span>
            <code className="rounded border border-line bg-bg-panel px-1.5 py-0.5 text-ink-secondary">print(***loop.item)</code>
            <span>{tr("usa el valor de la iteración actual; también puedes usar", "uses the current iteration value; you can also use")}</span>
            <code className="rounded border border-line bg-bg-panel px-1.5 py-0.5 text-ink-secondary">param("loop.item")</code>
            <span>{tr("Dagflow prepara el archivo al ejecutarlo.", "Dagflow prepares the file when running it.")}</span>
          </div>
        </div>
      </div>
      <details className="group border-t border-violet-200/80 dark:border-violet-400/20">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs font-semibold text-ink-secondary marker:hidden">
          <span>{tr("Ver contrato y parámetros disponibles", "View contract and available parameters")}</span>
          <span className="rounded-md border border-line bg-bg-panel px-1.5 py-0.5 font-mono text-[11px] text-ink-muted">
            {keys.length}
          </span>
        </summary>
        <div className="grid gap-3 border-t border-violet-200/80 px-3 py-3 dark:border-violet-400/20 lg:grid-cols-[minmax(280px,0.8fr)_minmax(0,1.2fr)]">
          <pre className="overflow-x-auto rounded-md border border-line bg-bg-panel px-3 py-2 font-mono text-xs leading-5 text-ink-primary">
            <code>{tr("from dagflow_runtime import param, parameters\n\nperiodo = param(\"añomes\")\nitem = param(\"loop.item\")  # dentro de un loop", "from dagflow_runtime import param, parameters\n\nperiod = param(\"years\")\nitem = param(\"loop.item\")  # inside a loop")}</code>
          </pre>
          <div className="flex min-w-0 flex-wrap content-start gap-1.5">
            {keys.map((key) => (
              <code
                key={key}
                className="rounded-md border border-line bg-bg-panel px-2 py-1 text-[11px] text-ink-secondary"
                title={`param(${JSON.stringify(key)})`}
              >
                {key}
              </code>
            ))}
            {keys.length === 0 && (
              <span className="text-xs text-ink-muted">
                {tr("Sin parámetros configurados", "No configured parameters")}
              </span>
            )}
          </div>
        </div>
      </details>
    </section>
  );
}

export function PythonScriptConfig(props: PythonScriptConfigProps) {
  const {
    state,
    tr,
    workflowParameters,
    etlInputOptions,
    setCfg,
    pythonScriptItems,
    dirtyPythonScriptCount,
    scriptPickError,
    pythonScriptEditors,
    activePythonScript,
    activePythonScriptEditor,
    activePythonScriptDirty,
    activePythonScriptNeedsFirstSave,
    pythonScriptPane,
    pythonScriptFullscreen,
    setPythonScriptPane,
    setPythonScriptSplitView,
    setActivePythonScriptId,
    updatePythonScriptItem,
    patchPythonScriptEditor,
    movePythonScriptItem,
    removePythonScriptItem,
    addPythonScriptDraft,
    pickPythonScript,
    loadPythonScriptFile,
    renderPythonPackagesPanel,
    renderPythonTerminalPanel,
    pythonEditorHeaderActions,
    pythonScriptFileName,
  } = props;

  return (
          <>
            <PythonDataFrameInput
              state={state}
              options={etlInputOptions}
              setCfg={setCfg}
              tr={tr}
            />
            <PythonRuntimeParameters parameters={workflowParameters} tr={tr} />
            <div className="overflow-hidden rounded-xl border border-line bg-bg-panel shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-bg-hover/20 px-4 py-3">
                <div>
                  <div className="text-sm font-semibold text-ink-primary">
                    {tr("Editor Python", "Python editor")}
                  </div>
                  <div className="text-xs text-ink-muted">
                    {tr(
                      "Edita scripts, ejecuta el nodo y administra librerías sin salir del editor.",
                      "Edit scripts, run the node, and manage libraries without leaving the editor.",
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-xs font-semibold text-ink-muted">
                    {pythonScriptItems.filter((item) => item.enabled && item.path.trim()).length}/
                    {pythonScriptItems.length || 0} {tr("activos", "active")}
                  </span>
	                  {dirtyPythonScriptCount > 0 && (
	                    <span className="rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-700 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200">
                      {dirtyPythonScriptCount} {tr("sin guardar", "unsaved")}
                    </span>
                  )}
                </div>
              </div>
              {scriptPickError && (
                <div className="mx-4 mt-3 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
                  {scriptPickError}
                </div>
              )}
              <div
                className={
                  "grid gap-4 p-4 lg:grid-cols-[300px_minmax(0,1fr)]"
                }
              >
                <div className="min-w-0 space-y-2">
                  {pythonScriptItems.length === 0 && (
                    <div className="rounded-lg border border-dashed border-line bg-bg-input/60 px-4 py-8 text-center text-sm text-ink-muted">
                      {tr(
                        "Crea o agrega un .py para construir la cola de ejecución.",
                        "Create or add a .py file to build the execution queue.",
                      )}
                    </div>
                  )}
                  {pythonScriptItems.map((item, index) => {
                    const editor = pythonScriptEditors[item.id];
                    const isActive = activePythonScript?.id === item.id;
                    const isDirty = Boolean(
                      editor?.loaded && (editor.persisted === false || editor.content !== editor.savedContent),
                    );
                    const isFirst = index === 0;
                    const isLast = index === pythonScriptItems.length - 1;
                    return (
                      <div
                        key={item.id}
                        role="button"
                        tabIndex={0}
                        className={`w-full rounded-lg border px-3 py-3 text-left transition ${
                          isActive
                            ? "border-violet-300 bg-violet-50 shadow-sm dark:border-violet-400/40 dark:bg-violet-500/10"
                            : item.enabled
                              ? "border-line bg-bg-panel hover:border-slate-300 dark:hover:border-white/20"
                              : "border-line bg-bg-input/60 opacity-70"
                        }`}
                        onClick={() => setActivePythonScriptId(item.id)}
                        onKeyDown={(event) => {
                          if (event.key !== "Enter" && event.key !== " ") return;
                          event.preventDefault();
                          setActivePythonScriptId(item.id);
                        }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-sm font-semibold text-ink-primary">
                                {pythonScriptFileName(item.path)}
                              </span>
                              {isDirty && <span className="h-2 w-2 rounded-full bg-amber-400" />}
                            </div>
                            <div className="mt-1 truncate font-mono text-[11px] text-ink-muted">
                              {item.path || tr("Ruta pendiente", "Missing path")}
                            </div>
                          </div>
                          <input
                            type="checkbox"
                            checked={item.enabled}
                            onChange={(event) => {
                              event.stopPropagation();
                              updatePythonScriptItem(item.id, { enabled: event.target.checked });
                            }}
                            onClick={(event) => event.stopPropagation()}
                            title={tr("Incluir en ejecución", "Include in execution")}
                          />
                        </div>
                        <div className="mt-3 flex items-center justify-between gap-1">
                          <span className="text-[11px] font-semibold text-ink-muted">
                            {editor?.loading
                              ? tr("Cargando", "Loading")
                              : editor?.saving
	                                ? tr("Guardando", "Saving")
                                  : editor?.persisted === false
                                    ? tr("Draft", "Draft")
                                  : item.enabled
                                    ? tr("Activo", "Active")
                                    : tr("Pausado", "Paused")}
                          </span>
                          <span className="flex items-center gap-1">
                            <span
                              role="button"
                              tabIndex={0}
                              className={`btn-secondary px-2 py-1 ${isFirst ? "cursor-not-allowed opacity-50" : ""}`}
                                title={tr("Subir en el orden", "Move up")}
                              onClick={(event) => {
                                event.stopPropagation();
                                if (isFirst) return;
                                movePythonScriptItem(item.id, -1);
                              }}
                              onKeyDown={(event) => {
                                if (event.key !== "Enter" && event.key !== " ") return;
                                event.preventDefault();
                                event.stopPropagation();
                                if (isFirst) return;
                                movePythonScriptItem(item.id, -1);
                              }}
                              aria-disabled={isFirst}
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </span>
                            <span
                              role="button"
                              tabIndex={0}
                              className={`btn-secondary px-2 py-1 ${isLast ? "cursor-not-allowed opacity-50" : ""}`}
                                title={tr("Bajar en el orden", "Move down")}
                              onClick={(event) => {
                                event.stopPropagation();
                                if (isLast) return;
                                movePythonScriptItem(item.id, 1);
                              }}
                              onKeyDown={(event) => {
                                if (event.key !== "Enter" && event.key !== " ") return;
                                event.preventDefault();
                                event.stopPropagation();
                                if (isLast) return;
                                movePythonScriptItem(item.id, 1);
                              }}
                              aria-disabled={isLast}
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </span>
                            <span
                              role="button"
                              tabIndex={0}
                              className="btn-secondary px-2 py-1 text-rose-600 hover:border-rose-300 hover:text-rose-700"
                              title={tr("Quitar", "Remove")}
                              onClick={(event) => {
                                event.stopPropagation();
                                removePythonScriptItem(item.id);
                              }}
                              onKeyDown={(event) => {
                                if (event.key !== "Enter" && event.key !== " ") return;
                                event.preventDefault();
                                event.stopPropagation();
                                removePythonScriptItem(item.id);
                              }}
                            >
                              <X className="h-3.5 w-3.5" />
                            </span>
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="min-w-0">
                  {activePythonScript ? (
                    <div className="space-y-3">
                      <div className="grid gap-3">
                        <div className="min-w-0">
                          <label className="label text-[11px]">{tr("Archivo .py", "Python file")}</label>
                          <div className="mt-1 grid grid-cols-[1fr_auto_auto] gap-2">
                            <input
                              className="input-mono min-w-0"
                              value={activePythonScript.path}
                              onChange={(event) => {
                                const path = event.target.value;
                                updatePythonScriptItem(activePythonScript.id, { path });
                                patchPythonScriptEditor(activePythonScript.id, (current) => ({
                                  ...current,
                                  path,
                                  savedContent: current.path === path ? current.savedContent : "",
                                  persisted: current.path === path ? current.persisted : false,
                                  loaded: current.path === path ? current.loaded : current.content.length > 0,
                                  error: null,
                                  savedMessage: null,
                                }));
                              }}
                              placeholder="script_hSGeCx.py"
                            />
                            <button
                              type="button"
                              className="btn-secondary px-2"
                              title={tr("Explorar", "Browse")}
                              onClick={() => pickPythonScript.mutate({ id: activePythonScript.id })}
                              disabled={pickPythonScript.isPending}
                            >
                              <FolderOpen className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              className="btn-secondary px-2"
                              title={tr("Cargar archivo", "Load file")}
                              onClick={() =>
                                loadPythonScriptFile.mutate({
                                  id: activePythonScript.id,
                                  path: activePythonScript.path,
                                })
                              }
                              disabled={!activePythonScript.path.trim() || activePythonScriptEditor?.loading}
                            >
                              {activePythonScriptEditor?.loading ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <RefreshCw className="h-4 w-4" />
                              )}
                            </button>
                          </div>
                        </div>
                        <div className="grid gap-3">
                          <div className="min-w-0">
                            <label className="label text-[11px]">{tr("Args del script", "Script args")}</label>
                            <input
                              className="input-mono mt-1"
                              value={activePythonScript.args}
                              onChange={(event) =>
                                updatePythonScriptItem(activePythonScript.id, { args: event.target.value })
                              }
                              placeholder={tr("Opcional", "Optional")}
                            />
                          </div>
                        </div>
                      </div>

                      {(activePythonScriptEditor?.error || activePythonScriptEditor?.savedMessage || activePythonScriptDirty) && (
                        <div
                          className={`rounded-lg border px-3 py-2 text-xs ${
                            activePythonScriptEditor?.error
                              ? "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
                              : activePythonScriptDirty
                                ? "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200"
                                : "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
                          }`}
                        >
                          {activePythonScriptEditor?.error ??
                            (activePythonScriptNeedsFirstSave
                              ? tr("Guarda este .py una vez; luego Dagflow lo autoguardará.", "Save this .py once; then Dagflow will autosave it.")
                              : activePythonScriptDirty
                                ? tr("Autoguardado pendiente en el archivo .py.", "Autosave pending for this .py file.")
                                : activePythonScriptEditor?.savedMessage)}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
                        <div className="flex rounded-lg border border-line bg-bg-input p-0.5">
                          {(["editor", "terminal", "packages"] as PythonScriptPane[]).map((pane) => (
                            <button
                              key={pane}
                              type="button"
                              className={
                                "rounded-md px-3 py-1.5 text-xs font-semibold transition " +
                                (pythonScriptPane === pane
                                  ? "bg-bg-panel text-ink-primary shadow-sm"
                                  : "text-ink-muted hover:text-ink-primary")
                              }
                              onClick={() => {
                                if (pane !== "editor") setPythonScriptSplitView(false);
                                setPythonScriptPane(pane);
                              }}
                            >
                              {pane === "editor"
                                ? tr("Editor", "Editor")
                                : pane === "terminal"
                                  ? tr("Terminal", "Terminal")
                                  : "pip install"}
                            </button>
                          ))}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() => addPythonScriptDraft()}
                            title={tr("Crear un script nuevo en blanco.", "Create a new blank script.")}
                          >
                            <Plus className="h-4 w-4" />
                            {tr("Nuevo .py", "New .py")}
                          </button>
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() => pickPythonScript.mutate(undefined)}
                            disabled={pickPythonScript.isPending}
                          >
                            {pickPythonScript.isPending ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <FolderOpen className="h-4 w-4" />
                            )}
                            {pickPythonScript.isPending ? tr("Abriendo...", "Opening...") : tr("Abrir", "Open")}
                          </button>
                        </div>
                      </div>

                      {pythonScriptPane === "packages" ? (
                        renderPythonPackagesPanel("min-h-[540px]")
                      ) : pythonScriptPane === "editor" ? (
                        <PythonCodeEditor
                          key={activePythonScript.id}
                          value={activePythonScriptEditor?.content ?? ""}
                          disabled={Boolean(activePythonScriptEditor?.loading)}
                          minHeightClass="min-h-[540px]"
                          headerActions={pythonEditorHeaderActions}
                          onChange={(value) =>
                            patchPythonScriptEditor(activePythonScript.id, (current) => ({
                              ...current,
                              path: activePythonScript.path,
                              content: value,
                              loaded: true,
                              loading: false,
                              error: null,
                              savedMessage: null,
                            }))
                          }
                        />
	                      ) : (
	                        renderPythonTerminalPanel("min-h-[540px]", "h-full min-h-[508px]")
	                      )}
                    </div>
                  ) : (
                    <div
                      className={
                        "flex items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 text-center text-sm text-ink-muted dark:border-white/15 dark:bg-white/5 " +
                        (pythonScriptFullscreen ? "min-h-[calc(100vh-340px)]" : "min-h-[540px]")
                      }
                    >
                      {tr(
                        "Crea un .py nuevo o agrega uno existente para activar el editor.",
                        "Create a new .py or add an existing one to activate the editor.",
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="label">{tr("Args por defecto", "Default args")}</label>
                <input
                  className="input-mono mt-1"
                  value={textInputValue(state.config.args)}
                  onChange={(e) => setCfg("args", e.target.value)}
                />
                <div className="helper">
                  {tr(
                    "Se usan solo en scripts sin argumentos propios y en nodos antiguos.",
                    "Used only by scripts without their own args and legacy nodes.",
                  )}
                </div>
              </div>
              <div>
                <label className="label">{tr("cwd (opcional)", "cwd (optional)")}</label>
                <input
                  className="input-mono mt-1"
                  value={(state.config.cwd as string) ?? ""}
                  onChange={(e) => setCfg("cwd", e.target.value)}
                />
              </div>
            </div>
          </>
  );
}

export function PythonScriptFullscreen(props: PythonScriptFullscreenProps) {
  const {
    open,
    tr,
    workflowParameters,
    pythonScriptItems,
    activePythonScript,
    activePythonScriptEditor,
    activePythonScriptDirty,
    activePythonScriptNeedsFirstSave,
    pythonScriptPane,
    pythonScriptSplitView,
    scriptPickError,
    setPythonScriptPane,
    setPythonScriptSplitView,
    setPythonScriptFullscreen,
    setActivePythonScriptId,
    updatePythonScriptItem,
    patchPythonScriptEditor,
    addPythonScriptDraft,
    pickPythonScript,
    renderPythonPackagesPanel,
    renderPythonTerminalPanel,
    pythonEditorHeaderActions,
    pythonScriptFileName,
  } = props;

  if (!open) return null;

  return createPortal(
    <div className="python-script-fullscreen fixed inset-0 z-[120] flex min-h-0 flex-col bg-bg-base text-ink-primary">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-bg-panel/95 px-4 py-3">
        <select
          className="input-mono h-9 min-w-[220px] max-w-[360px]"
          value={activePythonScript?.id ?? ""}
          onChange={(event) => setActivePythonScriptId(event.target.value)}
        >
          {pythonScriptItems.map((item) => (
            <option key={item.id} value={item.id}>
              {pythonScriptFileName(item.path)}
            </option>
          ))}
        </select>
        {activePythonScript && (
          <input
            className="input-mono h-9 min-w-[260px] flex-1"
            value={activePythonScript.path}
            onChange={(event) => {
              const path = event.target.value;
              updatePythonScriptItem(activePythonScript.id, { path });
              patchPythonScriptEditor(activePythonScript.id, (current) => ({
                ...current,
                path,
                savedContent: current.path === path ? current.savedContent : "",
                persisted: current.path === path ? current.persisted : false,
                loaded: current.path === path ? current.loaded : current.content.length > 0,
                error: null,
                savedMessage: null,
              }));
            }}
            placeholder="script_hSGeCx.py"
          />
        )}
        <div className="flex rounded-lg border border-line bg-bg-input p-0.5">
          {(["editor", "terminal", "packages"] as PythonScriptPane[]).map((pane) => (
            <button
              key={pane}
              type="button"
              className={
                "rounded-md px-3 py-1.5 text-xs font-semibold transition " +
                (pythonScriptPane === pane
                  ? "bg-bg-panel text-ink-primary shadow-sm"
                  : "text-ink-muted hover:text-ink-primary")
              }
              onClick={() => {
                setPythonScriptSplitView(false);
                setPythonScriptPane(pane);
              }}
            >
              {pane === "editor"
                ? tr("Editor", "Editor")
                : pane === "terminal"
                  ? tr("Terminal", "Terminal")
                  : "pip install"}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => addPythonScriptDraft()}
        >
          <Plus className="h-4 w-4" />
          {tr("Nuevo .py", "New .py")}
        </button>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => pickPythonScript.mutate(undefined)}
          disabled={pickPythonScript.isPending}
        >
          <FolderOpen className="h-4 w-4" />
          {tr("Abrir", "Open")}
        </button>
        <button
          type="button"
          className="btn-primary ml-auto"
          onClick={() => {
            setPythonScriptFullscreen(false);
            setPythonScriptSplitView(false);
          }}
        >
          <Minimize2 className="h-4 w-4" />
          {tr("Salir", "Exit")}
        </button>
      </div>

      <div className="shrink-0 px-3 pt-3">
        <PythonRuntimeParameters parameters={workflowParameters} tr={tr} />
      </div>

      <div className="flex min-h-0 flex-1 flex-col p-3">
        {scriptPickError && (
          <div className="mb-3 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
            {scriptPickError}
          </div>
        )}
        {activePythonScript ? (
          <>
            {(activePythonScriptEditor?.error || activePythonScriptEditor?.savedMessage || activePythonScriptDirty) && (
              <div
                className={`mb-3 shrink-0 rounded-lg border px-3 py-2 text-xs ${
                  activePythonScriptEditor?.error
                    ? "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
                    : activePythonScriptDirty
                      ? "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200"
                      : "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
                }`}
              >
                {activePythonScriptEditor?.error ??
                  (activePythonScriptNeedsFirstSave
                    ? tr("Guarda este .py una vez; después se autoguarda.", "Save this .py once; then it autosaves.")
                    : activePythonScriptDirty
                      ? tr("Autoguardado pendiente...", "Autosave pending...")
                      : activePythonScriptEditor?.savedMessage)}
              </div>
            )}
            {pythonScriptPane === "packages" ? (
              <div className="min-h-0 flex-1 overflow-auto">
                {renderPythonPackagesPanel("min-h-full")}
              </div>
            ) : pythonScriptSplitView ? (
              <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1.18fr)_minmax(360px,0.82fr)]">
                <div className="min-h-0">
                  <PythonCodeEditor
                    key={activePythonScript.id}
                    value={activePythonScriptEditor?.content ?? ""}
                    disabled={Boolean(activePythonScriptEditor?.loading)}
                    minHeightClass="h-full min-h-0"
                    headerActions={pythonEditorHeaderActions}
                    onChange={(value) =>
                      patchPythonScriptEditor(activePythonScript.id, (current) => ({
                        ...current,
                        path: activePythonScript.path,
                        content: value,
                        loaded: true,
                        loading: false,
                        error: null,
                        savedMessage: null,
                      }))
                    }
                  />
                </div>
                {renderPythonTerminalPanel("min-h-0", "h-full")}
              </div>
            ) : pythonScriptPane === "editor" ? (
              <div className="min-h-0 flex-1">
                <PythonCodeEditor
                  key={activePythonScript.id}
                  value={activePythonScriptEditor?.content ?? ""}
                  disabled={Boolean(activePythonScriptEditor?.loading)}
                  minHeightClass="h-full min-h-0"
                  headerActions={pythonEditorHeaderActions}
                  onChange={(value) =>
                    patchPythonScriptEditor(activePythonScript.id, (current) => ({
                      ...current,
                      path: activePythonScript.path,
                      content: value,
                      loaded: true,
                      loading: false,
                      error: null,
                      savedMessage: null,
                    }))
                  }
                />
              </div>
            ) : (
              renderPythonTerminalPanel("min-h-0 flex-1", "h-full")
            )}
          </>
        ) : (
          <div className="flex min-h-0 flex-1 items-center justify-center rounded-lg border border-dashed border-line bg-bg-panel px-4 text-center text-sm text-ink-muted">
            {tr("Crea un .py nuevo o abre uno existente para activar el editor.", "Create a new .py or open an existing one to activate the editor.")}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
