import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CaseSensitive, ChevronDown, ChevronRight, FileCode2, ListFilter, Regex, Replace, RotateCw, Search, Undo2, WholeWord } from "lucide-react";

import { ProjectsApi } from "../../../lib/api";
import { useTr } from "../../../lib/i18n";
import type {
  Project, ProjectSourceFileMatches, ProjectSourceMatch, ProjectSourceReplaceResult,
  ProjectSourceSearchRequest, ProjectSourceStatus,
} from "../../../lib/types";
import { orchestratorErrorMessage } from "./ProjectOrchestratorEditors";

type Criteria = Omit<ProjectSourceSearchRequest, "replacement">;
export type ProjectSearchLocation = ProjectSourceMatch & { path: string };
type SingleMatch = { file: ProjectSourceFileMatches; index: number };

export function ProjectSourceSearch({ projectId, active, hasDrafts, location, onOpenMatch, onClose }: {
  projectId: number;
  active: boolean;
  hasDrafts: boolean;
  location: ProjectSearchLocation | null;
  onOpenMatch: (location: ProjectSearchLocation) => void;
  onClose: () => void;
}) {
  const tr = useTr();
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [criteria, setCriteria] = useState<Criteria>({
    query: "", case_sensitive: false, whole_word: false, regex: false, include: "", exclude: "",
  });
  const [debounced, setDebounced] = useState(criteria);
  const [replacement, setReplacement] = useState("");
  const [showReplace, setShowReplace] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [protect, setProtect] = useState(true);
  const [completed, setCompleted] = useState<{ result: ProjectSourceReplaceResult; undone: boolean } | null>(null);
  const previewValue = criteria.regex && showReplace ? replacement : "";
  const [debouncedPreview, setDebouncedPreview] = useState("");

  useEffect(() => {
    if (!active) return;
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [active]);

  useEffect(() => {
    if (!active || !criteria.query || criteria === debounced) return;
    const timer = window.setTimeout(() => setDebounced(criteria), 170);
    return () => window.clearTimeout(timer);
  }, [active, criteria, debounced]);

  useEffect(() => {
    if (!active || previewValue === debouncedPreview) return;
    const timer = window.setTimeout(() => setDebouncedPreview(previewValue), 170);
    return () => window.clearTimeout(timer);
  }, [active, previewValue, debouncedPreview]);

  const ready = Boolean(criteria.query) && criteria === debounced;
  const request = { ...debounced, replacement: debounced.regex && showReplace ? debouncedPreview : "" };
  const search = useQuery({
    queryKey: ["project-source-search", projectId, ready ? debounced : null, request.replacement],
    queryFn: ({ signal }) => ProjectsApi.searchProjectSource(projectId, request, signal),
    enabled: active && ready,
    placeholderData: (previous, query) => query?.queryKey[2] === debounced && ready ? previous : undefined,
    retry: false,
    refetchOnWindowFocus: false,
    gcTime: 30_000,
  });
  const source = useQuery({
    queryKey: ["project-source-status", projectId],
    queryFn: () => ProjectsApi.sourceStatus(projectId),
    enabled: active && showReplace,
  });
  const azure = source.data?.source === "azure_devops";
  const protectedSource = Boolean(source.data?.preserve_local_source);
  const files = search.data?.files ?? [];
  const selected = files.filter((file) => !excluded.has(file.path));
  const total = files.reduce((sum, file) => sum + file.count, 0);
  const historyKey = ["project-source-undo", projectId] as const;
  const history = useQuery({
    queryKey: historyKey,
    queryFn: () => ProjectsApi.projectSourceUndo(projectId),
    enabled: active,
  });
  const refreshAfterEdit = (result: ProjectSourceReplaceResult, undone: boolean) => {
      setCompleted({ result, undone });
      qc.setQueryData(historyKey, result.undo);
      qc.setQueryData<ProjectSourceStatus>(["project-source-status", projectId], (current) =>
        current ? { ...current, preserve_local_source: result.preserve_local_source } : current,
      );
      qc.setQueryData<Project[]>(["projects"], (projects) => projects?.map((project) =>
        project.id === projectId ? { ...project, preserve_local_source: result.preserve_local_source } : project,
      ));
      for (const key of [
        "project-orchestrator", "project-orchestrator-tree", "project-orchestrator-tree-file",
        "project-orchestrator-studio", "project-orchestrator-source", "project-orchestrator-file", "project-source-search",
      ]) {
        void qc.invalidateQueries({ queryKey: [key, projectId] });
      }
      void qc.invalidateQueries({ queryKey: ["projects", "overview"] });
  };
  const apply = useMutation({
    mutationFn: (match: SingleMatch | null) => ProjectsApi.replaceProjectSource(projectId, {
      ...debounced,
      replacement,
      files: (match ? [match.file] : selected).map(({ path, sha256 }) => ({ path, sha256 })),
      match_index: match?.index,
      preserve_local_source: azure && protect,
    }),
    onSuccess: (result) => refreshAfterEdit(result, false),
  });
  const undo = useMutation({
    mutationFn: (token: string) => ProjectsApi.undoProjectSourceReplace(projectId, token),
    onSuccess: (result) => refreshAfterEdit(result, true),
  });
  const busy = apply.isPending || undo.isPending;
  const canApply = ready && !busy && !search.isFetching && !search.isError && !search.isPlaceholderData
    && !hasDrafts && source.isSuccess && (!criteria.regex || request.replacement === previewValue);

  const updateCriteria = (update: Partial<Criteria>) => {
    setCriteria((current) => ({ ...current, ...update }));
    setExcluded(new Set());
    setCompleted(null);
    apply.reset();
    undo.reset();
  };
  const reload = () => {
    apply.reset();
    undo.reset();
    void search.refetch();
  };
  const toggleFile = (path: string, checked: boolean) => {
    setExcluded((current) => {
      const next = new Set(current);
      if (checked) next.delete(path);
      else next.add(path);
      return next;
    });
  };
  const open = (file: ProjectSourceFileMatches, match: ProjectSourceMatch) => onOpenMatch({ ...match, path: file.path });
  const waiting = Boolean(criteria.query) && (!ready || search.isPending);
  const error = apply.error ?? undo.error ?? search.error ?? history.error ?? (showReplace ? source.error : null);
  const fileCount = (count: number) => count === 1 ? tr("1 archivo", "1 file") : tr(`${count} archivos`, `${count} files`);

  return (
    <section
      className={active ? "flex min-h-0 flex-1 flex-col" : "hidden"}
      aria-label={tr("Búsqueda del proyecto", "Project search")}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          if (!busy) onClose();
        }
      }}
    >
      <div className="space-y-2.5 border-b border-line px-3 py-3">
        <div className="flex items-center gap-1 rounded-md border border-line bg-bg-input pl-2 pr-1 focus-within:border-brand-500/60">
          <Search className="h-3.5 w-3.5 shrink-0 text-brand-500" aria-hidden />
          <input
            ref={inputRef} className="h-9 min-w-0 flex-1 bg-transparent px-1.5 text-sm text-ink-primary outline-none"
            aria-label={tr("Buscar texto", "Find text")} placeholder={tr("Buscar en el proyecto", "Search in project")}
            maxLength={500} value={criteria.query} disabled={busy}
            onChange={(event) => updateCriteria({ query: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Enter" && files[0]?.examples[0]) {
                event.preventDefault();
                open(files[0], files[0].examples[0]);
              }
            }}
          />
          {([
            { key: "case_sensitive", icon: CaseSensitive, label: tr("Distinguir mayúsculas", "Match case") },
            { key: "whole_word", icon: WholeWord, label: tr("Palabra completa", "Whole word") },
            { key: "regex", icon: Regex, label: tr("Expresión regular", "Regular expression") },
          ] as const).map(({ key, icon: Icon, label }) => (
            <button key={key} type="button" aria-label={label} title={label} aria-pressed={criteria[key]} disabled={busy}
              className={`grid h-7 w-7 shrink-0 place-items-center rounded-md hover:bg-bg-hover ${criteria[key] ? "bg-brand-500/15 text-brand-600 dark:text-brand-300" : "text-ink-muted"}`}
              onClick={() => updateCriteria({ [key]: !criteria[key] })}>
              <Icon className="h-4 w-4" />
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2">
          <p role="status" className="min-w-0 text-xs text-ink-secondary">
            {waiting ? tr("Buscando…", "Searching…") : search.data
              ? tr(`${total} coincidencias · ${fileCount(files.length)}`, `${total} matches · ${fileCount(files.length)}`) : ""}
          </p>
          <div className="flex shrink-0 items-center gap-1">
            {search.data && <button type="button" title={tr("Actualizar coincidencias", "Refresh matches")} aria-label={tr("Actualizar coincidencias", "Refresh matches")}
              disabled={search.isFetching || busy} onClick={reload}
              className="grid h-7 w-7 place-items-center rounded-md text-ink-muted hover:bg-bg-hover hover:text-ink-primary">
              <RotateCw className={`h-3.5 w-3.5 ${search.isFetching ? "animate-spin" : ""}`} />
            </button>}
            <button type="button" aria-expanded={showFilters} aria-label={tr("Filtros por ruta", "Path filters")}
              title={tr("Filtros por ruta", "Path filters")} disabled={busy}
              className={`grid h-7 w-7 place-items-center rounded-md hover:bg-bg-hover ${showFilters || criteria.include || criteria.exclude ? "text-brand-600 dark:text-brand-300" : "text-ink-muted"}`}
              onClick={() => setShowFilters(!showFilters)}>
              <ListFilter className="h-4 w-4" />
            </button>
            <button type="button" aria-expanded={showReplace} disabled={busy}
              className="flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-ink-secondary hover:bg-bg-hover"
              onClick={() => setShowReplace(!showReplace)}>
              {showReplace ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              {tr("Reemplazar", "Replace")}
            </button>
          </div>
        </div>
        {showFilters && <div className="space-y-2">
          <input className="input h-8 text-xs" aria-label={tr("Incluir rutas", "Include paths")}
            placeholder={tr("Incluir rutas · src/**/*.sql", "Include paths · src/**/*.sql")}
            maxLength={500} disabled={busy} value={criteria.include} onChange={(event) => updateCriteria({ include: event.target.value })} />
          <input className="input h-8 text-xs" aria-label={tr("Excluir rutas", "Exclude paths")}
            placeholder={tr("Excluir rutas · tests/**", "Exclude paths · tests/**")}
            maxLength={500} disabled={busy} value={criteria.exclude} onChange={(event) => updateCriteria({ exclude: event.target.value })} />
          <p className="text-[11px] text-ink-muted">{tr("Separa los patrones con comas.", "Separate patterns with commas.")}</p>
        </div>}
        {showReplace && (
          <div className="space-y-2">
            <input
              className="input h-8 text-xs" aria-label={tr("Reemplazar por", "Replace with")}
              placeholder={tr("Reemplazar por", "Replace with")} maxLength={4096} value={replacement} disabled={busy}
              onChange={(event) => { setReplacement(event.target.value); setCompleted(null); apply.reset(); undo.reset(); }}
            />
            {criteria.regex && <p className="text-[11px] text-ink-muted">{tr("$1 para el primer grupo, $0 para toda la coincidencia.", "$1 for the first group, $0 for the entire match.")}</p>}
            {files.length > 0 && <label className="flex items-center gap-2 text-xs text-ink-secondary">
              <input className="accent-brand-600" type="checkbox" checked={selected.length === files.length} disabled={busy}
                onChange={(event) => setExcluded(new Set(event.target.checked ? [] : files.map((file) => file.path)))} />
              {tr("Seleccionar todos los archivos", "Select all files")}
            </label>}
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-auto py-1" aria-busy={waiting}>
        {search.data && !files.length && <p className="px-3 py-4 text-xs text-ink-muted">{tr("Sin coincidencias.", "No matches.")}</p>}
        {files.map((file, index) => (
          <FileSearchMatches key={JSON.stringify([debounced, file.path, file.sha256, request.replacement])} projectId={projectId} file={file}
            request={request} initialOpen={index < 4} replacement={showReplace ? replacement : null}
            included={!excluded.has(file.path)} busy={busy} location={location} canReplace={canApply}
            onToggleIncluded={(checked) => toggleFile(file.path, checked)} onOpen={(match) => open(file, match)}
            onReplace={(match) => { undo.reset(); apply.mutate({ file, index: match.index }); }} />
        ))}
        {Boolean(search.data?.skipped_files) && <p className="px-3 py-2 text-[11px] text-ink-muted">
          {tr(`${search.data?.skipped_files} archivo(s) fuera del alcance de edición de texto UTF-8.`, `${search.data?.skipped_files} file(s) outside UTF-8 text editing scope.`)}
        </p>}
      </div>

      {(showReplace || error || completed || history.data) && <div className="space-y-2 border-t border-line bg-bg-panel px-3 py-2.5 text-xs">
        {showReplace && azure && <label className="flex items-center gap-2 text-ink-secondary">
          <input className="accent-brand-600" type="checkbox" checked={protect || protectedSource}
            disabled={busy || protectedSource} onChange={(event) => setProtect(event.target.checked)} />
          {protectedSource ? tr("Copia local protegida", "Local copy is protected") : tr("Proteger la copia local al reemplazar", "Protect local copy when replacing")}
        </label>}
        {showReplace && azure && !protect && !protectedSource && <p className="text-amber-700 dark:text-amber-300">
          {tr("Una actualización desde Azure puede restaurar los valores del repositorio.", "An Azure update can restore the repository values.")}
        </p>}
        {(showReplace || history.data) && hasDrafts && <p className="text-amber-700 dark:text-amber-300">
          {tr("Guarda o descarta los borradores abiertos antes de cambiar los archivos.", "Save or discard open drafts before changing the files.")}
        </p>}
        {error && <p role="alert" className="text-rose-600 dark:text-rose-300">
          {orchestratorErrorMessage(error, tr("No se pudo completar la operación.", "The operation could not be completed."))}
        </p>}
        {completed && <p role="status" className="text-emerald-700 dark:text-emerald-300">
          {completed.undone
            ? tr(`Reemplazo deshecho · ${fileCount(completed.result.files.length)}`, `Replacement undone · ${fileCount(completed.result.files.length)}`)
            : `${completed.result.replacements === 1 ? tr("1 reemplazo en", "1 replacement in")
              : tr(`${completed.result.replacements} reemplazos en`, `${completed.result.replacements} replacements in`)} ${fileCount(completed.result.files.length)}.`}
        </p>}
        {history.data && <button type="button" className="btn-secondary w-full" disabled={busy || hasDrafts}
          onClick={() => { if (history.data) { apply.reset(); undo.mutate(history.data.token); } }}>
          <Undo2 className="h-4 w-4" />
          {undo.isPending ? tr("Deshaciendo…", "Undoing…") : tr("Deshacer último reemplazo", "Undo last replacement")}
        </button>}
        {showReplace && <button type="button" className="btn-primary w-full"
          disabled={!canApply || !selected.length}
          onClick={() => { undo.reset(); apply.mutate(null); }}>
          {apply.isPending ? tr("Reemplazando…", "Replacing…") : `${tr("Reemplazar en", "Replace in")} ${fileCount(selected.length)}`}
        </button>}
      </div>}
    </section>
  );
}

function FileSearchMatches({ projectId, file, request, initialOpen, replacement, included, busy, location, canReplace, onToggleIncluded, onOpen, onReplace }: {
  projectId: number;
  file: ProjectSourceFileMatches;
  request: ProjectSourceSearchRequest;
  initialOpen: boolean;
  replacement: string | null;
  included: boolean;
  busy: boolean;
  location: ProjectSearchLocation | null;
  canReplace: boolean;
  onToggleIncluded: (checked: boolean) => void;
  onOpen: (match: ProjectSourceMatch) => void;
  onReplace: (match: ProjectSourceMatch) => void;
}) {
  const tr = useTr();
  const [expanded, setExpanded] = useState(initialOpen);
  const [more, setMore] = useState<ProjectSourceMatch[]>([]);
  const matches = [...file.examples, ...more];
  const filename = file.path.split("/").at(-1) ?? file.path;
  const directory = file.path.slice(0, -(filename.length + 1));
  const load = useMutation({
    mutationFn: () => ProjectsApi.pageProjectSourceMatches(projectId, {
      ...request, path: file.path, sha256: file.sha256, offset: matches.length,
    }),
    onSuccess: (page) => setMore((current) => [...current, ...page]),
  });

  return (
    <div className="border-b border-line/65 last:border-b-0">
      <div className="flex min-h-9 min-w-0 items-center gap-1.5 px-2 hover:bg-bg-hover">
        <button type="button" aria-expanded={expanded} aria-label={tr(`Coincidencias en ${file.path}`, `Matches in ${file.path}`)}
          className="grid h-6 w-6 shrink-0 place-items-center rounded text-ink-muted hover:bg-bg-panel" onClick={() => setExpanded(!expanded)}>
          {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </button>
        {replacement !== null && <input className="accent-brand-600" type="checkbox" checked={included} disabled={busy}
          aria-label={tr(`Incluir ${file.path}`, `Include ${file.path}`)} onChange={(event) => onToggleIncluded(event.target.checked)} />}
        <button type="button" title={file.path} aria-label={tr(`Abrir ${file.path}`, `Open ${file.path}`)}
          className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 text-left text-xs" onClick={() => onOpen(file.examples[0])}>
          <FileCode2 className="h-3.5 w-3.5 shrink-0 text-brand-500" aria-hidden />
          <span className="truncate font-semibold text-ink-primary">{filename}</span>
          {directory && <span className="min-w-0 truncate text-[10px] text-ink-muted">{directory}</span>}
        </button>
        <span className="shrink-0 rounded-md bg-bg-input px-1.5 text-[10px] font-semibold tabular-nums text-ink-secondary">{file.count}</span>
      </div>
      {expanded && <div className="pb-1">
        {matches.map((match) => {
          const from = match.preview_start;
          const to = from + match.preview_length;
          const chosen = location?.path === file.path && location.index === match.index
            && location.line === match.line && location.column === match.column;
          return <div key={match.index}
            className={`flex items-stretch border-l-2 hover:bg-bg-hover ${chosen ? "border-brand-500 bg-brand-500/10" : "border-transparent"}`}>
            <button type="button"
              aria-label={tr(`Abrir ${filename}, línea ${match.line}, columna ${match.column}`, `Open ${filename}, line ${match.line}, column ${match.column}`)}
              aria-current={chosen ? "location" : undefined}
              className="grid min-w-0 flex-1 grid-cols-[2.1rem_minmax(0,1fr)] gap-2 py-1.5 pl-4 pr-2 text-left text-[11px]"
              onClick={() => onOpen(match)}>
            <span className="text-right tabular-nums text-ink-muted">{match.line}</span>
            <span title={match.before} className="truncate whitespace-pre font-mono text-ink-secondary">
              {match.before.slice(0, from)}
              {match.length ? <mark className={`rounded-sm bg-brand-500/20 text-ink-primary ${replacement !== null && included ? "line-through" : ""}`}>{match.before.slice(from, to)}</mark>
                : <span className="inline-block h-3 w-0.5 bg-brand-500 align-middle" />}
              {replacement !== null && included && <span className="bg-emerald-500/15 text-emerald-800 dark:text-emerald-200">
                {request.regex ? match.replacement_preview : replacement}
              </span>}
              {match.before.slice(to)}
            </span>
            </button>
            {replacement !== null && <button type="button" disabled={!canReplace}
              aria-label={tr(`Reemplazar coincidencia en ${filename}, línea ${match.line}, columna ${match.column}`, `Replace match in ${filename}, line ${match.line}, column ${match.column}`)}
              title={tr("Reemplazar esta coincidencia", "Replace this match")}
              className="grid w-8 shrink-0 place-items-center text-ink-muted hover:bg-bg-panel hover:text-brand-600 disabled:opacity-40"
              onClick={() => onReplace(match)}>
              <Replace className="h-3.5 w-3.5" />
            </button>}
          </div>;
        })}
        {matches.length < file.count && <button type="button" disabled={load.isPending}
          className="ml-12 px-2 py-1 text-xs font-medium text-brand-600 hover:underline dark:text-brand-300" onClick={() => load.mutate()}>
          {load.isPending ? tr("Cargando…", "Loading…") : tr(`Ver más (${file.count - matches.length})`, `Show more (${file.count - matches.length})`)}
        </button>}
        {load.error && <p className="px-3 py-1 text-xs text-rose-600 dark:text-rose-300" role="alert">
          {orchestratorErrorMessage(load.error, tr("No se pudieron cargar más coincidencias.", "Could not load more matches."))}
        </p>}
      </div>}
    </div>
  );
}
