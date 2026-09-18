import { T, useTr } from "../../../lib/i18n";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, FileJson2, FileCode2, Loader2, Save } from "lucide-react";

import { ProjectsApi } from "../../../lib/api";
import type { ProjectOrchestratorFile, ProjectOrchestratorSource } from "../../../lib/types";
import {
  parseNodeExecutionSource,
  renderNodeExecutionSource,
  type NodeOrchestratorStepSnapshot,
} from "../../../lib/nodeOrchestratorPlan";
import {
  JsonCodeEditor,
  PythonCodeEditor,
} from "../../Workflows/FlowEditor/components/CodeEditors";

export function orchestratorErrorMessage(error: any, fallback: string) {
  const detail = error?.response?.data?.detail;
  if (typeof detail === "string") return detail;
  if (detail && typeof detail.message === "string") {
    const location = detail.line
      ? ` Línea ${detail.line}${detail.column ? `:${detail.column}` : ""}.`
      : "";
    return `${detail.message}${location}`;
  }
  return error?.message ?? fallback;
}

export function ProjectPythonEditor({
  projectId,
  stepName,
  impactCount,
  active,
  onDirtyChange,
}: {
  projectId: number;
  stepName: string;
  impactCount: number;
  active: boolean;
  onDirtyChange: (dirty: boolean, detail?: string) => void;
}) {
  const tr = useTr();
  const qc = useQueryClient();
  const [value, setValue] = useState("");
  const [sha, setSha] = useState("");
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [externalConflict, setExternalConflict] = useState<ProjectOrchestratorSource | null>(null);
  const loadedStepRef = useRef<string | null>(null);
  const loadedShaRef = useRef("");
  const loadedContentRef = useRef("");
  const dirtyRef = useRef(false);

  const source = useQuery({
    queryKey: ["project-orchestrator-source", projectId, stepName],
    queryFn: () => ProjectsApi.orchestratorStepSource(projectId, stepName),
    enabled: Boolean(stepName),
    staleTime: 4_000,
    refetchInterval: active ? 15_000 : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
  });

  const setEditorDirty = useCallback((next: boolean) => {
    dirtyRef.current = next;
    setDirty(next);
    onDirtyChange(next, next ? `Python del paso · ${stepName}.py` : undefined);
  }, [onDirtyChange, stepName]);

  const hydrate = useCallback((remote: ProjectOrchestratorSource, message: string | null) => {
    setValue(remote.content);
    setSha(remote.sha256);
    loadedStepRef.current = stepName;
    loadedShaRef.current = remote.sha256;
    loadedContentRef.current = remote.content;
    setExternalConflict(null);
    setEditorDirty(false);
    setNotice(message);
  }, [setEditorDirty, stepName]);

  useEffect(() => {
    const remote = source.data;
    if (!remote) return;
    if (loadedStepRef.current !== stepName) {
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
  }, [hydrate, source.data, stepName]);

  useEffect(() => {
    if (active) source.refetch();
  }, [active]);

  const save = useMutation({
    mutationFn: async () => {
      return ProjectsApi.saveOrchestratorStepSource(projectId, stepName, {
        content: value,
        expected_sha256: sha,
      });
    },
    onMutate: () => setNotice("Guardando..."),
    onSuccess: (result: ProjectOrchestratorSource) => {
      qc.setQueryData(["project-orchestrator-source", projectId, stepName], result);
      hydrate(result, "Archivo guardado.");
      qc.invalidateQueries({ queryKey: ["project-orchestrator-studio", projectId] });
      qc.invalidateQueries({ queryKey: ["project-orchestrator", projectId] });
    },
    onError: (error) => setNotice(orchestratorErrorMessage(error, "No se pudo guardar el archivo.")),
  });

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!active || !dirty || save.isPending) return;
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      save.mutate();
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [active, dirty, save]);

  if (source.isLoading) return <EditorLoading label={tr("Cargando archivo Python...", "Loading Python file...")} />;
  if (source.isError || !source.data) {
    return <EditorError message={tr("No se pudo cargar el archivo del paso.", "The step file could not be loaded.")} />;
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <EditorToolbar
        title={stepName}
        path={source.data.relative_path}
        dirty={dirty}
        saving={save.isPending}
        saveDisabled={!dirty}
        onSave={() => save.mutate()}
      />
      <ExternalChangeBanner
        visible={Boolean(externalConflict)}
        onLoad={() => externalConflict && hydrate(externalConflict, "Versión externa cargada.")}
      />
      <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
        <T es={"Guardar modifica el archivo real y puede afectar"} en={"Saving modifies the actual file and may affect"} /> {impactCount} <T es={"nodo(s) que usan este proyecto."} en={"node(s) that use this project."} />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <PythonCodeEditor
          key={`${projectId}:${stepName}`}
          value={value}
          onChange={(next) => {
            setValue(next);
            setEditorDirty(next !== loadedContentRef.current);
            setNotice(null);
          }}
          minHeightClass="min-h-0 h-full"
          softWrap={false}
          alwaysShowScrollbars
        />
      </div>
      <EditorFooter
        notice={notice}
        details={`${source.data.bytes} bytes · sincronización externa activa · Ctrl/Cmd + S${impactCount > 0 ? ` · ${impactCount} nodo(s) usan este proyecto` : ""}`}
      />
    </div>
  );
}

export function ProjectRootFileEditor({
  projectId,
  fileKey,
  impactCount,
  active,
  onDirtyChange,
  nodeExecutionSteps,
  onNodeExecutionStepsChange,
}: {
  projectId: number;
  fileKey: "config" | "execution" | "setup";
  impactCount: number;
  active: boolean;
  onDirtyChange: (dirty: boolean, detail?: string) => void;
  nodeExecutionSteps?: NodeOrchestratorStepSnapshot[];
  onNodeExecutionStepsChange?: (steps: NodeOrchestratorStepSnapshot[]) => void;
}) {
  const tr = useTr();
  const qc = useQueryClient();
  const [value, setValue] = useState("");
  const [sha, setSha] = useState("");
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [externalConflict, setExternalConflict] = useState<ProjectOrchestratorFile | null>(null);
  const [nodeExecutionDraft, setNodeExecutionDraft] = useState("");
  const [nodeExecutionError, setNodeExecutionError] = useState<string | null>(null);
  const loadedFileRef = useRef<string | null>(null);
  const loadedShaRef = useRef("");
  const loadedContentRef = useRef("");
  const dirtyRef = useRef(false);
  const file = useQuery({
    queryKey: ["project-orchestrator-file", projectId, fileKey],
    queryFn: () => ProjectsApi.orchestratorFile(projectId, fileKey),
    staleTime: 4_000,
    refetchInterval: active ? 15_000 : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
  });
  const nodePreviewAvailable = fileKey === "execution" && Boolean(nodeExecutionSteps);
  const nodePreviewActive = nodePreviewAvailable;
  const generatedNodeExecution = useMemo(
    () => renderNodeExecutionSource(value, nodeExecutionSteps),
    [nodeExecutionSteps, value],
  );
  const displayedValue = nodePreviewActive ? nodeExecutionDraft : value;

  useEffect(() => {
    setNodeExecutionDraft(generatedNodeExecution);
    setNodeExecutionError(null);
  }, [generatedNodeExecution]);

  const setEditorDirty = useCallback((next: boolean) => {
    dirtyRef.current = next;
    setDirty(next);
    const detail = fileKey === "config"
      ? "config.json"
      : fileKey === "execution"
        ? "ejecucion.py"
        : "setup.py";
    onDirtyChange(next, next ? detail : undefined);
  }, [fileKey, onDirtyChange]);

  const hydrate = useCallback((remote: ProjectOrchestratorFile, message: string | null) => {
    setValue(remote.content);
    setSha(remote.sha256);
    loadedFileRef.current = fileKey;
    loadedShaRef.current = remote.sha256;
    loadedContentRef.current = remote.content;
    setExternalConflict(null);
    setEditorDirty(false);
    setNotice(message);
  }, [fileKey, setEditorDirty]);

  useEffect(() => {
    const remote = file.data;
    if (!remote) return;
    if (loadedFileRef.current !== fileKey) {
      hydrate(remote, null);
      return;
    }
    if (loadedShaRef.current === remote.sha256) return;
    if (fileKey === "execution") {
      qc.invalidateQueries({ queryKey: ["project-orchestrator", projectId] });
      qc.invalidateQueries({ queryKey: ["project-orchestrator-studio", projectId] });
    }
    if (dirtyRef.current) {
      setExternalConflict(remote);
      setNotice("El archivo cambió fuera de Dagflow. Tu borrador local permanece intacto.");
      return;
    }
    hydrate(remote, "Actualizado en tiempo real desde el sistema de archivos.");
  }, [file.data, fileKey, hydrate, projectId, qc]);

  useEffect(() => {
    if (active) file.refetch();
  }, [active]);

  const save = useMutation({
    mutationFn: async () => {
      return ProjectsApi.saveOrchestratorFile(projectId, fileKey, {
        content: value,
        expected_sha256: sha,
      });
    },
    onMutate: () => setNotice("Guardando..."),
    onSuccess: (result: ProjectOrchestratorFile) => {
      qc.setQueryData(["project-orchestrator-file", projectId, fileKey], result);
      hydrate(result, "Archivo guardado.");
      qc.invalidateQueries({ queryKey: ["project-orchestrator", projectId] });
      qc.invalidateQueries({ queryKey: ["project-orchestrator-studio", projectId] });
    },
    onError: (error) => setNotice(orchestratorErrorMessage(error, "No se pudo guardar el archivo.")),
  });

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!active || nodePreviewActive || !dirty || save.isPending) return;
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      save.mutate();
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [active, dirty, nodePreviewActive, save]);

  if (file.isLoading) return <EditorLoading label={tr(`Cargando ${fileKey}...`, `Loading ${fileKey}...`)} />;
  if (file.isError || !file.data) return <EditorError message={tr("No se pudo cargar el archivo.", "The file could not be loaded.")} />;
  const title = fileKey === "config"
    ? "config.json"
    : fileKey === "setup"
      ? "setup.py"
      : nodePreviewActive
        ? "ejecucion.py · vista del nodo"
        : "ejecucion.py · plantilla del proyecto";

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <EditorToolbar
        title={title}
        path={file.data.relative_path}
        dirty={dirty}
        saving={save.isPending}
        saveDisabled={nodePreviewActive || !dirty}
        onSave={() => save.mutate()}
        icon={fileKey === "config" ? <FileJson2 className="h-4 w-4" /> : <FileCode2 className="h-4 w-4" />}
        hideSave={nodePreviewActive}
      />
      <ExternalChangeBanner
        visible={Boolean(externalConflict)}
        onLoad={() => externalConflict && hydrate(externalConflict, "Versión externa cargada.")}
      />
      {nodePreviewAvailable ? (
        <div className="rounded-md border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-700 dark:text-sky-200">
          <span>
            <T es={"Ejecución efectiva y editable de este nodo. Comentarios y orden se sincronizan con su plan sin modificar otros nodos. La plantilla compartida se administra desde Proyectos."} en={"Effective and editable execution of this node. Comments and order are synchronized with your plan without modifying other nodes. The shared template is managed from Projects."} />
          </span>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-hidden">
        {fileKey === "config" ? (
          <JsonCodeEditor
            key={`${projectId}:${fileKey}`}
            value={value}
            onChange={(next) => {
              setValue(next);
              setEditorDirty(next !== loadedContentRef.current);
              setNotice(null);
            }}
            minHeightClass="min-h-0 h-full"
            softWrap={false}
            alwaysShowScrollbars
          />
        ) : (
          <PythonCodeEditor
            key={`${projectId}:${fileKey}`}
            value={displayedValue}
            onChange={(next) => {
              if (nodePreviewActive) {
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
            minHeightClass="min-h-0 h-full"
            softWrap={false}
            alwaysShowScrollbars
            showUndoRedo
          />
        )}
      </div>
      <EditorFooter
        notice={nodePreviewActive
          ? nodeExecutionError ?? "Lista steps sincronizada con la configuración independiente del nodo."
          : notice}
        details={nodePreviewActive
          ? `${displayedValue.length} bytes · vista virtual del nodo · sincronización externa activa`
          : `${file.data.bytes} bytes · sincronización externa activa · ${file.data.exists ? "Archivo del proyecto" : "Se creará al guardar"}${impactCount > 0 ? ` · ${impactCount} nodo(s) usan este proyecto` : ""}`}
      />
    </div>
  );
}

function ExternalChangeBanner({ visible, onLoad }: { visible: boolean; onLoad: () => void }) {
  if (!visible) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
      <span className="inline-flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        <T es={"VS Code cambió este archivo. Conservamos tu borrador para evitar pérdida de trabajo."} en={"VS Code changed this file. We keep your draft to avoid loss of work."} />
      </span>
      <button type="button" className="btn-secondary" onClick={onLoad}><T es={"Cargar versión externa"} en={"Load external version"} /></button>
    </div>
  );
}

function EditorToolbar({
  title,
  path,
  dirty,
  saving,
  saveDisabled,
  onSave,
  icon = <FileCode2 className="h-4 w-4" />,
  hideSave = false,
}: {
  title: string;
  path: string;
  dirty: boolean;
  saving: boolean;
  saveDisabled: boolean;
  onSave: () => void;
  icon?: ReactNode;
  hideSave?: boolean;
}) {
  const tr = useTr();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-bg-input px-3 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <span className="text-brand-400">{icon}</span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-ink-primary">{title}</span>
          <span className="block truncate font-mono text-[10px] text-ink-muted" title={path}>{path}</span>
        </span>
        {dirty ? <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" title={tr("Cambios sin guardar", "Unsaved changes")} /> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {!hideSave ? (
          <button type="button" className="btn-primary" disabled={saveDisabled || saving} onClick={onSave}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {saving ? "Guardando..." : tr("Guardar", "Keep")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function EditorFooter({ notice, details }: { notice: string | null; details: string }) {
  const tr = useTr();
  return (
    <div className="flex min-h-8 flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-bg-input px-3 py-1.5 text-xs text-ink-secondary">
      <span>{notice ?? tr("Listo para editar.", "Ready to edit.")}</span>
      <span className="font-mono text-[10px] text-ink-muted">{details}</span>
    </div>
  );
}

function EditorLoading({ label }: { label: string }) {
  return <div className="flex h-full min-h-[520px] items-center justify-center gap-2 text-sm text-ink-secondary"><Loader2 className="h-5 w-5 animate-spin text-brand-400" />{label}</div>;
}

function EditorError({ message }: { message: string }) {
  return <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-3 py-3 text-sm text-rose-400">{message}</div>;
}
