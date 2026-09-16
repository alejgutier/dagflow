import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Columns2, Loader2, Maximize2, Minimize2, Play, Save } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { ExecutionsApi, ProjectsApi } from "../../../../lib/api";
import { openExecutionStream } from "../../../../lib/stream";
import type {
  Execution,
  ExecutionLog,
  ExecutionStatus,
  LocalPythonCompileResult,
  NodeExecution,
  NodeType,
  PythonPackageInstallResult,
  PythonPackageListResult,
} from "../../../../lib/types";
import { PythonPackagesPanel, PythonTerminalPanel, type PythonTerminalLine } from "../components/PythonRuntimePanels";
import type { NodeFormState, PythonScriptEditorState, PythonScriptHubItem, PythonScriptPane } from "./types";
import {
  PYTHON_SCRIPT_PRIORITY_STEP,
  nextPythonDraftPath,
  pythonPackageSpecsFromText,
  pythonScriptConfigWithItems,
  pythonScriptFileName,
  pythonScriptHubItems,
  pythonScriptStableId,
  pythonTerminalLinesFromLogs,
  pythonTerminalStatusClass,
  pythonTerminalStatusLabel,
  pythonVisibleLogsForScript,
  splitTerminalText,
} from "./pythonConfig";
import { normalizeNodeStateForSave } from "./saveConfig";

type Translate = (es: string, en: string) => string;

interface UsePythonScriptControllerParams {
  open: boolean;
  type: NodeType;
  initialSignature: string;
  state: NodeFormState;
  setState: Dispatch<SetStateAction<NodeFormState>>;
  setCfg: (key: string, value: unknown) => void;
  tr: Translate;
  language: string;
  onRunFromNode?: (options?: {
    keepEditorOpen?: boolean;
    stateOverride?: NodeFormState;
    runtimeStateOverride?: NodeFormState;
    forceRerunTarget?: boolean;
  }) => Promise<Execution> | Execution | void;
  onRunFromNodeTitle?: string;
  setScriptPickError: Dispatch<SetStateAction<string | null>>;
}

export function usePythonScriptController({
  open,
  type,
  initialSignature,
  state,
  setState,
  setCfg,
  tr,
  language,
  onRunFromNode,
  onRunFromNodeTitle,
  setScriptPickError,
}: UsePythonScriptControllerParams) {
  const qc = useQueryClient();
  const resetSignatureRef = useRef<string | null>(null);
  const [pythonScriptFullscreen, setPythonScriptFullscreen] = useState(false);
  const [pythonScriptPane, setPythonScriptPane] = useState<PythonScriptPane>("editor");
  const [pythonScriptSplitView, setPythonScriptSplitView] = useState(false);
  const [pythonCompileResult, setPythonCompileResult] = useState<LocalPythonCompileResult | null>(null);
  const [pythonCompileError, setPythonCompileError] = useState<string | null>(null);
  const [pythonCompileRunning, setPythonCompileRunning] = useState(false);
  const [pythonEditorRunPreparing, setPythonEditorRunPreparing] = useState(false);
  const [pythonTerminalMessage, setPythonTerminalMessage] = useState<string | null>(null);
  const [pythonRunExecutionId, setPythonRunExecutionId] = useState<number | null>(null);
  const [pythonRunStatus, setPythonRunStatus] = useState<ExecutionStatus | null>(null);
  const [pythonRunTargetNodeKey, setPythonRunTargetNodeKey] = useState<string | null>(null);
  const [pythonRunLogs, setPythonRunLogs] = useState<ExecutionLog[]>([]);
  const [pythonRunNodeExecutions, setPythonRunNodeExecutions] = useState<Record<string, NodeExecution>>({});
  const [pythonRunStreaming, setPythonRunStreaming] = useState(false);
  const [pythonRunStreamError, setPythonRunStreamError] = useState<string | null>(null);
  const pythonTerminalScrollRef = useRef<HTMLDivElement | null>(null);
  const pythonTerminalVisible = pythonScriptPane === "terminal" || (pythonScriptFullscreen && pythonScriptSplitView);
  const [pythonPackageInstallResult, setPythonPackageInstallResult] = useState<PythonPackageInstallResult | null>(null);
  const [pythonPackageInstallError, setPythonPackageInstallError] = useState<string | null>(null);
  const [pythonPackageListResult, setPythonPackageListResult] = useState<PythonPackageListResult | null>(null);
  const [pythonPackageListError, setPythonPackageListError] = useState<string | null>(null);
  const [pythonPackageSearch, setPythonPackageSearch] = useState("");
  const [activePythonScriptId, setActivePythonScriptId] = useState<string | null>(null);
  const [pythonScriptEditors, setPythonScriptEditors] = useState<Record<string, PythonScriptEditorState>>({});

  const resetPythonWorkspace = () => {
    setPythonScriptFullscreen(false);
    setPythonScriptPane("editor");
    setPythonScriptSplitView(false);
    setActivePythonScriptId(null);
    setPythonScriptEditors({});
    setPythonCompileResult(null);
    setPythonCompileError(null);
    setPythonCompileRunning(false);
    setPythonEditorRunPreparing(false);
    setPythonTerminalMessage(null);
    setPythonRunExecutionId(null);
    setPythonRunStatus(null);
    setPythonRunTargetNodeKey(null);
    setPythonRunLogs([]);
    setPythonRunNodeExecutions({});
    setPythonRunStreaming(false);
    setPythonRunStreamError(null);
    setPythonPackageInstallResult(null);
    setPythonPackageInstallError(null);
    setPythonPackageListResult(null);
    setPythonPackageListError(null);
    setPythonPackageSearch("");
  };

  useEffect(() => {
    if (!open) {
      resetSignatureRef.current = null;
      return;
    }
    if (resetSignatureRef.current === initialSignature) return;
    const isFreshOpen = resetSignatureRef.current === null;
    resetSignatureRef.current = initialSignature;
    if (isFreshOpen) resetPythonWorkspace();
  }, [initialSignature, open]);

  const pythonScriptItems = useMemo(() => pythonScriptHubItems(state.config), [state.config]);
  const pythonPackageText = String(state.config.python_packages ?? "");
  const pythonPackageSpecs = useMemo(
    () => pythonPackageSpecsFromText(pythonPackageText),
    [pythonPackageText],
  );
  const listPythonPackages = useMutation({
    mutationFn: () => ProjectsApi.listPythonPackages(),
    onMutate: () => {
      setPythonPackageListError(null);
    },
    onSuccess: (result) => {
      setPythonPackageListResult(result);
      setPythonPackageListError(result.ok ? null : result.output || tr("No se pudo leer pip list.", "Could not read pip list."));
    },
    onError: (error: any) => {
      setPythonPackageListError(
        error?.response?.data?.detail ??
          error?.message ??
          tr("No se pudieron leer las librerías instaladas.", "Could not read installed libraries."),
      );
    },
  });
  const installPythonPackages = useMutation({
    mutationFn: () =>
      ProjectsApi.installPythonPackages({
        packages: pythonPackageSpecs,
        upgrade: Boolean(state.config.python_packages_upgrade),
      }),
    onMutate: () => {
      setPythonPackageInstallResult(null);
      setPythonPackageInstallError(null);
    },
    onSuccess: (result) => {
      setPythonPackageInstallResult(result);
      setPythonPackageInstallError(result.ok ? null : result.output || tr("pip finalizó con error.", "pip finished with an error."));
      if (result.ok) listPythonPackages.mutate();
    },
    onError: (error: any) => {
      setPythonPackageInstallResult(null);
      setPythonPackageInstallError(
        error?.response?.data?.detail ??
          error?.message ??
          tr("No se pudieron instalar las librerías.", "Could not install the libraries."),
      );
    },
  });
  const setPythonScriptItems = (
    updater: PythonScriptHubItem[] | ((items: PythonScriptHubItem[]) => PythonScriptHubItem[]),
  ) =>
    setState((s) => {
      const current = pythonScriptHubItems(s.config);
      const next = typeof updater === "function" ? updater(current) : updater;
      return { ...s, config: pythonScriptConfigWithItems(s.config, next) };
    });
  const patchPythonScriptEditor = (
    id: string,
    patch:
      | Partial<PythonScriptEditorState>
      | ((current: PythonScriptEditorState) => PythonScriptEditorState),
  ) => {
    setPythonScriptEditors((current) => {
      const previous =
        current[id] ?? {
          path: "",
          content: "",
          savedContent: "",
          persisted: true,
          loaded: false,
          loading: false,
          saving: false,
          error: null,
          savedMessage: null,
        };
      return {
        ...current,
        [id]: typeof patch === "function" ? patch(previous) : { ...previous, ...patch },
      };
    });
  };
  const addPythonScriptItem = (path = "", options: { activate?: boolean } = {}) => {
    setScriptPickError(null);
    const id = pythonScriptStableId(`${path}:${Date.now()}:${Math.random()}`, pythonScriptItems.length);
    setPythonScriptItems((items) => {
      const priority =
        (items.reduce((max, item) => Math.max(max, Number(item.priority) || 0), 0) || 0) +
        PYTHON_SCRIPT_PRIORITY_STEP;
      return [
        ...items,
        {
          id,
          path,
          args: "",
          priority,
          enabled: true,
        },
      ];
    });
    if (options.activate !== false) setActivePythonScriptId(id);
    return id;
  };
  const addPythonScriptDraft = () => {
    setScriptPickError(null);
    const path = nextPythonDraftPath(pythonScriptItems);
    const id = addPythonScriptItem(path);
    patchPythonScriptEditor(id, {
      path,
      content: "",
      savedContent: "",
      persisted: false,
      loaded: true,
      loading: false,
      saving: false,
      error: null,
      savedMessage: null,
    });
    setPythonScriptPane("editor");
    setPythonScriptSplitView(false);
    return id;
  };
  const updatePythonScriptItem = (id: string, patch: Partial<PythonScriptHubItem>) => {
    setScriptPickError(null);
    setPythonScriptItems((items) =>
      items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  };
  const removePythonScriptItem = (id: string) => {
    setScriptPickError(null);
    setPythonScriptItems((items) => items.filter((item) => item.id !== id));
  };
  const movePythonScriptItem = (id: string, direction: -1 | 1) => {
    setScriptPickError(null);
    setPythonScriptItems((items) => {
      const ordered = [...items];
      const index = ordered.findIndex((item) => item.id === id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= ordered.length) return items;
      [ordered[index], ordered[target]] = [ordered[target], ordered[index]];
      return ordered.map((item, itemIndex) => ({
        ...item,
        priority: (itemIndex + 1) * PYTHON_SCRIPT_PRIORITY_STEP,
      }));
    });
  };
  const pythonScriptIdsSignature = useMemo(
    () => pythonScriptItems.map((item) => item.id).join("|"),
    [pythonScriptItems],
  );
  const activePythonScript = useMemo(
    () =>
      pythonScriptItems.find((item) => item.id === activePythonScriptId) ??
      pythonScriptItems[0] ??
      null,
    [activePythonScriptId, pythonScriptItems],
  );
  const activePythonScriptEditor = activePythonScript
    ? pythonScriptEditors[activePythonScript.id]
    : undefined;
  const activePythonScriptNeedsFirstSave = Boolean(
    activePythonScript && activePythonScriptEditor?.loaded && activePythonScriptEditor.persisted === false,
  );
  const activePythonScriptDirty = Boolean(
    activePythonScriptEditor?.loaded &&
      (activePythonScriptEditor.persisted === false ||
        activePythonScriptEditor.content !== activePythonScriptEditor.savedContent),
  );
  const activePythonScriptCanSave = Boolean(
    activePythonScript?.path.trim() &&
      !activePythonScriptEditor?.saving &&
      activePythonScriptNeedsFirstSave &&
      !(
        activePythonScriptEditor?.error &&
        !activePythonScriptEditor.loaded &&
        !activePythonScriptEditor.content
      ),
  );
  const dirtyPythonScriptCount = useMemo(
    () =>
      pythonScriptItems.filter((item) => {
        const editor = pythonScriptEditors[item.id];
        return Boolean(
          editor?.loaded &&
            (editor.persisted === false || editor.content !== editor.savedContent),
        );
      }).length,
    [pythonScriptEditors, pythonScriptItems],
  );

  const loadPythonScriptFile = useMutation({
    mutationFn: (payload: { id: string; path: string }) => ProjectsApi.readPythonFile(payload.path),
    onMutate: (payload) => {
      setScriptPickError(null);
      patchPythonScriptEditor(payload.id, (current) => ({
        ...current,
        path: payload.path,
        content: current.path === payload.path ? current.content : "",
        savedContent: current.path === payload.path ? current.savedContent : "",
        persisted: current.path === payload.path ? current.persisted : true,
        loaded: current.path === payload.path ? current.loaded : false,
        loading: true,
        saving: false,
        error: null,
        savedMessage: null,
      }));
    },
    onSuccess: (file, payload) => {
      updatePythonScriptItem(payload.id, { path: file.path });
      patchPythonScriptEditor(payload.id, {
        path: file.path,
        content: file.content,
        savedContent: file.content,
        persisted: true,
        loaded: true,
        loading: false,
        saving: false,
        error: null,
        savedMessage: tr("Archivo cargado.", "File loaded."),
      });
    },
    onError: (error: any, payload) => {
      patchPythonScriptEditor(payload.id, {
        loading: false,
        saving: false,
        error:
          error?.response?.data?.detail ??
          error?.message ??
          tr("No se pudo leer el archivo .py.", "Could not read the .py file."),
        savedMessage: null,
      });
    },
  });
  const savePythonScriptFile = useMutation({
    mutationFn: (payload: { id: string }) => {
      const item = pythonScriptItems.find((script) => script.id === payload.id);
      const editor = pythonScriptEditors[payload.id];
      const path = String(item?.path || editor?.path || "").trim();
      if (!path) {
        throw new Error(tr("Debes indicar una ruta .py antes de guardar.", "Choose a .py path before saving."));
      }
      return ProjectsApi.savePythonFile({ path, content: editor?.content ?? "" });
    },
    onMutate: (payload) => {
      setScriptPickError(null);
      patchPythonScriptEditor(payload.id, {
        saving: true,
        error: null,
        savedMessage: null,
      });
    },
    onSuccess: (file, payload) => {
      updatePythonScriptItem(payload.id, { path: file.path });
      patchPythonScriptEditor(payload.id, {
        path: file.path,
        content: file.content,
        savedContent: file.content,
        persisted: true,
        loaded: true,
        loading: false,
        saving: false,
        error: null,
        savedMessage: tr("Archivo guardado.", "File saved."),
      });
    },
    onError: (error: any, payload) => {
      patchPythonScriptEditor(payload.id, {
        loading: false,
        saving: false,
        error:
          error?.response?.data?.detail ??
          error?.message ??
          tr("No se pudo guardar el archivo .py.", "Could not save the .py file."),
        savedMessage: null,
      });
    },
  });
  const pickPythonScript = useMutation({
    mutationFn: (payload?: { id?: string }) => {
      const currentPath = payload?.id
        ? pythonScriptItems.find((item) => item.id === payload.id)?.path
        : state.config.script_path;
      return ProjectsApi.pickPythonFile(String(currentPath ?? "") || null);
    },
    onMutate: () => setScriptPickError(null),
    onSuccess: (result, payload) => {
      if (result.path) {
        if (payload?.id) {
          updatePythonScriptItem(payload.id, { path: result.path });
          setActivePythonScriptId(payload.id);
          loadPythonScriptFile.mutate({ id: payload.id, path: result.path });
        } else {
          const id = addPythonScriptItem(result.path);
          loadPythonScriptFile.mutate({ id, path: result.path });
        }
      } else if (result.error) {
        setScriptPickError(result.error);
      }
    },
    onError: (error: any) => {
      setScriptPickError(
        error?.response?.data?.detail ??
          error?.message ??
          tr("No se pudo abrir el explorador.", "Could not open the file picker."),
      );
    },
  });

  const saveDirtyPythonScriptFiles = async () => {
    let nextItems = pythonScriptItems;
    try {
      for (const item of pythonScriptItems) {
        const editor = pythonScriptEditors[item.id];
        const path = String(item.path || editor?.path || "").trim();
        if (
          !editor?.loaded ||
          (editor.persisted !== false && editor.content === editor.savedContent)
        ) {
          continue;
        }
        if (!path) {
          patchPythonScriptEditor(item.id, {
            error: tr("Debes indicar una ruta .py antes de guardar.", "Choose a .py path before saving."),
            savedMessage: null,
          });
          return null;
        }
        patchPythonScriptEditor(item.id, {
          saving: true,
          error: null,
          savedMessage: null,
        });
        const file = await ProjectsApi.savePythonFile({ path, content: editor.content });
        nextItems = nextItems.map((nextItem) =>
          nextItem.id === item.id ? { ...nextItem, path: file.path } : nextItem,
        );
        patchPythonScriptEditor(item.id, {
          path: file.path,
          content: file.content,
          savedContent: file.content,
          persisted: true,
          loaded: true,
          loading: false,
          saving: false,
          error: null,
          savedMessage: tr("Archivo guardado.", "File saved."),
        });
      }

      return nextItems;
    } catch (error: any) {
      const message =
        error?.response?.data?.detail ??
        error?.message ??
        tr("No se pudo guardar el archivo .py.", "Could not save the .py file.");
      setScriptPickError(message);
      setPythonScriptEditors((current) =>
        Object.fromEntries(
          Object.entries(current).map(([id, editor]) => [id, { ...editor, saving: false }]),
        ),
      );
      return null;
    }
  };

  useEffect(() => {
    if (!open || type !== "python_script") return;
    if (!pythonScriptItems.length) {
      const path = nextPythonDraftPath([]);
      const id = pythonScriptStableId(`${path}:${Date.now()}:${Math.random()}`, 0);
      const item: PythonScriptHubItem = {
        id,
        path,
        args: "",
        priority: PYTHON_SCRIPT_PRIORITY_STEP,
        enabled: true,
      };
      setState((current) => ({
        ...current,
        config: pythonScriptConfigWithItems(current.config, [item]),
      }));
      setActivePythonScriptId(id);
      setPythonScriptEditors({
        [id]: {
          path,
          content: "",
          savedContent: "",
          persisted: false,
          loaded: true,
          loading: false,
          saving: false,
          error: null,
          savedMessage: null,
        },
      });
      setPythonScriptPane("editor");
      return;
    }
    setActivePythonScriptId((current) =>
      current && pythonScriptItems.some((item) => item.id === current)
        ? current
        : pythonScriptItems[0].id,
    );
    setPythonScriptEditors((current) => {
      const allowedIds = new Set(pythonScriptItems.map((item) => item.id));
      return Object.fromEntries(
        Object.entries(current).filter(([id]) => allowedIds.has(id)),
      );
    });
  }, [open, pythonScriptIdsSignature, pythonScriptItems, type]);

  useEffect(() => {
    if (!open || type !== "python_script" || !activePythonScript) return;
    const path = activePythonScript.path.trim();
    if (!path) return;
    const editor = pythonScriptEditors[activePythonScript.id];
    if (
      editor?.path === path &&
      (editor.loaded || editor.loading || editor.error || editor.content !== editor.savedContent)
    ) {
      return;
    }
    loadPythonScriptFile.mutate({ id: activePythonScript.id, path });
  }, [activePythonScript?.id, open, type]);

  useEffect(() => {
    if (!open || type !== "python_script" || !activePythonScript || !activePythonScriptEditor?.loaded) return;
    if (!activePythonScript.path.trim()) return;
    if (activePythonScriptEditor.loading || activePythonScriptEditor.saving) return;
    if (activePythonScriptEditor.persisted === false) return;
    if (activePythonScriptEditor.content === activePythonScriptEditor.savedContent) return;
    const timer = window.setTimeout(() => {
      savePythonScriptFile.mutate({ id: activePythonScript.id });
    }, 1100);
    return () => window.clearTimeout(timer);
  }, [
    activePythonScript?.id,
    activePythonScript?.path,
    activePythonScriptEditor?.content,
    activePythonScriptEditor?.savedContent,
    activePythonScriptEditor?.loaded,
    activePythonScriptEditor?.loading,
    activePythonScriptEditor?.saving,
    open,
    type,
  ]);

  useEffect(() => {
    if (
      !open ||
      type !== "python_script" ||
      !pythonTerminalVisible ||
      !activePythonScript ||
      !activePythonScriptEditor?.loaded
    ) {
      return;
    }
    const content = activePythonScriptEditor.content;
    const path = activePythonScript.path;
    let cancelled = false;
    setPythonCompileRunning(true);
    setPythonCompileError(null);
    const timer = window.setTimeout(() => {
      ProjectsApi.compilePythonFile({ path, content })
        .then((result) => {
          if (cancelled) return;
          setPythonCompileResult(result);
          setPythonCompileError(null);
        })
        .catch((error: any) => {
          if (cancelled) return;
          setPythonCompileError(
            error?.response?.data?.detail ??
              error?.message ??
              tr("No se pudo compilar el script.", "Could not compile the script."),
          );
        })
        .finally(() => {
          if (!cancelled) setPythonCompileRunning(false);
        });
    }, 450);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    activePythonScript?.id,
    activePythonScript?.path,
    activePythonScriptEditor?.content,
    activePythonScriptEditor?.loaded,
    open,
    pythonTerminalVisible,
    type,
  ]);

  useEffect(() => {
    if (pythonTerminalVisible) return;
    setPythonCompileRunning(false);
  }, [pythonTerminalVisible]);

  const runPythonScriptFromEditor = async () => {
    if (!onRunFromNode || pythonEditorRunPreparing) return;
    setPythonScriptPane("terminal");
    setPythonCompileResult(null);
    setPythonCompileError(null);
    setPythonRunExecutionId(null);
    setPythonRunStatus(null);
    setPythonRunTargetNodeKey(null);
    setPythonRunLogs([]);
    setPythonRunNodeExecutions({});
    setPythonRunStreaming(false);
    setPythonRunStreamError(null);
    setPythonEditorRunPreparing(true);
    setPythonTerminalMessage(
      tr(
        "$ dagflow ejecutar nodo\nPreparando ejecución desde el editor...",
        "$ dagflow run node\nPreparing execution from the editor...",
      ),
    );
    try {
      const nextItems = await saveDirtyPythonScriptFiles();
      if (!nextItems) {
        setPythonTerminalMessage(
          tr(
            "$ dagflow ejecutar nodo\nEjecución cancelada: guarda o corrige la ruta del .py antes de ejecutar.",
            "$ dagflow run node\nExecution cancelled: save or fix the .py path before running.",
          ),
        );
        return;
      }
      const nextState = normalizeNodeStateForSave(
        {
          ...state,
          config: pythonScriptConfigWithItems(state.config, nextItems),
        },
        type,
      );
      setState(nextState);
      const execution = await onRunFromNode({
        keepEditorOpen: true,
        stateOverride: nextState,
        forceRerunTarget: true,
      });
      const executionResult = execution as Execution | undefined;
      const executionId = executionResult?.id ?? null;
      const targetNodeKey =
        String(
          executionResult?.run_config?.target_node_key ??
            executionResult?.run_config?.node_key ??
            "",
        ).trim() || null;
      if (executionId) {
        setPythonRunExecutionId(executionId);
        setPythonRunStatus(executionResult?.status ?? "pending");
        setPythonRunTargetNodeKey(targetNodeKey);
      }
      setPythonTerminalMessage(
        tr(
          `$ dagflow ejecutar nodo\nEjecución #${executionId ?? "?"} enviada.`,
          `$ dagflow run node\nExecution #${executionId ?? "?"} submitted.`,
        ),
      );
    } catch (error: any) {
      setPythonTerminalMessage(
        `${tr(
          "$ dagflow ejecutar nodo\nEjecución cancelada: no se pudo guardar o iniciar el nodo.",
          "$ dagflow run node\nExecution cancelled: the node could not be saved or started.",
        )}\n${error?.response?.data?.detail ?? error?.message ?? ""}`.trim(),
      );
    } finally {
      setPythonEditorRunPreparing(false);
    }
  };

  const pythonEditorHeaderActions = activePythonScript ? (
    <>
      {onRunFromNode && (
        <button
          type="button"
          className="rounded border border-emerald-300/80 bg-emerald-400/20 p-1 text-emerald-100 shadow-[0_0_14px_rgba(52,211,153,0.48)] transition hover:border-emerald-100 hover:bg-emerald-400/30 hover:text-white hover:shadow-[0_0_24px_rgba(52,211,153,0.72)] disabled:cursor-not-allowed disabled:border-slate-700/80 disabled:bg-slate-900/70 disabled:text-slate-600 disabled:shadow-none"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => void runPythonScriptFromEditor()}
          disabled={pythonEditorRunPreparing || savePythonScriptFile.isPending}
          title={onRunFromNodeTitle ?? tr("Ejecutar este nodo", "Run this node")}
          aria-label={onRunFromNodeTitle ?? tr("Ejecutar este nodo", "Run this node")}
        >
          {pythonEditorRunPreparing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5 fill-current" />}
        </button>
      )}
      {activePythonScriptNeedsFirstSave && (
        <button
          type="button"
          className="rounded border border-amber-300/80 bg-amber-400/20 p-1 text-amber-100 shadow-[0_0_14px_rgba(251,191,36,0.42)] transition hover:border-amber-100 hover:bg-amber-400/30 hover:text-white hover:shadow-[0_0_22px_rgba(251,191,36,0.66)] disabled:cursor-not-allowed disabled:border-slate-700/80 disabled:bg-slate-900/70 disabled:text-slate-600 disabled:shadow-none"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => savePythonScriptFile.mutate({ id: activePythonScript.id })}
          disabled={!activePythonScriptCanSave}
          title={activePythonScriptEditor?.saving ? tr("Guardando .py", "Saving .py") : tr("Guardar primera vez", "Save first draft")}
          aria-label={activePythonScriptEditor?.saving ? tr("Guardando .py", "Saving .py") : tr("Guardar primera vez", "Save first draft")}
        >
          {activePythonScriptEditor?.saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
        </button>
      )}
      <button
        type="button"
        className="rounded border border-violet-300/80 bg-violet-400/20 p-1 text-violet-100 shadow-[0_0_14px_rgba(167,139,250,0.46)] transition hover:border-violet-100 hover:bg-violet-400/30 hover:text-white hover:shadow-[0_0_24px_rgba(167,139,250,0.72)]"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() =>
          setPythonScriptFullscreen((value) => {
            const next = !value;
            if (!next) setPythonScriptSplitView(false);
            return next;
          })
        }
        title={pythonScriptFullscreen ? tr("Salir de pantalla completa", "Exit fullscreen") : tr("Pantalla completa", "Fullscreen")}
        aria-label={pythonScriptFullscreen ? tr("Salir de pantalla completa", "Exit fullscreen") : tr("Pantalla completa", "Fullscreen")}
      >
        {pythonScriptFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
      </button>
      {pythonScriptFullscreen && (
        <button
          type="button"
          className={
            "rounded border p-1 transition " +
            (pythonScriptSplitView
              ? "border-cyan-200/90 bg-cyan-300/20 text-cyan-50 shadow-[0_0_18px_rgba(34,211,238,0.62)] hover:bg-cyan-300/30"
              : "border-cyan-300/50 bg-cyan-400/10 text-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.28)] hover:border-cyan-100 hover:bg-cyan-400/20 hover:text-white")
          }
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setPythonScriptSplitView((value) => {
              const next = !value;
              if (next) setPythonScriptPane("editor");
              return next;
            });
          }}
          title={
            pythonScriptSplitView
              ? tr("Ocultar terminal lateral", "Hide side terminal")
              : tr("Dividir editor y terminal", "Split editor and terminal")
          }
          aria-label={
            pythonScriptSplitView
              ? tr("Ocultar terminal lateral", "Hide side terminal")
              : tr("Dividir editor y terminal", "Split editor and terminal")
          }
        >
          <Columns2 className="h-3.5 w-3.5" />
        </button>
      )}
    </>
  ) : null;

  useEffect(() => {
    if (!open || type !== "python_script" || !pythonRunExecutionId) return;
    let cancelled = false;
    setPythonRunStreamError(null);

    const mergeLogs = (incoming: ExecutionLog[]) => {
      setPythonRunLogs((current) => {
        const byId = new Map<number, ExecutionLog>();
        for (const log of current) byId.set(log.id, log);
        for (const log of incoming) byId.set(log.id, log);
        const ordered = [...byId.values()].sort((a, b) => a.id - b.id);
        return ordered.length > 3_000 ? ordered.slice(-3_000) : ordered;
      });
    };

    ExecutionsApi.logs(pythonRunExecutionId, 0, 1000)
      .then((logs) => {
        if (!cancelled) mergeLogs(logs);
      })
      .catch((error: any) => {
        if (!cancelled) {
          setPythonRunStreamError(
            error?.response?.data?.detail ??
              error?.message ??
              (language === "en" ? "Could not load initial logs." : "No se pudieron cargar los logs iniciales."),
          );
        }
      });

    const stream = openExecutionStream(pythonRunExecutionId, {
      onLog: (log) => mergeLogs([log]),
      onNode: (node) => {
        setPythonRunNodeExecutions((current) => ({ ...current, [node.node_key]: node }));
        if (node.node_key === pythonRunTargetNodeKey || !pythonRunTargetNodeKey) {
          setPythonRunStatus(node.status);
        }
      },
      onStatus: (status) => {
        setPythonRunStatus(status.status);
      },
      onEnd: () => {
        setPythonRunStreaming(false);
        qc.invalidateQueries({ queryKey: ["execution", pythonRunExecutionId] });
        qc.invalidateQueries({ queryKey: ["execution", pythonRunExecutionId, "logs"] });
      },
      onError: () => {
        setPythonRunStreaming(false);
        setPythonRunStreamError(
          language === "en"
            ? "Log stream disconnected. Falling back to history."
            : "Stream de logs desconectado. Reintentando por historial.",
        );
      },
    });
    setPythonRunStreaming(true);
    return () => {
      cancelled = true;
      stream.close();
      setPythonRunStreaming(false);
    };
  }, [language, open, pythonRunExecutionId, pythonRunTargetNodeKey, qc, type]);

  const activePythonScriptPosition = useMemo(() => {
    if (!activePythonScript) return null;
    const runnableScripts = pythonScriptItems.filter((item) => item.enabled && item.path.trim());
    const index = runnableScripts.findIndex((item) => item.id === activePythonScript.id);
    return index >= 0 ? index + 1 : null;
  }, [activePythonScript, pythonScriptItems]);
  const pythonVisibleRunLogs = useMemo(
    () =>
      pythonVisibleLogsForScript(pythonRunLogs, {
        nodeKey: pythonRunTargetNodeKey,
        scriptPath: activePythonScript?.path ?? "",
        scriptPosition: activePythonScriptPosition,
      }),
    [
      activePythonScript?.path,
      activePythonScriptPosition,
      pythonRunLogs,
      pythonRunTargetNodeKey,
    ],
  );
  const pythonTargetNodeExecution = pythonRunTargetNodeKey
    ? pythonRunNodeExecutions[pythonRunTargetNodeKey]
    : null;
  const pythonTerminalLines = useMemo(() => {
    const lines: PythonTerminalLine[] = [];
    lines.push(...splitTerminalText(pythonTerminalMessage, "command", "message"));
    if (pythonRunStreamError) {
      lines.push(...splitTerminalText(pythonRunStreamError, "warning", "stream-error"));
    }
    if (pythonCompileError) {
      lines.push(...splitTerminalText(pythonCompileError, "stderr", "compile-error"));
    } else if (pythonCompileResult?.output && pythonVisibleRunLogs.length === 0 && !pythonRunStatus) {
      lines.push(...splitTerminalText(pythonCompileResult.output, pythonCompileResult.ok ? "success" : "warning", "compile-output"));
    }
    lines.push(...pythonTerminalLinesFromLogs(pythonVisibleRunLogs));
    if (pythonRunStatus && ["success", "failed", "cancelled", "skipped"].includes(pythonRunStatus)) {
      const returnCode =
        pythonTargetNodeExecution?.return_code !== null && pythonTargetNodeExecution?.return_code !== undefined
          ? ` rc=${pythonTargetNodeExecution.return_code}`
          : "";
      lines.push({
        id: "run-finished",
        text: `Ejecución finalizada: ${pythonRunStatus}${returnCode}`,
        tone: pythonRunStatus === "success" ? "success" : "stderr",
      });
    }
    if (!lines.length) {
      lines.push({
        id: "terminal-empty",
        text: tr("$ Esperando código Python...", "$ Waiting for Python code..."),
        tone: "muted",
      });
    }
    return lines;
  }, [
    pythonCompileError,
    pythonCompileResult?.ok,
    pythonCompileResult?.output,
    pythonRunStatus,
    pythonRunStreamError,
    pythonTargetNodeExecution?.return_code,
    pythonTerminalMessage,
    pythonVisibleRunLogs,
    tr,
  ]);
  useEffect(() => {
    if (!pythonTerminalVisible) return;
    const frame = window.requestAnimationFrame(() => {
      const box = pythonTerminalScrollRef.current;
      if (box) box.scrollTop = box.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pythonTerminalVisible, pythonTerminalLines.length]);
  const pythonTerminalStatus = pythonTerminalStatusLabel(
    pythonRunStatus,
    pythonRunStreaming,
    pythonCompileRunning,
    pythonCompileResult,
  );
  const pythonTerminalStatusTone = pythonTerminalStatusClass(
    pythonRunStatus,
    pythonRunStreaming,
    pythonCompileResult?.ok,
  );
  const pythonInstalledPackages = pythonPackageListResult?.packages ?? [];
  const pythonFilteredInstalledPackages = useMemo(() => {
    const query = pythonPackageSearch.trim().toLowerCase();
    if (!query) return pythonInstalledPackages.slice(0, 80);
    return pythonInstalledPackages
      .filter((packageInfo) =>
        `${packageInfo.name} ${packageInfo.version}`.toLowerCase().includes(query),
      )
      .slice(0, 80);
  }, [pythonInstalledPackages, pythonPackageSearch]);
  const pythonTerminalRunLabel = pythonRunExecutionId
    ? tr(`Ejecución #${pythonRunExecutionId}`, `Execution #${pythonRunExecutionId}`)
    : pythonCompileRunning
      ? tr("Validando script", "Checking script")
      : tr("Editor Python", "Python editor");
  const pythonTerminalRunDescription =
    pythonRunStreaming || pythonRunStatus === "pending" || pythonRunStatus === "running"
      ? tr("Ejecutando el nodo y transmitiendo logs en vivo.", "Running the node and streaming live logs.")
      : pythonRunStatus
        ? tr("Última ejecución del nodo desde el editor.", "Latest node run from the editor.")
        : tr("Terminal lista para validar y ejecutar scripts locales.", "Terminal ready to validate and run local scripts.");
  const pythonTerminalScriptLabel = activePythonScript?.path
    ? pythonScriptFileName(activePythonScript.path)
    : tr("Sin script activo", "No active script");
  const renderPythonTerminalPanel = (className: string, bodyClassName: string) => (
    <PythonTerminalPanel
      className={className}
      bodyClassName={bodyClassName}
      scriptLabel={pythonTerminalScriptLabel}
      statusTone={pythonTerminalStatusTone}
      status={pythonTerminalStatus}
      runLabel={pythonTerminalRunLabel}
      runDescription={pythonTerminalRunDescription}
      running={pythonRunStreaming || pythonRunStatus === "pending" || pythonRunStatus === "running"}
      lines={pythonTerminalLines}
      scrollRef={pythonTerminalScrollRef}
      tr={tr}
    />
  );
  const renderPythonPackagesPanel = (className = "") => (
    <PythonPackagesPanel
      className={className}
      packageSpecs={pythonPackageSpecs}
      packageText={pythonPackageText}
      upgrade={Boolean(state.config.python_packages_upgrade)}
      installResult={pythonPackageInstallResult}
      installError={pythonPackageInstallError}
      listResult={pythonPackageListResult}
      listError={pythonPackageListError}
      listPending={listPythonPackages.isPending}
      installPending={installPythonPackages.isPending}
      packageSearch={pythonPackageSearch}
      filteredInstalledPackages={pythonFilteredInstalledPackages}
      onPackageTextChange={(value) => {
        setCfg("python_packages", value);
        setPythonPackageInstallResult(null);
        setPythonPackageInstallError(null);
      }}
      onUpgradeChange={(value) => setCfg("python_packages_upgrade", value)}
      onPackageSearchChange={setPythonPackageSearch}
      onListPackages={() => listPythonPackages.mutate()}
      onInstallPackages={() => installPythonPackages.mutate()}
      tr={tr}
    />
  );

  return {
    activePythonScript,
    activePythonScriptDirty,
    activePythonScriptEditor,
    activePythonScriptNeedsFirstSave,
    addPythonScriptDraft,
    dirtyPythonScriptCount,
    loadPythonScriptFile,
    movePythonScriptItem,
    patchPythonScriptEditor,
    pickPythonScript,
    pythonEditorHeaderActions,
    pythonScriptEditors,
    pythonScriptFileName,
    pythonScriptFullscreen,
    pythonScriptIsFullscreen: type === "python_script" && pythonScriptFullscreen,
    pythonScriptItems,
    pythonScriptPane,
    pythonScriptSplitView,
    removePythonScriptItem,
    renderPythonPackagesPanel,
    renderPythonTerminalPanel,
    saveDirtyPythonScriptFiles,
    savePythonScriptFilePending: savePythonScriptFile.isPending,
    setActivePythonScriptId,
    setPythonScriptFullscreen,
    setPythonScriptPane,
    setPythonScriptSplitView,
    updatePythonScriptItem,
  };
}
