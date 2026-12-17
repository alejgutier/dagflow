import { T, useTr } from "../../../lib/i18n";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Database,
  File,
  FileCode2,
  FileJson2,
  FileText,
  Folder,
  FolderOpen,
  Loader2,
  MoreVertical,
  RefreshCw,
  Save,
  Search,
} from "lucide-react";

import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { ProjectsApi } from "../../../lib/api";
import {
  parseNodeExecutionSource,
  renderNodeExecutionSource,
  type NodeOrchestratorStepSnapshot,
} from "../../../lib/nodeOrchestratorPlan";
import type {
  ProjectOrchestratorTreeMutation,
  ProjectOrchestratorTreeEntry,
  ProjectOrchestratorTreeFile,
} from "../../../lib/types";
import { orchestratorErrorMessage } from "./ProjectOrchestratorEditors";
import { ProjectSourceSearch, type ProjectSearchLocation } from "./ProjectSourceSearch";
import type { EditorRevealRange } from "../../Workflows/FlowEditor/components/HighlightedCodeEditor";
import {
  ProjectTreeContextMenu,
  type ProjectTreeMenuTarget,
} from "./ProjectTreeContextMenu";
import {
  ProjectTreeEntryDialog,
  type ProjectTreeEntryDialogState,
} from "./ProjectTreeEntryDialog";

const TREE_REFRESH_MS = 60_000;

const PythonCodeEditor = lazy(() =>
  import("../../Workflows/FlowEditor/components/CodeEditors").then((module) => ({
    default: module.PythonCodeEditor,
  })),
);
const JsonCodeEditor = lazy(() =>
  import("../../Workflows/FlowEditor/components/CodeEditors").then((module) => ({
    default: module.JsonCodeEditor,
  })),
);
const SqlCodeEditor = lazy(() =>
  import("../../Workflows/FlowEditor/components/CodeEditors").then((module) => ({
    default: module.SqlCodeEditor,
  })),
);
const TextCodeEditor = lazy(() =>
  import("../../Workflows/FlowEditor/components/CodeEditors").then((module) => ({
    default: module.TextCodeEditor,
  })),
);

type TreeMutationCommand =
  | { action: "create"; directory: string; name: string }
  | { action: "rename"; path: string; name: string }
  | { action: "duplicate"; path: string }
  | { action: "delete"; path: string };

function pathIsWithin(path: string, parent: string) {
  return path === parent || path.startsWith(`${parent}/`);
}

function replacePathRoot(path: string, previousRoot: string, nextRoot: string) {
  return pathIsWithin(path, previousRoot)
    ? `${nextRoot}${path.slice(previousRoot.length)}`
    : path;
}

function flattenFiles(entries: ProjectOrchestratorTreeEntry[]) {
  const files: ProjectOrchestratorTreeEntry[] = [];
  const visit = (entry: ProjectOrchestratorTreeEntry) => {
    if (entry.kind === "file") files.push(entry);
    else entry.children.forEach(visit);
  };
  entries.forEach(visit);
  return files;
}

function parentDirectories(path: string) {
  const parts = path.split("/");
  return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join("/"));
}

function preferredFile(
  files: ProjectOrchestratorTreeEntry[],
  selectedStepName: string,
) {
  const stepFile = `${selectedStepName}.py`.toLowerCase();
  return (
    files.find((entry) => entry.editable && entry.name.toLowerCase() === stepFile) ??
    files.find((entry) => entry.editable && entry.name.toLowerCase() === "ejecucion.py") ??
    files.find((entry) => entry.editable) ??
    files[0] ??
    null
  );
}

function languageIcon(entry: ProjectOrchestratorTreeEntry) {
  if (entry.kind === "directory") return Folder;
  if (entry.language === "python") return FileCode2;
  if (entry.language === "json") return FileJson2;
  if (entry.language === "sql") return Database;
  if (["markdown", "text", "yaml", "toml"].includes(entry.language ?? "")) return FileText;
  return File;
}

export function ProjectStructureExplorer({
  projectId,
  selectedStepName,
  impactCount,
  active,
  searchOpen,
  onSearchOpenChange,
  hasDrafts,
  onDirtyChange,
  nodeExecutionSteps,
  onNodeExecutionStepsChange,
}: {
  projectId: number;
  selectedStepName: string;
  impactCount: number;
  active: boolean;
  searchOpen: boolean;
  onSearchOpenChange: (open: boolean) => void;
  hasDrafts: boolean;
  onDirtyChange: (dirty: boolean, detail?: string) => void;
  nodeExecutionSteps?: NodeOrchestratorStepSnapshot[];
  onNodeExecutionStepsChange?: (steps: NodeOrchestratorStepSnapshot[]) => void;
}) {
  const tr = useTr();
  const qc = useQueryClient();
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [value, setValue] = useState("");
  const [sha, setSha] = useState("");
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [externalConflict, setExternalConflict] = useState<ProjectOrchestratorTreeFile | null>(null);
  const [menuTarget, setMenuTarget] = useState<ProjectTreeMenuTarget | null>(null);
  const [entryDialog, setEntryDialog] = useState<ProjectTreeEntryDialogState>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProjectOrchestratorTreeEntry | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [revealBusy, setRevealBusy] = useState(false);
  const [treeRefreshBusy, setTreeRefreshBusy] = useState(false);
  const [location, setLocation] = useState<ProjectSearchLocation | null>(null);
  const [nodeExecutionDraft, setNodeExecutionDraft] = useState("");
  const [nodeExecutionError, setNodeExecutionError] = useState<string | null>(null);
  const loadedPathRef = useRef<string | null>(null);
  const loadedShaRef = useRef("");
  const loadedContentRef = useRef("");
  const dirtyRef = useRef(false);
  const suggestedStepRef = useRef<string | null>(null);
  const observedTreeFileRef = useRef<{ path: string | null; modifiedAt: number | null }>({
    path: null,
    modifiedAt: null,
  });

  const tree = useQuery({
    queryKey: ["project-orchestrator-tree", projectId],
    queryFn: () => ProjectsApi.orchestratorTree(projectId),
    enabled: active,
    staleTime: 12_000,
    refetchInterval: active ? TREE_REFRESH_MS : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
  });
  const refreshTree = useCallback(async () => {
    setTreeRefreshBusy(true);
    try {
      const refreshed = await ProjectsApi.orchestratorTree(projectId, true);
      qc.setQueryData(["project-orchestrator-tree", projectId], refreshed);
      setMutationError(null);
    } catch (error) {
      setMutationError(orchestratorErrorMessage(error, "No se pudo actualizar la estructura del proyecto."));
    } finally {
      setTreeRefreshBusy(false);
    }
  }, [projectId, qc]);
  const files = useMemo(() => flattenFiles(tree.data?.entries ?? []), [tree.data?.entries]);
  const treeEntry = useMemo(
    () => files.find((entry) => entry.path === selectedPath) ?? null,
    [files, selectedPath],
  );

  const source = useQuery({
    queryKey: ["project-orchestrator-tree-file", projectId, selectedPath],
    queryFn: () => ProjectsApi.orchestratorTreeFile(projectId, selectedPath!),
    enabled: active && Boolean(selectedPath && (treeEntry?.editable || location?.path === selectedPath)),
    staleTime: 10_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
  });
  const selectedEntry: ProjectOrchestratorTreeEntry | null = treeEntry ?? (source.data ? {
    path: source.data.path, name: source.data.name, kind: "file", language: source.data.language,
    editable: source.data.editable, bytes: source.data.bytes, modified_at: source.data.modified_at, children: [],
  } : null);
  const nodeExecutionPreviewAvailable = Boolean(
    nodeExecutionSteps && selectedEntry?.name.toLowerCase().match(/^ejecuci[oó]n\.py$/),
  );
  const showSharedSearchSource = nodeExecutionPreviewAvailable && location?.path === selectedPath;
  const nodeExecutionPreviewActive = nodeExecutionPreviewAvailable && !showSharedSearchSource;
  const generatedNodeExecution = useMemo(
    () => renderNodeExecutionSource(value, nodeExecutionSteps),
    [nodeExecutionSteps, value],
  );
  const editorValue = nodeExecutionPreviewActive ? nodeExecutionDraft : value;
  const loaded = Boolean(selectedPath && loadedPathRef.current === selectedPath);
  const revealRange = useMemo<EditorRevealRange | undefined>(() => {
    if (!location || location.path !== selectedPath || !loaded) return undefined;
    return {
      line: location.line, column: location.column, length: location.length,
      text: location.before.slice(location.preview_start, location.preview_start + location.preview_length),
    };
  }, [loaded, location, selectedPath]);

  useEffect(() => {
    setNodeExecutionDraft(generatedNodeExecution);
    setNodeExecutionError(null);
  }, [generatedNodeExecution]);

  const setEditorDirty = useCallback((next: boolean) => {
    dirtyRef.current = next;
    setDirty(next);
    const path = loadedPathRef.current ?? selectedPath;
    onDirtyChange(next, next && path ? `Estructura · ${path}` : undefined);
  }, [onDirtyChange, selectedPath]);

  const hydrate = useCallback((file: ProjectOrchestratorTreeFile, message: string | null) => {
    setValue(file.content);
    setSha(file.sha256);
    loadedPathRef.current = file.path;
    loadedShaRef.current = file.sha256;
    loadedContentRef.current = file.content;
    setExternalConflict(null);
    setEditorDirty(false);
    setNotice(message);
  }, [setEditorDirty]);

  const resetEditor = useCallback((nextPath: string | null = null) => {
    setEditorDirty(false);
    setNotice(null);
    setExternalConflict(null);
    loadedPathRef.current = null;
    loadedShaRef.current = "";
    loadedContentRef.current = "";
    setValue("");
    setSha("");
    setSelectedPath(nextPath);
  }, [setEditorDirty]);

  useEffect(() => {
    if (!files.length) return;
    const shouldSuggest = !selectedPath || suggestedStepRef.current !== selectedStepName;
    if (!shouldSuggest) return;
    const preferred = preferredFile(files, selectedStepName);
    if (!preferred) return;
    suggestedStepRef.current = selectedStepName;
    setSelectedPath(preferred.path);
    setExpanded((current) => {
      const next = new Set(current);
      parentDirectories(preferred.path).forEach((path) => next.add(path));
      return next;
    });
  }, [files, selectedPath, selectedStepName]);

  useEffect(() => {
    const remote = source.data;
    if (!remote) return;
    if (loadedPathRef.current !== remote.path) {
      hydrate(remote, null);
      return;
    }
    if (loadedShaRef.current === remote.sha256) return;
    if (dirtyRef.current) {
      setExternalConflict(remote);
      setNotice("El archivo cambió fuera de Dagflow. Tu borrador local permanece intacto.");
      return;
    }
    hydrate(remote, "Actualizado en tiempo real desde el sistema de archivos.");
  }, [hydrate, source.data]);

  useEffect(() => {
    const current = {
      path: selectedPath,
      modifiedAt: treeEntry?.modified_at ?? null,
    };
    const previous = observedTreeFileRef.current;
    observedTreeFileRef.current = current;
    if (
      !active ||
      !current.path ||
      current.path !== previous.path ||
      current.modifiedAt === null ||
      previous.modifiedAt === null ||
      current.modifiedAt === previous.modifiedAt
    ) {
      return;
    }
    void source.refetch();
  }, [active, treeEntry?.modified_at, selectedPath, source.refetch]);

  const save = useMutation({
    mutationFn: async () => {
      if (!selectedPath) throw new Error("Selecciona un archivo editable.");
      return ProjectsApi.saveOrchestratorTreeFile(projectId, selectedPath, {
        content: value,
        expected_sha256: sha,
      });
    },
    onMutate: () => setNotice("Guardando..."),
    onSuccess: (result) => {
      qc.setQueryData(["project-orchestrator-tree-file", projectId, result.path], result);
      hydrate(result, "Archivo guardado.");
      qc.invalidateQueries({ queryKey: ["project-orchestrator-tree", projectId] });
      qc.invalidateQueries({ queryKey: ["project-orchestrator-studio", projectId] });
      qc.invalidateQueries({ queryKey: ["project-orchestrator", projectId] });
    },
    onError: (error) => setNotice(orchestratorErrorMessage(error, "No se pudo guardar el archivo.")),
  });

  const treeMutation = useMutation<ProjectOrchestratorTreeMutation, unknown, TreeMutationCommand>({
    mutationFn: (command) => {
      if (command.action === "create") {
        return ProjectsApi.createOrchestratorTreeFile(projectId, {
          directory: command.directory,
          name: command.name,
        });
      }
      if (command.action === "rename") {
        return ProjectsApi.renameOrchestratorTreeEntry(projectId, {
          path: command.path,
          name: command.name,
        });
      }
      if (command.action === "duplicate") {
        return ProjectsApi.duplicateOrchestratorTreeEntry(projectId, command.path);
      }
      return ProjectsApi.deleteOrchestratorTreeEntry(projectId, command.path);
    },
    onMutate: () => setMutationError(null),
    onSuccess: async (result, command) => {
      setMenuTarget(null);
      setEntryDialog(null);
      setDeleteTarget(null);

      if (command.action === "create") {
        resetEditor(result.path);
        setExpanded((current) => {
          const next = new Set(current);
          parentDirectories(result.path).forEach((path) => next.add(path));
          return next;
        });
        setNotice(`Archivo ${result.name} creado.`);
      } else if (command.action === "rename") {
        const previousPath = result.previous_path ?? command.path;
        const currentPath = selectedPath;
        if (currentPath && pathIsWithin(currentPath, previousPath)) {
          resetEditor(replacePathRoot(currentPath, previousPath, result.path));
        }
        setExpanded((current) => new Set(
          Array.from(current).map((path) => replacePathRoot(path, previousPath, result.path)),
        ));
        setNotice(`${result.kind === "directory" ? "Carpeta" : "Archivo"} renombrado.`);
      } else if (command.action === "duplicate") {
        if (result.kind === "file") resetEditor(result.path);
        else setExpanded((current) => new Set([...current, result.path]));
        setNotice(`${result.kind === "directory" ? "Carpeta" : "Archivo"} duplicado como ${result.name}.`);
      } else {
        if (selectedPath && pathIsWithin(selectedPath, command.path)) resetEditor(null);
        setExpanded((current) => new Set(
          Array.from(current).filter((path) => !pathIsWithin(path, command.path)),
        ));
        setNotice(`${result.kind === "directory" ? "Carpeta" : "Archivo"} eliminado.`);
      }

      qc.removeQueries({ queryKey: ["project-orchestrator-tree-file", projectId] });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["project-orchestrator-tree", projectId] }),
        qc.invalidateQueries({ queryKey: ["project-orchestrator-studio", projectId] }),
        qc.invalidateQueries({ queryKey: ["project-orchestrator", projectId] }),
      ]);
    },
    onError: (error) => {
      setMutationError(orchestratorErrorMessage(error, "No se pudo modificar la estructura del proyecto."));
    },
  });

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!active || nodeExecutionPreviewActive || !dirtyRef.current || save.isPending) return;
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      save.mutate();
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [active, nodeExecutionPreviewActive, save]);

  const openFilePath = (path: string) => {
    if (path === selectedPath) return true;
    if (save.isPending || (dirtyRef.current && !window.confirm("Hay cambios sin guardar. ¿Descartarlos y abrir otro archivo?"))) return false;
    resetEditor(path);
    setExpanded((current) => {
      const next = new Set(current);
      parentDirectories(path).forEach((directory) => next.add(directory));
      return next;
    });
    return true;
  };

  const closeSearch = () => {
    onSearchOpenChange(false);
    setLocation(null);
  };

  const discardAndLoadExternal = () => {
    if (!externalConflict) return;
    hydrate(externalConflict, "Versión externa cargada.");
  };

  const revealEntry = async (entry: ProjectOrchestratorTreeEntry | null) => {
    setRevealBusy(true);
    setMutationError(null);
    try {
      await ProjectsApi.revealOrchestratorTreeEntry(projectId, entry?.path ?? "");
      setMenuTarget(null);
    } catch (error) {
      setMutationError(orchestratorErrorMessage(error, "No se pudo abrir la ubicación en el explorador de archivos."));
    } finally {
      setRevealBusy(false);
    }
  };

  const hasDirtyEntryWithin = (entry: ProjectOrchestratorTreeEntry) => (
    dirtyRef.current && Boolean(selectedPath && pathIsWithin(selectedPath, entry.path))
  );

  const requestRename = (entry: ProjectOrchestratorTreeEntry) => {
    if (hasDirtyEntryWithin(entry) && !window.confirm(
      "Hay cambios sin guardar dentro de esta ubicación. Si continúas, se descartará el borrador al completar el cambio de nombre.",
    )) return;
    setMutationError(null);
    setMenuTarget(null);
    setEntryDialog({ mode: "rename", entry });
  };

  const requestDuplicate = (entry: ProjectOrchestratorTreeEntry) => {
    if (hasDirtyEntryWithin(entry) && !window.confirm(
      "El duplicado usará la última versión guardada y no incluirá el borrador abierto. ¿Continuar?",
    )) return;
    setMenuTarget(null);
    treeMutation.mutate({ action: "duplicate", path: entry.path });
  };

  const requestDelete = (entry: ProjectOrchestratorTreeEntry) => {
    setMutationError(null);
    setMenuTarget(null);
    setDeleteTarget(entry);
  };

  const submitEntryDialog = (name: string) => {
    if (!entryDialog) return;
    if (entryDialog.mode === "create") {
      treeMutation.mutate({
        action: "create",
        directory: entryDialog.parent?.path ?? "",
        name,
      });
      return;
    }
    treeMutation.mutate({ action: "rename", path: entryDialog.entry.path, name });
  };

  if (tree.isLoading) {
    return <div className="flex h-full items-center justify-center gap-2 text-sm text-ink-secondary"><Loader2 className="h-5 w-5 animate-spin text-brand-400" /><T es={"Leyendo estructura del proyecto..."} en={"Reading project structure..."} /></div>;
  }
  if (tree.isError || !tree.data) {
    return <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-400"><T es={"No se pudo leer la estructura del proyecto."} en={"Could not read the project structure."} /></div>;
  }

  const treeBusy = treeMutation.isPending || revealBusy;

  return (
    <>
    <div className={`grid h-full min-h-0 min-w-0 grid-cols-1 grid-rows-[minmax(0,0.85fr)_minmax(0,1fr)] overflow-hidden rounded-md border border-line bg-bg-base/35 lg:grid-rows-1 ${searchOpen ? "lg:grid-cols-[minmax(255px,330px)_minmax(0,1fr)]" : "lg:grid-cols-[minmax(240px,290px)_minmax(0,1fr)]"}`}>
      <aside className="flex min-h-0 min-w-0 flex-col border-b border-line bg-bg-base/65 lg:border-b-0 lg:border-r">
        <div className="flex min-h-12 items-center justify-between gap-2 border-b border-line px-3 py-2">
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-ink-primary" title={tree.data.root_label}>
              {searchOpen ? tr("Buscar en el proyecto", "Search project") : tree.data.root_label}
            </div>
            <div className="mt-0.5 truncate text-[10px] text-ink-muted">
              {searchOpen ? tree.data.root_label : <>{tree.data.total_files} <T es={"archivos"} en={"files"} /></>}
            </div>
          </div>
          {searchOpen ? (
            <button type="button" className="btn-ghost shrink-0" onClick={closeSearch}>
              <FolderOpen className="h-4 w-4" /> {tr("Archivos", "Files")}
            </button>
          ) : (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              className="btn-secondary"
              title={tr("Buscar y reemplazar en el proyecto", "Find and replace in project")}
              aria-label={tr("Buscar y reemplazar en el proyecto", "Find and replace in project")}
              onClick={() => onSearchOpenChange(true)}
            >
              <Search className="h-4 w-4" />
            </button>
            <button type="button" className="btn-secondary" disabled={treeRefreshBusy} onClick={() => void refreshTree()} title={tr("Actualizar estructura", "Update structure")} aria-label={tr("Actualizar estructura", "Update structure")}>
              <RefreshCw className={`h-4 w-4 ${tree.isFetching || treeRefreshBusy ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              className="btn-secondary"
              title={tr("Acciones del proyecto", "Project actions")}
              aria-label={tr("Acciones del proyecto", "Project actions")}
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                setMenuTarget({ entry: null, x: rect.right, y: rect.bottom + 4 });
              }}
            >
              <MoreVertical className="h-4 w-4" />
            </button>
          </div>
          )}
        </div>
        <ProjectSourceSearch
          projectId={projectId}
          active={active && searchOpen}
          hasDrafts={hasDrafts || dirty || save.isPending}
          location={location}
          onOpenMatch={(match) => {
            if (openFilePath(match.path)) setLocation({ ...match });
          }}
          onClose={closeSearch}
        />
        {mutationError && !searchOpen && !entryDialog && !deleteTarget ? (
          <div className="border-b border-rose-500/25 bg-rose-500/10 px-3 py-2 text-[10px] leading-4 text-rose-300">
            {mutationError}
          </div>
        ) : null}
        <div
          className={searchOpen ? "hidden" : "min-h-0 flex-1 overflow-auto py-2"}
          data-testid="project-structure-tree"
          onContextMenu={(event) => {
            if (event.target !== event.currentTarget) return;
            event.preventDefault();
            setMenuTarget({ entry: null, x: event.clientX, y: event.clientY });
          }}
        >
          {tree.data.entries.map((entry) => (
            <TreeRow
              key={entry.path}
              entry={entry}
              depth={0}
              expanded={expanded}
              selectedPath={selectedPath}
              onToggle={(path) => setExpanded((current) => {
                const next = new Set(current);
                if (next.has(path)) next.delete(path);
                else next.add(path);
                return next;
              })}
              onOpen={(file) => {
                if (openFilePath(file.path)) setLocation(null);
              }}
              onContextMenu={(event, targetEntry) => {
                event.preventDefault();
                event.stopPropagation();
                setMenuTarget({ entry: targetEntry, x: event.clientX, y: event.clientY });
              }}
            />
          ))}
          {!tree.data.entries.length ? <div className="px-4 py-8 text-center text-xs text-ink-muted"><T es={"El proyecto no contiene archivos visibles."} en={"The project does not contain visible files."} /></div> : null}
        </div>
        {tree.data.truncated && !searchOpen ? (
          <div className="border-t border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[10px] text-amber-300"><T es={"Vista limitada a los primeros archivos del proyecto."} en={"View limited to the first files in the project."} /></div>
        ) : null}
      </aside>

      <section className="flex min-h-0 min-w-0 flex-col bg-bg-panel">
        {!selectedPath ? (
          <div className="flex h-full items-center justify-center px-8 text-center text-sm text-ink-muted"><T es={"Selecciona un archivo en la estructura para inspeccionarlo."} en={"Select a file in the structure to inspect it."} /></div>
        ) : treeEntry && !treeEntry.editable ? (
          <div className="flex h-full items-center justify-center px-8 text-center text-sm text-ink-muted"><T es={"Este archivo no es editable desde Dagflow."} en={"This file is not editable from Dagflow."} /></div>
        ) : source.isError ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center text-sm text-rose-400">
            <span><T es={"No se pudo abrir"} en={"Could not open"} /> {selectedEntry?.name ?? selectedPath}.</span>
            <button type="button" className="btn-secondary" onClick={() => source.refetch()}>
              <RefreshCw className="h-4 w-4" /><T es={"Reintentar"} en={"Retry"} />
            </button>
          </div>
        ) : source.isLoading || !source.data || !selectedEntry ? (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-ink-secondary"><Loader2 className="h-5 w-5 animate-spin text-brand-400" /><T es={"Abriendo"} en={"Opening"} /> {selectedEntry?.name ?? selectedPath}...</div>
        ) : (
          <>
            <div className="flex min-h-14 flex-wrap items-center justify-between gap-3 border-b border-line bg-bg-input px-4 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <FileIcon entry={selectedEntry} className="h-4 w-4 shrink-0 text-brand-400" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold text-ink-primary">
                      {selectedEntry.name}{nodeExecutionPreviewActive ? tr(" · vista del nodo", " · node view") : ""}
                    </span>
                    {dirty ? <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" title={tr("Cambios sin guardar", "Unsaved changes")} /> : null}
                  </div>
                  <div className="truncate font-mono text-[10px] text-ink-muted" title={selectedEntry.path}>{selectedEntry.path}</div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {revealRange && <span className="text-xs tabular-nums text-ink-secondary">
                  {tr(`Línea ${revealRange.line} · Columna ${revealRange.column}`, `Line ${revealRange.line} · Column ${revealRange.column}`)}
                </span>}
                {!nodeExecutionPreviewActive && !showSharedSearchSource ? (
                  <button type="button" className="btn-primary" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
                    {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{save.isPending ? "Guardando..." : tr("Guardar", "Keep")}
                  </button>
                ) : null}
              </div>
            </div>
            {externalConflict ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-300">
                <span className="inline-flex items-center gap-2"><AlertTriangle className="h-4 w-4" /><T es={"VS Code cambió este archivo. Conservamos tu borrador para evitar pérdida de trabajo."} en={"VS Code changed this file. We keep your draft to avoid loss of work."} /></span>
                <button type="button" className="btn-secondary" onClick={discardAndLoadExternal}><T es={"Cargar versión externa"} en={"Load external version"} /></button>
              </div>
            ) : null}
            {nodeExecutionPreviewActive ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sky-500/30 bg-sky-500/10 px-4 py-2 text-xs text-sky-700 dark:text-sky-200">
                <T es={"Ejecución efectiva de este nodo: comentarios y orden se sincronizan con su plan independiente. La plantilla compartida se administra desde Proyectos."} en={"Effective execution of this node: comments and order are synchronized with its independent plan. The shared template is managed from Projects."} />
              </div>
            ) : null}
            {showSharedSearchSource && <div className="border-b border-line px-4 py-2 text-xs text-ink-secondary">
              {tr("Archivo del proyecto · solo lectura desde el nodo", "Project file · read-only from the node")}
            </div>}
            <div className="min-h-0 flex-1 overflow-hidden p-3">
              <Suspense fallback={<EditorLoadingFallback />}>
                <StructureEditor
                  key={`${projectId}:${source.data.path}`}
                  language={source.data.language}
                  value={editorValue}
                  disabled={showSharedSearchSource}
                  revealRange={revealRange}
                  onChange={(next) => {
                    if (nodeExecutionPreviewActive) {
                      setNodeExecutionDraft(next);
                      const parsed = parseNodeExecutionSource(next, generatedNodeExecution, nodeExecutionSteps);
                      setNodeExecutionError(parsed.error);
                      if (parsed.steps) {
                        onNodeExecutionStepsChange?.(parsed.steps);
                        setNodeExecutionDraft(renderNodeExecutionSource(value, parsed.steps));
                      }
                      return;
                    }
                    setValue(next);
                    setEditorDirty(next !== loadedContentRef.current);
                    setNotice(null);
                  }}
                />
              </Suspense>
            </div>
            <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 border-t border-line bg-bg-input px-3 py-1.5 text-xs text-ink-secondary">
              <span>{nodeExecutionPreviewActive
                ? nodeExecutionError ?? tr("Lista steps sincronizada con la configuración independiente del nodo.", "Steps list synchronized with node-independent configuration.")
                : notice ?? tr("Sincronización externa activa.", "External synchronization active.")}</span>
              <span className="font-mono text-[10px] text-ink-muted">
                {nodeExecutionPreviewActive
                  ? tr(`${editorValue.length} bytes · vista virtual del nodo`, `${editorValue.length} bytes · virtual view of the node`)
                  : tr(`${source.data.bytes} bytes · Ctrl/Cmd + S${impactCount > 0 ? tr(` · ${impactCount} nodo(s) usan este proyecto`, `· ${impactCount} node(s) use this project`) : ""}`, `${source.data.bytes} bytes · Ctrl/Cmd + S${impactCount > 0 ? tr(` · ${impactCount} nodo(s) usan este proyecto`, `· ${impactCount} node(s) use this project`) : ""}`)}
              </span>
            </div>
          </>
        )}
      </section>
    </div>
    <ProjectTreeContextMenu
      target={menuTarget}
      busy={treeBusy}
      onClose={() => setMenuTarget(null)}
      onCreateFile={(entry) => {
        setMutationError(null);
        setMenuTarget(null);
        setEntryDialog({ mode: "create", parent: entry });
      }}
      onReveal={revealEntry}
      onRename={requestRename}
      onDuplicate={requestDuplicate}
      onDelete={requestDelete}
    />
    <ProjectTreeEntryDialog
      state={entryDialog}
      busy={treeMutation.isPending}
      impactCount={impactCount}
      error={mutationError}
      onClose={() => {
        if (treeMutation.isPending) return;
        setEntryDialog(null);
        setMutationError(null);
      }}
      onSubmit={submitEntryDialog}
    />
    <ConfirmDialog
      open={Boolean(deleteTarget)}
      title={deleteTarget?.kind === "directory" ? tr("Eliminar carpeta", "Delete folder") : tr("Eliminar archivo", "Delete file")}
      description={deleteTarget
        ? tr(`${deleteTarget.kind === "directory" ? tr("La carpeta", "The folder") : tr("El archivo", "The file")} “${deleteTarget.name}” se eliminará del proyecto${deleteTarget.kind === "directory" ? " junto con todo su contenido" : ""}. Esta acción no se puede deshacer.${hasDirtyEntryWithin(deleteTarget) ? tr(" También se descartarán los cambios sin guardar abiertos en esta ubicación.", "Any unsaved changes open in this location will also be discarded.") : ""}${mutationError ? `\n\n${mutationError}` : ""}`, `${deleteTarget.kind === "directory" ? tr("La carpeta", "The folder") : tr("El archivo", "The file")} “${deleteTarget.name}” will be removed from project${deleteTarget.kind === "directory" ? " junto con todo su contenido" : ""}. This action cannot be undone.${hasDirtyEntryWithin(deleteTarget) ? tr(" También se descartarán los cambios sin guardar abiertos en esta ubicación.", "Any unsaved changes open in this location will also be discarded.") : ""}${mutationError ? `\n\n${mutationError}` : ""}`)
        : ""}
      confirmLabel={treeMutation.isPending ? "Eliminando..." : tr("Eliminar", "Eliminate")}
      tone="danger"
      loading={treeMutation.isPending}
      onCancel={() => {
        if (treeMutation.isPending) return;
        setDeleteTarget(null);
        setMutationError(null);
      }}
      onConfirm={() => {
        if (deleteTarget) treeMutation.mutate({ action: "delete", path: deleteTarget.path });
      }}
    />
    </>
  );
}

function TreeRow({
  entry,
  depth,
  expanded,
  selectedPath,
  onToggle,
  onOpen,
  onContextMenu,
}: {
  entry: ProjectOrchestratorTreeEntry;
  depth: number;
  expanded: Set<string>;
  selectedPath: string | null;
  onToggle: (path: string) => void;
  onOpen: (entry: ProjectOrchestratorTreeEntry) => void;
  onContextMenu: (event: ReactMouseEvent<HTMLButtonElement>, entry: ProjectOrchestratorTreeEntry) => void;
}) {
  const isDirectory = entry.kind === "directory";
  const isExpanded = expanded.has(entry.path);
  const Icon = isDirectory ? (isExpanded ? FolderOpen : Folder) : languageIcon(entry);
  return (
    <>
      <button
        type="button"
        className={`flex h-8 w-full min-w-max items-center gap-1.5 pr-3 text-left text-xs transition-colors ${selectedPath === entry.path ? "bg-brand-500/15 text-brand-300" : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"}`}
        style={{ paddingLeft: `${10 + depth * 16}px` }}
        onClick={() => (isDirectory ? onToggle(entry.path) : onOpen(entry))}
        onContextMenu={(event) => onContextMenu(event, entry)}
        title={entry.path}
      >
        {isDirectory ? (isExpanded ? <ChevronDown className="h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0" />) : <span className="w-3.5 shrink-0" />}
        <Icon className={`h-4 w-4 shrink-0 ${isDirectory ? "text-brand-400" : "text-ink-muted"}`} />
        <span className="truncate">{entry.name}</span>
      </button>
      {isDirectory && isExpanded ? entry.children.map((child) => (
        <TreeRow key={child.path} entry={child} depth={depth + 1} expanded={expanded} selectedPath={selectedPath} onToggle={onToggle} onOpen={onOpen} onContextMenu={onContextMenu} />
      )) : null}
    </>
  );
}

function FileIcon({ entry, className }: { entry: ProjectOrchestratorTreeEntry; className?: string }) {
  const Icon = languageIcon(entry);
  return <Icon className={className} />;
}

function StructureEditor({
  language,
  value,
  disabled,
  revealRange,
  onChange,
}: {
  language: string;
  value: string;
  disabled?: boolean;
  revealRange?: EditorRevealRange;
  onChange: (value: string) => void;
}) {
  const common = {
    value,
    onChange,
    disabled,
    revealRange,
    activeLineRange: revealRange ? { start: revealRange.line, end: revealRange.line } : null,
    minHeightClass: "min-h-0 h-full",
    softWrap: false,
    alwaysShowScrollbars: true,
  };
  if (language === "python") return <PythonCodeEditor {...common} />;
  if (language === "json") return <JsonCodeEditor {...common} />;
  if (language === "sql") return <SqlCodeEditor {...common} />;
  return <TextCodeEditor {...common} languageLabel={language} />;
}

function EditorLoadingFallback() {
  return (
    <div className="flex h-full items-center justify-center gap-2 text-sm text-ink-secondary">
      <Loader2 className="h-5 w-5 animate-spin text-brand-400" />
      <T es={"Preparando editor..."} en={"Preparing editor..."} />
    </div>
  );
}
