import { T, useTr } from "../../../lib/i18n";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Braces,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Database,
  ExternalLink,
  FileSearch,
  Files,
  Loader2,
  Save,
} from "lucide-react";

import { ProjectsApi } from "../../../lib/api";
import type {
  ProjectOrchestratorSqlFragment,
  ProjectOrchestratorStudio,
} from "../../../lib/types";
import { SqlCodeEditor } from "../../Workflows/FlowEditor/components/CodeEditors";
import { orchestratorErrorMessage } from "./ProjectOrchestratorEditors";

type SqlRow =
  | { kind: "group"; id: string; path: string; label: string; count: number }
  | { kind: "fragment"; id: string; fragment: ProjectOrchestratorSqlFragment };

const SQL_ROW_HEIGHT = 46;
const SQL_LIST_HEIGHT = 390;

function normalizeSql(value: string) {
  return value
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function pathParts(path: string) {
  return path.split(/[\\/]/).filter(Boolean);
}

function fragmentFileName(fragment: ProjectOrchestratorSqlFragment) {
  return pathParts(fragment.relative_path).at(-1) ?? `${fragment.step_name}.sql`;
}

function fragmentFolderPath(fragment: ProjectOrchestratorSqlFragment) {
  const parts = pathParts(fragment.relative_path);
  return parts.slice(0, -1).join("/") || fragment.step_name;
}

function folderName(path: string) {
  return pathParts(path).at(-1) ?? path;
}

export function ProjectSqlExplorer({
  projectId,
  analysis,
  selectedStepName,
  active,
  impactCount,
  onStepChange,
  onOpenPython,
  onDirtyChange,
}: {
  projectId: number;
  analysis: ProjectOrchestratorStudio;
  selectedStepName: string;
  active: boolean;
  impactCount: number;
  onStepChange: (stepName: string) => void;
  onOpenPython: (stepName: string) => void;
  onDirtyChange: (dirty: boolean, detail?: string) => void;
}) {
  const tr = useTr();
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState("");
  const [collapsedPaths, setCollapsedPaths] = useState<Set<string>>(() => new Set());
  const [scrollTop, setScrollTop] = useState(0);
  const [value, setValue] = useState("");
  const [sha, setSha] = useState("");
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const fragments = analysis.sql_fragments;
  const stepFragments = useMemo(
    () => fragments.filter((fragment) => fragment.step_name === selectedStepName),
    [fragments, selectedStepName],
  );
  const selected = useMemo(
    () => stepFragments.find((fragment) => fragment.id === selectedId) ?? null,
    [selectedId, stepFragments],
  );
  const duplicateCounts = useMemo(() => {
    const counts = new Map<string, number>();
    fragments.forEach((fragment) => {
      const fingerprint = normalizeSql(fragment.content);
      if (fingerprint) counts.set(fingerprint, (counts.get(fingerprint) ?? 0) + 1);
    });
    return counts;
  }, [fragments]);
  const rows = useMemo<SqlRow[]>(() => {
    const grouped = new Map<string, ProjectOrchestratorSqlFragment[]>();
    stepFragments.forEach((fragment) => {
      const groupPath = fragmentFolderPath(fragment);
      const current = grouped.get(groupPath) ?? [];
      current.push(fragment);
      grouped.set(groupPath, current);
    });
    const next: SqlRow[] = [];
    [...grouped.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .forEach(([path, items]) => {
        next.push({ kind: "group", id: `group:${path}`, path, label: folderName(path), count: items.length });
        if (collapsedPaths.has(path)) return;
        items
          .sort((left, right) => fragmentFileName(left).localeCompare(fragmentFileName(right)) || left.line_start - right.line_start)
          .forEach((fragment) => next.push({ kind: "fragment", id: fragment.id, fragment }));
      });
    return next;
  }, [collapsedPaths, stepFragments]);

  const visibleRows = useMemo(() => {
    const overscan = 3;
    const start = Math.max(0, Math.floor(scrollTop / SQL_ROW_HEIGHT) - overscan);
    const count = Math.ceil(SQL_LIST_HEIGHT / SQL_ROW_HEIGHT) + overscan * 2;
    return { start, rows: rows.slice(start, start + count) };
  }, [rows, scrollTop]);

  useEffect(() => {
    if (!stepFragments.length) {
      setSelectedId("");
      setValue("");
      setSha("");
      setDirty(false);
      onDirtyChange(false);
      return;
    }
    const existing = stepFragments.find((fragment) => fragment.id === selectedId);
    const next = existing ?? stepFragments[0];
    if (existing && existing.id === selectedId && dirty) return;
    setSelectedId(next.id);
    setValue(next.content);
    setSha(next.host_sha256);
    setDirty(false);
    setNotice(null);
    onDirtyChange(false);
  }, [dirty, onDirtyChange, selectedId, stepFragments]);

  const save = useMutation({
    mutationFn: async () => {
      if (!selected) throw new Error("Selecciona un bloque SQL.");
      if (!selected.editable) throw new Error("Este SQL se construye dinámicamente en Python.");
      return ProjectsApi.saveOrchestratorSql(projectId, selected.id, {
        content: value,
        expected_sha256: sha,
      });
    },
    onMutate: () => setNotice("Guardando..."),
    onSuccess: (result) => {
      setSelectedId(result.id);
      setValue(result.content);
      setSha(result.host_sha256);
      setDirty(false);
      onDirtyChange(false);
      setNotice("SQL guardado y mapa reanalizado.");
      qc.invalidateQueries({ queryKey: ["project-orchestrator-studio", projectId] });
      qc.invalidateQueries({
        queryKey: ["project-orchestrator-source", projectId, result.step_name],
      });
    },
    onError: (error) => setNotice(orchestratorErrorMessage(error, "No se pudo guardar el SQL.")),
  });

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!active || !dirty || !selected?.editable || save.isPending) return;
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      save.mutate();
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [active, dirty, save, selected?.editable]);

  const choose = (fragment: ProjectOrchestratorSqlFragment) => {
    if (fragment.id === selectedId) return;
    if (dirty && !window.confirm("El SQL actual tiene cambios sin guardar. ¿Descartarlos?")) return;
    setSelectedId(fragment.id);
    setValue(fragment.content);
    setSha(fragment.host_sha256);
    setDirty(false);
    onDirtyChange(false);
    setNotice(null);
    if (fragment.step_name !== selectedStepName) onStepChange(fragment.step_name);
  };

  const selectedDuplicateCount = selected
    ? duplicateCounts.get(normalizeSql(selected.content)) ?? 1
    : 0;

  return (
    <div className="grid h-full min-h-0 grid-cols-1 gap-3 xl:grid-cols-[clamp(96px,20%,220px)_minmax(0,1fr)]">
      <aside
        className="flex min-h-0 flex-col overflow-hidden rounded-md border border-line bg-bg-input"
        data-testid="sql-file-browser"
      >
        <div className="border-b border-line px-3 py-3">
          <div className="text-sm font-semibold text-ink-primary"><T es={"Archivos SQL"} en={"SQL files"} /></div>
          <div className="mt-0.5 text-[10px] text-ink-muted">{stepFragments.length} <T es={"en"} en={"in"} /> {selectedStepName}</div>
        </div>

        <div
          className="relative overflow-auto"
          style={{ height: SQL_LIST_HEIGHT }}
          onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        >
          {rows.length ? (
            <div className="relative" style={{ height: rows.length * SQL_ROW_HEIGHT }}>
              {visibleRows.rows.map((row, visibleIndex) => {
                const index = visibleRows.start + visibleIndex;
                const top = index * SQL_ROW_HEIGHT;
                if (row.kind === "group") {
                  const collapsed = collapsedPaths.has(row.path);
                  return (
                    <button
                      key={row.id}
                      type="button"
                      className="absolute left-0 right-0 flex h-[46px] items-center gap-2 border-b border-line bg-bg-base/70 px-3 text-left"
                      style={{ top }}
                      onClick={() => setCollapsedPaths((current) => {
                        const next = new Set(current);
                        if (next.has(row.path)) next.delete(row.path); else next.add(row.path);
                        return next;
                      })}
                    >
                      {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      <Files className="h-4 w-4 text-brand-400" />
                      <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink-primary" title={row.path}>{row.label}</span>
                      <span className="text-[10px] text-ink-muted">{row.count}</span>
                    </button>
                  );
                }
                const fragment = row.fragment;
                const duplicates = duplicateCounts.get(normalizeSql(fragment.content)) ?? 1;
                return (
                  <button
                    key={row.id}
                    type="button"
                    className={`absolute left-0 right-0 flex h-[46px] items-center border-b px-3 text-left transition-colors ${selectedId === fragment.id ? "border-brand-500/40 bg-brand-500/10" : "border-line bg-bg-input hover:bg-bg-hover"}`}
                    style={{ top }}
                    onClick={() => choose(fragment)}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <Database className="h-3.5 w-3.5 shrink-0 text-brand-400" />
                      <span
                        className="truncate font-mono text-[11px] font-semibold text-ink-primary"
                        title={fragmentFileName(fragment)}
                      >
                        {fragmentFileName(fragment)}
                      </span>
                      {duplicates > 1 ? <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-amber-300"><Copy className="h-3 w-3" />{duplicates}</span> : null}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-xs text-ink-muted">
              <FileSearch className="h-6 w-6" />
              <T es={"Este paso no tiene archivos SQL detectados."} en={"This step has no SQL files detected."} />
            </div>
          )}
        </div>
      </aside>

      <section className="flex min-h-0 min-w-0 flex-col gap-3" data-testid="sql-editor-pane">
        {selected ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-bg-input px-3 py-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-ink-primary">{fragmentFileName(selected)}</span>
                  {selectedDuplicateCount > 1 ? <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300">{selectedDuplicateCount} <T es={"bloques equivalentes"} en={"equivalent blocks"} /></span> : null}
                </div>
                <div className="mt-1 text-[10px] text-ink-muted"><T es="Carpeta:" en="Folder:" /> <span className="font-mono">{folderName(fragmentFolderPath(selected))}</span></div>
              </div>
              <div className="flex items-center gap-2">
                {!selected.editable ? (
                  <button type="button" className="btn-secondary" onClick={() => onOpenPython(selected.step_name)}><ExternalLink className="h-4 w-4" /><T es={"Ir a Python"} en={"Go to Python"} /></button>
                ) : null}
                <button type="button" className="btn-primary" disabled={!dirty || !selected.editable || save.isPending} onClick={() => save.mutate()}>
                  {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                  <T es={"Guardar SQL"} en={"Save SQL"} />
                </button>
              </div>
            </div>

            {!selected.editable ? (
              <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                <Braces className="mt-0.5 h-4 w-4 shrink-0" />
                <T es={"Este SQL se construye en tiempo de ejecución. Se muestra como referencia y se edita desde el archivo Python del paso."} en={"This SQL is constructed at runtime. Shown for reference and edited from the step's Python file."} />
              </div>
            ) : null}

            <div className="min-h-0 flex-1 overflow-hidden">
              <SqlCodeEditor
                value={value}
                disabled={!selected.editable}
                onChange={(next) => {
                  if (!selected.editable) return;
                  const nextDirty = next !== selected.content;
                  setValue(next);
                  setDirty(nextDirty);
                  onDirtyChange(
                    nextDirty,
                    nextDirty ? `SQL del paso · ${fragmentFileName(selected)}` : undefined,
                  );
                  setNotice(null);
                }}
                minHeightClass="min-h-0 h-full"
                softWrap={false}
                alwaysShowScrollbars
              />
            </div>
            <div className="flex min-h-8 items-center justify-between gap-2 rounded-md border border-line bg-bg-input px-3 py-1.5 text-xs text-ink-secondary">
              <span>{notice ?? (selected.editable ? tr("Listo para editar.", "Ready to edit.") : "Vista de solo lectura.")}</span>
              <span className="font-mono text-[10px] text-ink-muted">
                {selected.confidence} · Ctrl/Cmd + S{impactCount > 0 ? tr(` · ${impactCount} nodo(s) usan este proyecto`, `· ${impactCount} node(s) use this project`) : ""}
              </span>
            </div>
          </>
        ) : (
          <div className="flex h-full min-h-[520px] flex-col items-center justify-center gap-3 rounded-md border border-dashed border-line text-sm text-ink-muted">
            <Code2 className="h-8 w-8" />
            <T es={"Selecciona un bloque SQL para inspeccionarlo."} en={"Select a SQL block to inspect."} />
          </div>
        )}
      </section>
    </div>
  );
}
