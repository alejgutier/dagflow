import { T, useTr } from "../../../lib/i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  AlertTriangle,
  AppWindow,
  Check,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  Download,
  FileCode2,
  FolderOpen,
  Layers3,
  Plus,
  RefreshCw,
  Save,
  Search,
  SlidersHorizontal,
  type LucideIcon,
  Trash2,
  X,
} from "lucide-react";

import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { AtlasYamlApi } from "../../../lib/api";
import type {
  AtlasDesktopSession,
  AtlasDesktopYamlCandidate,
  AtlasYamlFeature,
  AtlasYamlInspect,
  AtlasYamlModule,
} from "../../../lib/types";

type Tr = (es: string, en: string) => string;

interface AtlasYamlConfigProps {
  sessionKey: string;
  config: Record<string, unknown>;
  setCfg: (key: string, value: unknown) => void;
  workflowParameters: Record<string, unknown>;
  tr: Tr;
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String).filter(Boolean) : [];
}

function asSelectedFeatures(value: unknown): Record<string, string[]> {
  const raw = asObject(value);
  return Object.fromEntries(
    Object.entries(raw).map(([module, features]) => [module, asStringArray(features)]),
  );
}

function asFeatureOverrides(value: unknown): Record<string, Record<string, unknown>> {
  const raw = asObject(value);
  return Object.fromEntries(
    Object.entries(raw)
      .map(([module, features]) => [module, asObject(features)])
      .filter(([, features]) => Object.keys(features).length > 0),
  );
}

function findFeature(data: AtlasYamlInspect | null, moduleName: string, featureName: string) {
  const module = data?.modules.find((item) => item.name === moduleName);
  return module?.features.find((feature) => feature.name === featureName) ?? null;
}

function baseName(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() || "atlas.yaml";
}

function hasText(value: unknown) {
  return String(value ?? "").trim().length > 0;
}

function cloneConfig(value: unknown): Record<string, unknown> {
  const object = asObject(value);
  return JSON.parse(JSON.stringify(object)) as Record<string, unknown>;
}

function humanizeKey(key: string) {
  return key
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^./, (letter) => letter.toUpperCase());
}

function describeValue(value: unknown, tr: Tr) {
  if (Array.isArray(value)) return tr("lista", "list");
  if (value && typeof value === "object") return tr("sección", "section");
  if (typeof value === "boolean") return tr("booleano", "boolean");
  if (typeof value === "number") return tr("número", "number");
  return tr("texto", "text");
}

function coerceEditedValue(previousValue: unknown, rawValue: string): unknown {
  if (typeof previousValue === "number") {
    const parsed = Number(rawValue);
    return Number.isFinite(parsed) ? parsed : rawValue;
  }
  return rawValue;
}

function downloadYaml(fileName: string, yamlText: string) {
  const blob = new Blob([yamlText], { type: "application/x-yaml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName.replace(/\.ya?ml$/i, "") + ".dagflow.yaml";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function formatAtlasCount(value: number) {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value);
}

function atlasCandidateKey(candidate: AtlasDesktopYamlCandidate) {
  return `${candidate.path}:${candidate.modified_at}:${candidate.bytes}`;
}

function atlasFeatureEnabled(
  module: AtlasYamlModule,
  feature: AtlasYamlFeature,
  selectedModules: string[],
  selectedFeatures: Record<string, string[]>,
) {
  const moduleEnabled = selectedModules.length === 0 || selectedModules.includes(module.name);
  return moduleEnabled && (!selectedFeatures[module.name] || selectedFeatures[module.name]?.includes(feature.name));
}

function atlasNestedPreview(feature: AtlasYamlFeature, tr: Tr) {
  if (feature.nested_keys.length === 0) return tr("sin secciones internas", "no nested sections");
  const visible = feature.nested_keys.slice(0, 4);
  const suffix = feature.nested_keys.length > visible.length ? ` +${feature.nested_keys.length - visible.length}` : "";
  return `${visible.join(" · ")}${suffix}`;
}

function AtlasStatCard({
  icon: Icon,
  label,
  value,
  detail,
  tone = "slate",
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  detail: string;
  tone?: "slate" | "sky" | "emerald" | "amber";
}) {
  const toneClass = {
    slate: "border-line bg-bg-panel text-ink-secondary",
    sky: "border-sky-400/35 bg-sky-500/10 text-sky-700 dark:text-sky-200",
    emerald: "border-emerald-400/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200",
    amber: "border-amber-400/40 bg-amber-500/10 text-amber-700 dark:text-amber-200",
  }[tone];

  return (
    <div className="min-w-0 rounded-lg border border-line bg-bg-panel/80 p-3 shadow-sm">
      <div className="flex items-start gap-3">
        <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg border ${toneClass}`}>
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <div className="truncate text-[11px] font-bold uppercase tracking-wider text-ink-muted">{label}</div>
          <div className="mt-0.5 truncate text-lg font-bold leading-6 text-ink-primary">{value}</div>
          <div className="mt-0.5 truncate text-xs text-ink-secondary">{detail}</div>
        </div>
      </div>
    </div>
  );
}

function AtlasMiniToggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={checked}
      className={[
        "inline-flex h-5 w-9 shrink-0 items-center rounded-full border p-0.5 transition-colors",
        checked ? "border-emerald-400/55 bg-emerald-500/20" : "border-line-strong bg-bg-base",
      ].join(" ")}
      onClick={(event) => {
        event.stopPropagation();
        onChange(!checked);
      }}
    >
      <span
        className={[
          "h-3.5 w-3.5 rounded-full transition-transform",
          checked ? "translate-x-4 bg-emerald-300" : "translate-x-0 bg-ink-muted",
        ].join(" ")}
      />
    </button>
  );
}

function AddConfigField({
  onAdd,
  tr,
}: {
  onAdd: (key: string, value: string) => void;
  tr: Tr;
}) {
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");

  return (
    <div className="grid min-w-0 grid-cols-1 gap-2 rounded-lg border border-dashed border-line bg-bg-base/40 p-2 md:grid-cols-[minmax(0,180px)_minmax(0,1fr)_auto]">
      <input
        className="input-mono min-w-0"
        value={key}
        onChange={(event) => setKey(event.target.value)}
        placeholder={tr("nuevo_parametro", "new_parameter")}
      />
      <input
        className="input min-w-0"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder={tr("valor", "value")}
      />
      <button
        type="button"
        className="btn-secondary"
        disabled={!key.trim()}
        onClick={() => {
          onAdd(key.trim(), value);
          setKey("");
          setValue("");
        }}
      >
        <Plus className="h-4 w-4" />
        {tr("Agregar", "Add")}
      </button>
    </div>
  );
}

function ConfigListEditor({
  items,
  onChange,
  tr,
}: {
  items: unknown[];
  onChange: (value: unknown[]) => void;
  tr: Tr;
}) {
  const [newItem, setNewItem] = useState("");

  const updateAt = (index: number, value: string) => {
    onChange(items.map((item, itemIndex) => (itemIndex === index ? coerceEditedValue(item, value) : item)));
  };

  return (
    <div className="min-w-0 space-y-2">
      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line bg-bg-base/45 px-3 py-3 text-xs text-ink-muted">
          {tr("Lista vacía.", "Empty list.")}
        </div>
      ) : (
        items.map((item, index) => (
          <div key={index} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2">
            <input
              className="input min-w-0"
              value={String(item ?? "")}
              onChange={(event) => updateAt(index, event.target.value)}
            />
            <button
              type="button"
              className="btn-ghost text-rose-600 hover:bg-rose-500/10"
              title={tr("Quitar valor", "Remove value")}
              onClick={() => onChange(items.filter((_, itemIndex) => itemIndex !== index))}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))
      )}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2">
        <input
          className="input min-w-0"
          value={newItem}
          onChange={(event) => setNewItem(event.target.value)}
          placeholder={tr("Agregar valor", "Add value")}
        />
        <button
          type="button"
          className="btn-secondary"
          disabled={!newItem.trim()}
          onClick={() => {
            onChange([...items, newItem.trim()]);
            setNewItem("");
          }}
        >
          <Plus className="h-4 w-4" />
          {tr("Agregar", "Add")}
        </button>
      </div>
    </div>
  );
}

function ConfigObjectEditor({
  value,
  onChange,
  tr,
  level = 0,
}: {
  value: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  tr: Tr;
  level?: number;
}) {
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const entries = Object.entries(value);

  const setField = (key: string, fieldValue: unknown) => {
    onChange({ ...value, [key]: fieldValue });
  };

  const removeField = (key: string) => {
    const next = { ...value };
    delete next[key];
    onChange(next);
  };

  return (
    <div className="min-w-0 space-y-3">
      {entries.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line bg-bg-base/45 px-3 py-4 text-center text-sm text-ink-secondary">
          {tr("Esta feature no tiene parámetros configurados.", "This feature has no configured parameters.")}
        </div>
      ) : (
        entries.map(([key, fieldValue]) => {
          const isObjectValue = Boolean(fieldValue && typeof fieldValue === "object" && !Array.isArray(fieldValue));
          const isOpen = openSections[key] ?? true;
          return (
            <div key={key} className="min-w-0 overflow-hidden rounded-xl border border-line bg-bg-panel/70 p-3">
              <div className="mb-2 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {isObjectValue && (
                      <button
                        type="button"
                        className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-line bg-bg-hover text-ink-secondary"
                        onClick={() => setOpenSections((state) => ({ ...state, [key]: !isOpen }))}
                        title={isOpen ? tr("Contraer sección", "Collapse section") : tr("Expandir sección", "Expand section")}
                      >
                        {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                      </button>
                    )}
                    <div className="min-w-0 truncate text-sm font-semibold text-ink-primary">{humanizeKey(key)}</div>
                    <span className="rounded-full border border-line bg-bg-base px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
                      {describeValue(fieldValue, tr)}
                    </span>
                  </div>
                  <div className="mt-0.5 break-all font-mono text-[11px] text-ink-muted">{key}</div>
                </div>
                <button
                  type="button"
                  className="btn-ghost text-rose-600 hover:bg-rose-500/10"
                  title={tr("Quitar parámetro", "Remove parameter")}
                  onClick={() => removeField(key)}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              {Array.isArray(fieldValue) ? (
                <ConfigListEditor items={fieldValue} onChange={(next) => setField(key, next)} tr={tr} />
              ) : isObjectValue ? (
                isOpen && (
                  <div className={level === 0 ? "mt-3" : "mt-2"}>
                    <ConfigObjectEditor
                      value={asObject(fieldValue)}
                      onChange={(next) => setField(key, next)}
                      tr={tr}
                      level={level + 1}
                    />
                  </div>
                )
              ) : typeof fieldValue === "boolean" ? (
                <label className="inline-flex items-center gap-2 rounded-lg border border-line bg-bg-base px-3 py-2 text-sm text-ink-primary">
                  <input
                    type="checkbox"
                    checked={fieldValue}
                    onChange={(event) => setField(key, event.target.checked)}
                  />
                  {fieldValue ? tr("Activo", "Enabled") : tr("Inactivo", "Disabled")}
                </label>
              ) : (
                <input
                  type={typeof fieldValue === "number" ? "number" : "text"}
                  className={`${typeof fieldValue === "number" ? "input" : "input-mono"} min-w-0`}
                  value={String(fieldValue ?? "")}
                  onChange={(event) => setField(key, coerceEditedValue(fieldValue, event.target.value))}
                />
              )}
            </div>
          );
        })
      )}

      <AddConfigField
        tr={tr}
        onAdd={(key, fieldValue) => {
          if (!key) return;
          onChange({ ...value, [key]: fieldValue });
        }}
      />
    </div>
  );
}

export function AtlasYamlConfig({
  sessionKey,
  config,
  setCfg,
  tr,
}: AtlasYamlConfigProps) {
  const desktopTr = useTr();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [yamlData, setYamlData] = useState<AtlasYamlInspect | null>(null);
  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedModule, setSelectedModule] = useState("");
  const [selectedFeature, setSelectedFeature] = useState("");
  const [featureDraftConfig, setFeatureDraftConfig] = useState<Record<string, unknown>>({});
  const [featureDraftError, setFeatureDraftError] = useState<string | null>(null);
  const [structureSearch, setStructureSearch] = useState("");
  const [overwriteConfirmOpen, setOverwriteConfirmOpen] = useState(false);
  const [launchingAtlas, setLaunchingAtlas] = useState(false);
  const [atlasSplashOpen, setAtlasSplashOpen] = useState(false);
  const [atlasSplashSlow, setAtlasSplashSlow] = useState(false);
  const [atlasSession, setAtlasSession] = useState<AtlasDesktopSession | null>(() => {
    try {
      const saved = JSON.parse(window.sessionStorage.getItem(`dagflow:atlas:${sessionKey}`) || "null");
      return saved?.session_id && Array.isArray(saved.yaml_candidates) ? saved : null;
    } catch {
      return null;
    }
  });
  const [atlasDesktopError, setAtlasDesktopError] = useState<string | null>(atlasSession?.error || null);
  const [dismissedCandidates, setDismissedCandidates] = useState<Set<string>>(() => {
    try {
      const saved = JSON.parse(window.sessionStorage.getItem(`dagflow:atlas:${sessionKey}:dismissed`) || "[]");
      return new Set(Array.isArray(saved) ? saved.filter((value) => typeof value === "string") : []);
    } catch {
      return new Set();
    }
  });
  const lastInspectedKey = useRef("");

  const yamlPath = String(config.yaml_path ?? "");
  const yamlTextOverride = typeof config.yaml_text_override === "string" ? config.yaml_text_override : "";
  const autoJoin = asObject(config.auto_join);
  const configureAtlasParams =
    config.configure_atlas_params === true ||
    (config.configure_atlas_params === undefined &&
      [config.memory_size_limit, config.dsn_preferencia, config.process_zone].some(hasText));
  const configureAutoJoin =
    config.configure_auto_join === true ||
    (config.configure_auto_join === undefined && hasText(autoJoin.output_table ?? config.auto_join_output_table));
  const selectedModules = useMemo(() => asStringArray(config.selected_modules), [config.selected_modules]);
  const selectedFeatures = useMemo(() => asSelectedFeatures(config.selected_features), [config.selected_features]);
  const featureOverrides = useMemo(() => asFeatureOverrides(config.feature_overrides), [config.feature_overrides]);
  const moduleNames = useMemo(() => yamlData?.modules.map((module) => module.name) ?? [], [yamlData]);
  const changedFeatureCount = Object.values(featureOverrides).reduce(
    (count, features) => count + Object.keys(features).length,
    0,
  );
  const hasYamlChanges =
    selectedModules.length > 0 ||
    Object.values(selectedFeatures).some((features) => features.length > 0) ||
    changedFeatureCount > 0;

  const selectedFeatureData = findFeature(yamlData, selectedModule, selectedFeature);
  const pendingAtlasYaml = useMemo(
    () => atlasSession?.yaml_candidates.find((candidate) => !dismissedCandidates.has(atlasCandidateKey(candidate))) ?? null,
    [atlasSession, dismissedCandidates],
  );

  useEffect(() => {
    if (!yamlData || selectedModule) return;
    const firstModule = yamlData.modules[0];
    setSelectedModule(firstModule?.name ?? "");
    setSelectedFeature(firstModule?.features[0]?.name ?? "");
  }, [selectedModule, yamlData]);

  useEffect(() => {
    const override = selectedModule && selectedFeature
      ? asObject(asObject(featureOverrides[selectedModule])[selectedFeature])
      : {};
    const source = Object.keys(override).length > 0 ? override : selectedFeatureData?.config ?? {};
    setFeatureDraftConfig(cloneConfig(source));
    setFeatureDraftError(null);
  }, [featureOverrides, selectedFeature, selectedFeatureData, selectedModule]);

  const setAutoJoin = (key: string, value: unknown) => {
    setCfg("auto_join", { ...autoJoin, [key]: value });
  };

  const inspectionKey = (path: string, text: string) =>
    text
      ? `text:${path}:${text.length}:${text.slice(0, 96)}:${text.slice(-96)}`
      : `path:${path}`;

  const inspect = useCallback(async (path = yamlPath, yamlText = "") => {
    const cleanPath = path.trim();
    const cleanText = yamlText.trim() ? yamlText : "";
    if (!cleanPath && !cleanText) {
      setError(tr("Ingresa la ruta del YAML.", "Enter the YAML path."));
      return;
    }
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const data = await AtlasYamlApi.inspect({
        yaml_path: cleanPath || null,
        yaml_text: cleanText || null,
      });
      setYamlData(data);
      setSelectedModule(data.modules[0]?.name ?? "");
      setSelectedFeature(data.modules[0]?.features[0]?.name ?? "");
      lastInspectedKey.current = inspectionKey(cleanPath, cleanText);
      setMessage(
        tr(
          `YAML leído: ${data.module_count} módulo(s), ${data.feature_count} feature(s).`,
          `YAML loaded: ${data.module_count} module(s), ${data.feature_count} feature(s).`,
        ),
      );
      return data;
    } catch (err: any) {
      setYamlData(null);
      setError(err?.response?.data?.detail ?? err?.message ?? tr("No se pudo leer el YAML.", "Could not read the YAML."));
      return null;
    } finally {
      setLoading(false);
    }
  }, [tr, yamlPath]);

  useEffect(() => {
    const cleanPath = yamlPath.trim();
    const cleanText = yamlTextOverride.trim() ? yamlTextOverride : "";
    if (!cleanPath && !cleanText) {
      setYamlData(null);
      setSelectedModule("");
      setSelectedFeature("");
      setError(null);
      setMessage(null);
      lastInspectedKey.current = "";
      return;
    }
    const nextKey = inspectionKey(cleanPath, cleanText);
    if (lastInspectedKey.current === nextKey) return;
    if (!cleanText && !/\.ya?ml$/i.test(cleanPath)) return;

    const timer = window.setTimeout(() => {
      void inspect(cleanPath, cleanText);
    }, 650);
    return () => window.clearTimeout(timer);
  }, [inspect, yamlPath, yamlTextOverride]);

  useEffect(() => {
    try {
      const key = `dagflow:atlas:${sessionKey}`;
      if (atlasSession) window.sessionStorage.setItem(key, JSON.stringify(atlasSession));
      else window.sessionStorage.removeItem(key);
      window.sessionStorage.setItem(`${key}:dismissed`, JSON.stringify([...dismissedCandidates]));
    } catch {
      // Storage is optional; an open inspector still tracks the session.
    }
  }, [atlasSession, dismissedCandidates, sessionKey]);

  useEffect(() => {
    const sessionId = atlasSession?.session_id;
    if (!sessionId || !atlasSession.running) return;
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const next = await AtlasYamlApi.desktopStatus(sessionId);
        if (cancelled) return;
        setAtlasSession(next);
        setAtlasDesktopError(next.error || null);
        if (next.window_ready || !next.running) setAtlasSplashOpen(false);
        if (next.running) timer = window.setTimeout(poll, 1_250);
      } catch (err: any) {
        if (cancelled) return;
        if (err?.response?.status === 404) {
          setAtlasSession(null);
          setAtlasSplashOpen(false);
          setAtlasDesktopError(desktopTr("La sesión de Atlas terminó. Puedes volver a abrirla.", "The Atlas session ended. You can open it again."));
          return;
        }
        setAtlasDesktopError(
          err?.response?.data?.detail ??
            err?.message ??
            desktopTr("No se pudo consultar el estado de Atlas.", "Could not check Atlas status."),
        );
        timer = window.setTimeout(poll, 3_000);
      }
    };
    timer = window.setTimeout(poll, 800);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [atlasSession?.running, atlasSession?.session_id, desktopTr]);

  useEffect(() => {
    if (!atlasSplashOpen) {
      setAtlasSplashSlow(false);
      return;
    }
    const timer = window.setTimeout(() => setAtlasSplashSlow(true), 25_000);
    return () => window.clearTimeout(timer);
  }, [atlasSplashOpen]);

  const pickYaml = async () => {
    setAtlasDesktopError(null);
    try {
      const selected = await AtlasYamlApi.pickFile(yamlPath || atlasSession?.watch_directory || null);
      if (selected.path) {
        await useAtlasYaml({ path: selected.path, modified_at: "", bytes: 0, created: false });
        return;
      }
      if (selected.cancelled) return;
    } catch {
      // A browser connected to a remote Dagflow server cannot open a server-side
      // native picker. Fall back to the browser upload in that case.
    }
    fileInputRef.current?.click();
  };

  const launchAtlas = async () => {
    setLaunchingAtlas(true);
    setAtlasSplashOpen(true);
    setAtlasDesktopError(null);
    setDismissedCandidates(new Set());
    try {
      const session = await AtlasYamlApi.launchDesktop({
        python_executable: String(config.atlas_ui_python_executable ?? "").trim() || null,
        yaml_path: yamlTextOverride ? null : yamlPath.trim() || null,
        workspace_directory: String(config.atlas_workspace_directory ?? "").trim() || null,
      });
      setAtlasSession(session);
      setAtlasDesktopError(session.error || null);
      if (session.window_ready || !session.running) setAtlasSplashOpen(false);
    } catch (err: any) {
      setAtlasSplashOpen(false);
      setAtlasDesktopError(
        err?.response?.data?.detail ??
          err?.message ??
          tr("No se pudo abrir la interfaz de Atlas.", "Could not open the Atlas interface."),
      );
    } finally {
      setLaunchingAtlas(false);
    }
  };

  const useAtlasYaml = async (candidate: AtlasDesktopYamlCandidate) => {
    const inspected = await inspect(candidate.path);
    if (!inspected) return;
    setCfg("yaml_path", candidate.path);
    setCfg("yaml_text_override", "");
    // Selections and overrides belong to the old document. Applying them to
    // a freshly saved YAML could silently run an outdated feature definition.
    setCfg("selected_modules", []);
    setCfg("selected_features", {});
    setCfg("feature_overrides", {});
    setDismissedCandidates((current) => new Set(current).add(atlasCandidateKey(candidate)));
  };

  const handleLocalYamlFile = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.ya?ml$/i.test(file.name)) {
      setError(tr("Selecciona un archivo .yaml o .yml.", "Select a .yaml or .yml file."));
      return;
    }
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const text = await file.text();
      const inspected = await inspect(file.name, text);
      if (!inspected) return;
      setCfg("yaml_path", file.name);
      setCfg("yaml_text_override", text);
      setCfg("selected_modules", []);
      setCfg("selected_features", {});
      setCfg("feature_overrides", {});
    } catch (err: any) {
      setError(err?.message ?? tr("No se pudo leer el archivo seleccionado.", "Could not read the selected file."));
    } finally {
      setLoading(false);
    }
  };

  const setModuleEnabled = (moduleName: string, enabled: boolean) => {
    if (!yamlData) return;
    const current = selectedModules.length > 0 ? selectedModules : moduleNames;
    const next = enabled
      ? [...new Set([...current, moduleName])]
      : current.filter((name) => name !== moduleName);
    if (!enabled && next.length === 0) {
      setMessage(null);
      setError(tr("Atlas necesita al menos un módulo activo.", "Atlas needs at least one active module."));
      return;
    }
    setCfg("selected_modules", next.length === moduleNames.length ? [] : next);
  };

  const setFeatureEnabled = (module: AtlasYamlModule, feature: AtlasYamlFeature, enabled: boolean) => {
    const moduleEnabled = selectedModules.length === 0 || selectedModules.includes(module.name);
    if (enabled && !moduleEnabled) {
      setModuleEnabled(module.name, true);
    }
    const currentForModule =
      selectedFeatures[module.name]?.length > 0
        ? selectedFeatures[module.name]
        : module.features.map((item) => item.name);
    const nextForModule = enabled
      ? [...new Set([...currentForModule, feature.name])]
      : currentForModule.filter((name) => name !== feature.name);
    const next = { ...selectedFeatures };
    if (!enabled && nextForModule.length === 0) {
      const activeModules = selectedModules.length > 0 ? selectedModules : moduleNames;
      if (activeModules.filter((name) => name !== module.name).length === 0) {
        setMessage(null);
        setError(tr("Atlas necesita al menos una feature activa.", "Atlas needs at least one active feature."));
        return;
      }
      delete next[module.name];
      setCfg("selected_features", next);
      setModuleEnabled(module.name, false);
      return;
    }
    if (nextForModule.length === module.features.length) {
      delete next[module.name];
    } else {
      next[module.name] = nextForModule;
    }
    setCfg("selected_features", next);
  };

  const applyFeatureDraft = () => {
    if (!selectedModule || !selectedFeature) return;
    const next = { ...featureOverrides };
    next[selectedModule] = { ...(next[selectedModule] ?? {}), [selectedFeature]: cloneConfig(featureDraftConfig) };
    setCfg("feature_overrides", next);
    setFeatureDraftError(null);
    setMessage(tr("Ajuste aplicado en memoria.", "In-memory adjustment applied."));
  };

  const clearFeatureOverride = () => {
    if (!selectedModule || !selectedFeature) return;
    const next = { ...featureOverrides };
    const moduleOverrides = { ...(next[selectedModule] ?? {}) };
    delete moduleOverrides[selectedFeature];
    if (Object.keys(moduleOverrides).length === 0) {
      delete next[selectedModule];
    } else {
      next[selectedModule] = moduleOverrides;
    }
    setCfg("feature_overrides", next);
    setMessage(tr("Ajuste removido.", "Adjustment removed."));
  };

  const renderPayload = () => ({
    yaml_path: yamlPath,
    yaml_text: yamlTextOverride || null,
    selected_modules: selectedModules,
    selected_features: selectedFeatures,
    feature_overrides: featureOverrides,
  });

  const renderYaml = async () => {
    const rendered = await AtlasYamlApi.render(renderPayload());
    return rendered.yaml_text;
  };

  const handleDownload = async () => {
    setActionLoading(true);
    setError(null);
    setMessage(null);
    try {
      const yamlText = await renderYaml();
      downloadYaml(baseName(yamlPath), yamlText);
      setMessage(tr("Nuevo YAML descargado.", "New YAML downloaded."));
    } catch (err: any) {
      setError(err?.response?.data?.detail ?? err?.message ?? tr("No se pudo renderizar el YAML.", "Could not render the YAML."));
    } finally {
      setActionLoading(false);
    }
  };

  const overwriteYaml = async () => {
    if (!yamlPath.trim()) return;
    if (yamlTextOverride) {
      setError(
        tr(
          "Este YAML fue cargado desde el navegador. Por seguridad del navegador no se puede sobrescribir directamente; descarga el nuevo YAML.",
          "This YAML was loaded from the browser. Browser security prevents direct overwrite; download the new YAML instead.",
        ),
      );
      return;
    }
    setOverwriteConfirmOpen(false);
    setActionLoading(true);
    setError(null);
    setMessage(null);
    try {
      const yamlText = await renderYaml();
      await AtlasYamlApi.overwrite({ yaml_path: yamlPath, yaml_text: yamlText });
      setMessage(tr("YAML sobrescrito correctamente.", "YAML overwritten successfully."));
      await inspect(yamlPath);
    } catch (err: any) {
      setError(err?.response?.data?.detail ?? err?.message ?? tr("No se pudo sobrescribir el YAML.", "Could not overwrite the YAML."));
    } finally {
      setActionLoading(false);
    }
  };

  const hasSelectedOverride = Boolean(
    selectedModule &&
      selectedFeature &&
      asObject(featureOverrides[selectedModule])[selectedFeature],
  );
  const selectedModuleData = yamlData?.modules.find((module) => module.name === selectedModule) ?? null;
  const activeModuleCount = useMemo(() => {
    if (!yamlData) return 0;
    return yamlData.modules.filter((module) => selectedModules.length === 0 || selectedModules.includes(module.name)).length;
  }, [selectedModules, yamlData]);
  const activeFeatureCount = useMemo(() => {
    if (!yamlData) return 0;
    return yamlData.modules.reduce(
      (count, module) =>
        count +
        module.features.filter((feature) => atlasFeatureEnabled(module, feature, selectedModules, selectedFeatures)).length,
      0,
    );
  }, [selectedFeatures, selectedModules, yamlData]);
  const filteredModules = useMemo(() => {
    if (!yamlData) return [];
    const needle = structureSearch.trim().toLowerCase();
    if (!needle) return yamlData.modules;
    return yamlData.modules
      .map((module) => {
        const moduleMatches = module.name.toLowerCase().includes(needle);
        const features = moduleMatches
          ? module.features
          : module.features.filter((feature) =>
              [feature.name, ...feature.nested_keys].join(" ").toLowerCase().includes(needle),
            );
        return { ...module, features };
      })
      .filter((module) => module.features.length > 0);
  }, [structureSearch, yamlData]);
  const selectedFeatureEnabled = Boolean(
    selectedModuleData &&
      selectedFeatureData &&
      atlasFeatureEnabled(selectedModuleData, selectedFeatureData, selectedModules, selectedFeatures),
  );

  return (
    <div className="space-y-4">
      {atlasSplashOpen && createPortal(
        <div className="atlas-launch-backdrop" role="status" aria-live="polite" aria-label={tr("Abriendo Atlas Generator", "Opening Atlas Generator")}>
          <div className="atlas-launch-panel">
            <div className="atlas-launch-mark">
              <img src="/atlas-eagle.png" alt="" />
            </div>
            <div className="atlas-launch-kicker">DAGFLOW · ATLAS GENERATOR</div>
            <h2>{tr("Preparando Atlas", "Preparing Atlas")}</h2>
            <p>{tr("Estamos abriendo la interfaz en tu pantalla.", "We are opening the interface on your screen.")}</p>
            <div className="atlas-launch-progress"><span /></div>
            {atlasSplashSlow && (
              <div className="atlas-launch-slow">
                <span>{tr("Está tardando más de lo habitual.", "This is taking longer than usual.")}</span>
                <button type="button" onClick={() => setAtlasSplashOpen(false)}>
                  {tr("Seguir en Dagflow", "Continue in Dagflow")}
                </button>
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}
      <div className="rounded-xl border border-orange-500/25 bg-orange-500/10 p-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <div className="rounded-lg bg-orange-500/14 p-2 text-orange-300">
              <SlidersHorizontal className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-semibold text-ink-primary"><T es={"Atlas Generator"} en={"Atlas Generator"} /></div>
              <p className="mt-1 text-xs text-ink-secondary">
                {tr(
                  "Abre Atlas para crear el YAML o configura aquí sus módulos y features.",
                  "Open Atlas to create the YAML or configure its modules and features here.",
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="btn-primary shrink-0"
            onClick={() => void launchAtlas()}
            disabled={launchingAtlas || atlasSession?.running === true}
          >
            {launchingAtlas ? <RefreshCw className="h-4 w-4 animate-spin" /> : <AppWindow className="h-4 w-4" />}
            {launchingAtlas
              ? tr("Abriendo Atlas...", "Opening Atlas...")
              : atlasSession?.running
                ? tr("Atlas abierto", "Atlas open")
                : tr("Abrir Atlas", "Open Atlas")}
          </button>
        </div>
      </div>

      {pendingAtlasYaml && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3">
          <div className="flex items-start gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-200">
              <FileCode2 className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-ink-primary">
                {tr("Atlas guardó un YAML", "Atlas saved a YAML")}
              </div>
              <p className="mt-1 text-xs text-ink-secondary">
                {tr(
                  "¿Quieres usar esta ruta para configurar el nodo automáticamente?",
                  "Would you like to use this path to configure the node automatically?",
                )}
              </p>
              <div className="mt-2 truncate rounded-md border border-line bg-bg-base/70 px-2 py-1.5 font-mono text-xs text-ink-secondary" title={pendingAtlasYaml.path}>
                {pendingAtlasYaml.path}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className="btn-primary" disabled={loading} onClick={() => void useAtlasYaml(pendingAtlasYaml)}>
                  <Check className="h-4 w-4" />
                  {tr("Usar este YAML", "Use this YAML")}
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setDismissedCandidates((current) => new Set(current).add(atlasCandidateKey(pendingAtlasYaml)))}
                >
                  <X className="h-4 w-4" />
                  {tr("Ahora no", "Not now")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {atlasSession && !atlasSession.running && !atlasDesktopError && !pendingAtlasYaml && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-bg-panel px-3 py-2">
          <span className="text-xs text-ink-secondary">
            {tr(
              "Atlas se cerró. Si guardaste el YAML en otra carpeta, selecciónalo para configurar el nodo.",
              "Atlas closed. If you saved the YAML in another folder, select it to configure the node.",
            )}
          </span>
          <button type="button" className="btn-secondary shrink-0" onClick={() => void pickYaml()}>
            <FolderOpen className="h-4 w-4" />
            {tr("Seleccionar YAML guardado", "Select saved YAML")}
          </button>
        </div>
      )}

      {atlasDesktopError && (
        <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-sm text-rose-700 dark:text-rose-200">
          {atlasDesktopError}
        </div>
      )}

      <details className="rounded-lg border border-line bg-bg-panel p-3" open={atlasDesktopError ? true : undefined}>
        <summary className="cursor-pointer text-xs font-semibold text-ink-secondary">{tr("Entorno de Atlas", "Atlas environment")}</summary>
        <p className="mt-2 text-xs leading-5 text-ink-secondary">{tr("En Dagflow.exe se usa la interfaz de Atlas incluida, sin crear otro entorno. En una instalación Python se usa el entorno donde ya está instalado Atlas; puedes elegir otro Python aquí. La ventana se abre por separado y pasa al frente en Windows.", "Dagflow.exe uses its bundled Atlas interface without creating another environment. A Python installation uses an environment with Atlas already installed; you can select another Python here. The separate window comes to the front on Windows.")}</p>
        <label className="label mt-2">{tr("Python de la interfaz (opcional)", "Interface Python (optional)")}</label>
        <input className="input mt-1" aria-label={tr("Python de la interfaz de Atlas", "Atlas interface Python")}
          placeholder={tr("Automático · C:\\entorno\\Scripts\\python.exe", "Automatic · C:\\environment\\Scripts\\python.exe")}
          value={String(config.atlas_ui_python_executable ?? "")}
          onChange={(event) => setCfg("atlas_ui_python_executable", event.target.value)} />
      </details>

      <div>
        <label className="label">{tr("Ruta del YAML", "YAML path")}</label>
        <input
          ref={fileInputRef}
          type="file"
          accept=".yaml,.yml,application/x-yaml,text/yaml,text/plain"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            void handleLocalYamlFile(file);
          }}
        />
        <div className="mt-1 grid grid-cols-[1fr_auto] gap-2">
          <input
            className="input-mono"
            value={yamlPath}
            onChange={(event) => {
              setCfg("yaml_path", event.target.value);
              if (yamlTextOverride) setCfg("yaml_text_override", "");
            }}
            placeholder="/ruta/feature_store/atlas_pco.yaml"
          />
          <button type="button" className="btn-secondary" onClick={() => void pickYaml()} disabled={loading}>
            <FolderOpen className="h-4 w-4" />
            {tr("Explorar", "Browse")}
          </button>
        </div>
        <div className="helper flex flex-wrap items-center gap-2">
          <span>
            {tr(
              "El YAML debe iniciar con modules → módulo → features → feature. Dagflow lo lee automáticamente al detectar una ruta .yml o .yaml.",
              "The YAML must start with modules → module → features → feature. Dagflow reads it automatically when it detects a .yml or .yaml path.",
            )}
          </span>
          {loading && (
            <span className="inline-flex items-center gap-1 text-orange-600 dark:text-orange-200">
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              {tr("Leyendo YAML", "Reading YAML")}
            </span>
          )}
          {yamlTextOverride && !loading && (
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-200">
              {tr("cargado desde tu computador", "loaded from your computer")}
            </span>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-line bg-bg-hover/25 p-3">
        <label className="flex items-start gap-3 text-sm text-ink-primary">
          <input
            type="checkbox"
            className="mt-1"
            checked={configureAtlasParams}
            onChange={(event) => setCfg("configure_atlas_params", event.target.checked)}
          />
          <span>
            <span className="font-semibold">
              {tr("Configurar parámetros opcionales de Atlas", "Configure optional Atlas parameters")}
            </span>
            <span className="ml-2 rounded-full border border-line bg-bg-panel px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
              {tr("opcional", "optional")}
            </span>
            <span className="mt-1 block text-xs text-ink-secondary">
              {tr(
                "Solo se enviarán a Atlas() cuando esta casilla esté activa.",
                "They are only sent to Atlas() when this checkbox is enabled.",
              )}
            </span>
          </span>
        </label>
        {configureAtlasParams && (
          <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div>
              <label className="label">
                <T es={"límite_tamaño_memoria"} en={"memory_size_limit"} />
                <span className="ml-2 text-[11px] font-medium normal-case text-ink-muted">
                  {tr("opcional", "optional")}
                </span>
              </label>
              <input
                type="number"
                className="input mt-1"
                value={String(config.memory_size_limit ?? "")}
                onChange={(event) => setCfg("memory_size_limit", event.target.value)}
                placeholder="80"
              />
            </div>
            <div>
              <label className="label">
                <T es={"dsn_preferencia"} en={"dsn_preference"} />
                <span className="ml-2 text-[11px] font-medium normal-case text-ink-muted">
                  {tr("opcional", "optional")}
                </span>
              </label>
              <input
                className="input-mono mt-1"
                value={String(config.dsn_preferencia ?? "")}
                onChange={(event) => setCfg("dsn_preferencia", event.target.value)}
                placeholder="r-imp-cormo"
              />
            </div>
            <div>
              <label className="label">
                <T es={"zona_proceso"} en={"process_zone"} />
                <span className="ml-2 text-[11px] font-medium normal-case text-ink-muted">
                  {tr("opcional", "optional")}
                </span>
              </label>
              <input
                className="input-mono mt-1"
                value={String(config.process_zone ?? "")}
                onChange={(event) => setCfg("process_zone", event.target.value)}
              />
            </div>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-[150px_1fr]">
        <div>
          <label className="label"><T es={"frecuencia"} en={"frequency"} /></label>
          <select
            className="input mt-1"
            value={String(config.frequency ?? "monthly")}
            onChange={(event) => setCfg("frequency", event.target.value)}
          >
            <option value="monthly"><T es={"mensual"} en={"monthly"} /></option>
            <option value="daily"><T es={"a diario"} en={"daily"} /></option>
            <option value="yearly"><T es={"anual"} en={"annual"} /></option>
          </select>
        </div>
        <div>
          <label className="label">
            <T es={"fecha_forzada"} en={"forced_date"} />
            <span className="ml-2 text-[11px] font-medium normal-case text-ink-muted">
              {tr("opcional", "optional")}
            </span>
          </label>
          <input
            className="input-mono mt-1"
            value={String(config.forced_date ?? "")}
            onChange={(event) => setCfg("forced_date", event.target.value)}
            placeholder={tr("$añomes, 202603", "$yearmonth, 202603")}
          />
          <div className="helper">
            {tr(
              "Déjalo vacío para que Atlas use su fecha por defecto. Acepta valores separados por coma o parámetros como $añomes.",
              "Leave it empty so Atlas uses its default date. Accepts comma-separated values or parameters like $añomes.",
            )}
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-line bg-bg-hover/30 p-3">
        <label className="flex items-start gap-3 text-sm text-ink-primary">
          <input
            type="checkbox"
            className="mt-1"
            checked={configureAutoJoin}
            onChange={(event) => setCfg("configure_auto_join", event.target.checked)}
          />
          <span>
            <span className="font-semibold">
              {tr("Configurar auto_join para consolidar tablas", "Configure auto_join to consolidate tables")}
            </span>
            <span className="ml-2 rounded-full border border-line bg-bg-panel px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
              {tr("opcional", "optional")}
            </span>
            <span className="mt-1 block text-xs text-ink-secondary">
              {tr(
                "Cuando está apagado, run_yaml_prod se ejecuta sin auto_join.",
                "When disabled, run_yaml_prod runs without auto_join.",
              )}
            </span>
          </span>
        </label>
        {configureAutoJoin && (
          <div className="mt-3 space-y-3 rounded-lg border border-line bg-bg-panel/60 p-3">
            <div>
              <label className="label">
                <T es={"tabla_salida"} en={"output_table"} />
                <span className="ml-2 rounded-full border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold normal-case text-rose-700 dark:text-rose-200">
                  {tr("requerido", "required")}
                </span>
              </label>
              <input
                className="input-mono mt-1"
                value={String(autoJoin.output_table ?? "")}
                onChange={(event) => setAutoJoin("output_table", event.target.value)}
                placeholder="resultados_riesgos.atlas_moras_mensual"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <label className="flex items-center gap-2 text-sm text-ink-primary">
                <input
                  type="checkbox"
                  checked={Boolean(autoJoin.use_compute)}
                  onChange={(event) => setAutoJoin("use_compute", event.target.checked)}
                />
                <T es={"usar_computar"} en={"use_compute"} />
                <span className="text-[11px] text-ink-muted">{tr("opcional", "optional")}</span>
              </label>
              <label className="flex items-center gap-2 text-sm text-ink-primary">
                <input
                  type="checkbox"
                  checked={Boolean(autoJoin.use_compute_result)}
                  onChange={(event) => setAutoJoin("use_compute_result", event.target.checked)}
                />
                use_compute_result
                <span className="text-[11px] text-ink-muted">{tr("opcional", "optional")}</span>
              </label>
              <div>
                <label className="label">
                  <T es={"unirse_batch_size"} en={"join_batch_size"} />
                  <span className="ml-2 text-[11px] font-medium normal-case text-ink-muted">
                    {tr("opcional", "optional")}
                  </span>
                </label>
                <input
                  type="number"
                  min={1}
                  max={5}
                  className="input mt-1"
                  value={Number(autoJoin.join_batch_size ?? 2)}
                  onChange={(event) => setAutoJoin("join_batch_size", Number(event.target.value))}
                />
              </div>
            </div>
            <div>
              <label className="label">
                <T es={"columnas_excluidas"} en={"excluded_columns"} />
                <span className="ml-2 text-[11px] font-medium normal-case text-ink-muted">
                  {tr("opcional", "optional")}
                </span>
              </label>
              <input
                className="input-mono mt-1"
                value={String(autoJoin.exclude_columns ?? "")}
                onChange={(event) => setAutoJoin("exclude_columns", event.target.value)}
                placeholder="campo1, campo2"
              />
            </div>
          </div>
        )}
      </div>

      <label className="flex items-center gap-2 text-sm text-ink-primary">
        <input
          type="checkbox"
          checked={config.install_atlas_generator !== false}
          onChange={(event) => setCfg("install_atlas_generator", event.target.checked)}
        />
        {tr(
          "Instalar/actualizar atlas-generator >= 1.1.6 antes de ejecutar",
          "Install/update atlas-generator >= 1.1.6 before running",
        )}
      </label>

      {yamlData && (
        <div className="overflow-hidden rounded-2xl border border-line bg-bg-base shadow-sm">
          <div className="border-b border-line bg-bg-panel/80 p-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="grid h-9 w-9 place-items-center rounded-xl border border-orange-400/35 bg-orange-500/10 text-orange-700 dark:text-orange-200">
                    <FileCode2 className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate font-mono text-sm font-bold text-ink-primary">
                      {baseName(yamlPath)}
                    </div>
                    <div className="mt-0.5 truncate text-xs text-ink-secondary">
                      {yamlTextOverride ? tr("archivo local cargado", "loaded local file") : yamlPath}
                    </div>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <span className="rounded-full border border-line bg-bg-base px-2.5 py-1 text-xs font-semibold text-ink-secondary">
                    {hasYamlChanges ? tr("plan personalizado", "custom plan") : tr("YAML completo", "full YAML")}
                  </span>
                  {changedFeatureCount > 0 && (
                    <span className="rounded-full border border-amber-400/45 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-700 dark:text-amber-200">
                      {changedFeatureCount} <T es={"anulación(es)"} en={"cancellation(s)"} />
                    </span>
                  )}
                  {yamlData.errors.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/45 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-700 dark:text-amber-200">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      {yamlData.errors.length} <T es={"advertencia(s)"} en={"warning(s)"} />
                    </span>
                  )}
                </div>
              </div>
              {hasYamlChanges && (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-secondary" onClick={handleDownload} disabled={actionLoading}>
                    <Download className="h-4 w-4" />
                    {tr("Descargar YAML", "Download YAML")}
                  </button>
                  <button type="button" className="btn-primary" onClick={() => setOverwriteConfirmOpen(true)} disabled={actionLoading}>
                    <Save className="h-4 w-4" />
                    {tr("Sobrescribir YAML", "Overwrite YAML")}
                  </button>
                </div>
              )}
            </div>

            <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              <AtlasStatCard
                icon={Layers3}
                label={tr("Módulos", "Modules")}
                value={`${formatAtlasCount(activeModuleCount)} / ${formatAtlasCount(yamlData.module_count)}`}
                detail={tr("activos en ejecución", "active at runtime")}
                tone="sky"
              />
              <AtlasStatCard
                icon={CheckCircle2}
                label="Features"
                value={`${formatAtlasCount(activeFeatureCount)} / ${formatAtlasCount(yamlData.feature_count)}`}
                detail={tr("incluidas en el plan", "included in plan")}
                tone="emerald"
              />
              <AtlasStatCard
                icon={SlidersHorizontal}
                label="Overrides"
                value={formatAtlasCount(changedFeatureCount)}
                detail={tr("ajustes en memoria", "in-memory changes")}
                tone={changedFeatureCount > 0 ? "amber" : "slate"}
              />
              <AtlasStatCard
                icon={Activity}
                label={tr("Selección", "Selection")}
                value={selectedFeature || tr("sin feature", "no feature")}
                detail={selectedModule || tr("sin módulo", "no module")}
                tone="slate"
              />
            </div>
          </div>
          {yamlData.errors.length > 0 && (
            <div className="space-y-1 border-b border-amber-500/25 bg-amber-500/10 px-4 py-3 text-xs text-amber-700 dark:text-amber-200">
              {yamlData.errors.map((item) => (
                <div key={item} className="flex gap-2">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{item}</span>
                </div>
              ))}
            </div>
          )}
          {yamlData.feature_count === 0 && (
            <div className="border-b border-rose-500/25 bg-rose-500/10 px-4 py-3 text-xs font-semibold text-rose-700 dark:text-rose-200">
              {tr(
                "El YAML fue leído, pero no se detectaron features ejecutables. Revisa modules → módulo → features o limpia los filtros activos.",
                "The YAML was loaded, but no executable features were detected. Check modules → module → features or clear active filters.",
              )}
            </div>
          )}
          <div className="grid min-w-0 grid-cols-1 overflow-hidden xl:grid-cols-[minmax(470px,0.9fr)_minmax(470px,1fr)]">
            <div className="border-b border-line bg-bg-hover/20 xl:border-b-0 xl:border-r">
              <div className="border-b border-line bg-bg-panel/70 p-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                      {tr("Mapa del YAML", "YAML map")}
                    </div>
                    <div className="text-xs text-ink-secondary">
                      {formatAtlasCount(filteredModules.length)} / {formatAtlasCount(yamlData.module_count)}{" "}
                      {tr("módulos visibles", "visible modules")}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 text-[11px] font-semibold text-ink-secondary">
                    <span className="rounded-full border border-sky-400/40 bg-sky-500/10 px-2 py-0.5"><T es={"Módulo"} en={"Module"} /></span>
                    <span className="rounded-full border border-emerald-400/40 bg-emerald-500/10 px-2 py-0.5">
                      <T es={"Activo"} en={"Active"} />
                    </span>
                    <span className="rounded-full border border-amber-400/40 bg-amber-500/10 px-2 py-0.5">
                      Override
                    </span>
                  </div>
                </div>
                <div className="relative mt-3">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                  <input
                    className="input pl-9"
                    value={structureSearch}
                    onChange={(event) => setStructureSearch(event.target.value)}
                    placeholder={tr("Buscar módulo, feature o sección...", "Search module, feature, or section...")}
                  />
                </div>
              </div>
              <div className="max-h-[620px] overflow-y-auto p-3">
                <div className="mb-3 overflow-hidden rounded-xl border border-line bg-bg-panel shadow-sm">
                  <div className="flex min-w-0 items-center justify-between gap-3 border-b border-line bg-bg-base/50 px-3 py-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-orange-700 dark:text-orange-200">
                        YAML
                      </div>
                      <div className="mt-1 truncate font-mono text-sm font-semibold text-ink-primary">
                        {baseName(yamlPath)}
                      </div>
                    </div>
                    <span className="rounded-full border border-line bg-bg-panel px-2 py-1 text-xs font-semibold text-ink-secondary">
                      {formatAtlasCount(yamlData.feature_count)} <T es={"características"} en={"characteristics"} />
                    </span>
                  </div>
                  <div className="px-3 py-2">
                    <div className="h-1.5 overflow-hidden rounded-full bg-bg-input">
                      <div
                        className="h-full rounded-full bg-emerald-500"
                        style={{
                          width: `${
                            yamlData.feature_count
                              ? Math.max(4, Math.round((activeFeatureCount / yamlData.feature_count) * 100))
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                    <div className="mt-1 flex justify-between gap-2 text-[11px] text-ink-secondary">
                      <span>{formatAtlasCount(activeFeatureCount)} {tr("activas", "active")}</span>
                      <span>{formatAtlasCount(yamlData.feature_count)} total</span>
                    </div>
                  </div>
                </div>

                {filteredModules.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-line bg-bg-panel px-4 py-8 text-center text-sm text-ink-secondary">
                    {tr("No hay coincidencias en este YAML.", "No matches in this YAML.")}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {filteredModules.map((module) => {
                      const moduleEnabled = selectedModules.length === 0 || selectedModules.includes(module.name);
                      const moduleSelected = selectedModule === module.name;
                      const moduleActiveFeatures = module.features.filter((feature) =>
                        atlasFeatureEnabled(module, feature, selectedModules, selectedFeatures),
                      ).length;
                      const moduleFeatureTotal = module.features.length;
                      const moduleOverrideCount = module.features.filter((feature) =>
                        Boolean(asObject(featureOverrides[module.name])[feature.name]),
                      ).length;
                      return (
                        <section
                          key={module.name}
                          className={[
                            "overflow-hidden rounded-xl border bg-bg-panel shadow-sm transition-colors",
                            moduleSelected ? "border-sky-400/60 ring-1 ring-sky-400/25" : "border-line",
                            moduleEnabled ? "" : "opacity-60 grayscale",
                          ].join(" ")}
                        >
                          <button
                            type="button"
                            className="flex w-full items-start justify-between gap-3 px-3 py-3 text-left"
                            onClick={() => {
                              setSelectedModule(module.name);
                              setSelectedFeature(module.features[0]?.name ?? "");
                            }}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="rounded-md border border-sky-400/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-200">
                                  <T es={"Módulo"} en={"Module"} />
                                </span>
                                {moduleOverrideCount > 0 && (
                                  <span className="rounded-md border border-amber-400/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-200">
                                    {moduleOverrideCount} <T es={"anular"} en={"annular"} />
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 truncate text-sm font-bold text-ink-primary">{module.name}</div>
                              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-bg-input">
                                <div
                                  className="h-full rounded-full bg-sky-500"
                                  style={{
                                    width: `${
                                      moduleFeatureTotal
                                        ? Math.max(5, Math.round((moduleActiveFeatures / moduleFeatureTotal) * 100))
                                        : 0
                                    }%`,
                                  }}
                                />
                              </div>
                              <div className="mt-1 flex justify-between gap-2 text-[11px] text-ink-secondary">
                                <span>{moduleActiveFeatures} / {moduleFeatureTotal} <T es={"características"} en={"characteristics"} /></span>
                                <span>{moduleEnabled ? tr("activo", "active") : tr("apagado", "disabled")}</span>
                              </div>
                            </div>
                            <AtlasMiniToggle
                              checked={moduleEnabled}
                              label={tr("Activar módulo", "Enable module")}
                              onChange={(checked) => setModuleEnabled(module.name, checked)}
                            />
                          </button>

                          <div className="space-y-2 border-t border-line bg-bg-base/35 p-2">
                            {module.features.map((feature) => {
                              const featureEnabled = atlasFeatureEnabled(module, feature, selectedModules, selectedFeatures);
                              const featureSelected = selectedModule === module.name && selectedFeature === feature.name;
                              const hasOverride = Boolean(asObject(featureOverrides[module.name])[feature.name]);
                              return (
                                <button
                                  key={feature.name}
                                  type="button"
                                  className={[
                                    "grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-3 rounded-lg border p-2.5 text-left transition-colors",
                                    featureSelected
                                      ? "border-emerald-400/60 bg-emerald-500/10 ring-1 ring-emerald-400/25"
                                      : "border-line bg-bg-panel/85 hover:border-line-strong hover:bg-bg-hover",
                                    featureEnabled ? "" : "opacity-60 grayscale",
                                  ].join(" ")}
                                  onClick={() => {
                                    setSelectedModule(module.name);
                                    setSelectedFeature(feature.name);
                                  }}
                                >
                                  <div className="min-w-0">
                                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                      <span className="truncate text-sm font-semibold text-ink-primary">
                                        {feature.name}
                                      </span>
                                      <span className="rounded-full border border-line bg-bg-base px-1.5 py-0.5 text-[10px] font-semibold text-ink-secondary">
                                        {feature.parameter_count} <T es={"parámetros"} en={"parameters"} />
                                      </span>
                                      {hasOverride && (
                                        <span className="rounded-full border border-amber-400/45 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-200">
                                          <T es={"anular"} en={"annular"} />
                                        </span>
                                      )}
                                    </div>
                                    <div className="mt-1 truncate font-mono text-[11px] text-ink-muted">
                                      {atlasNestedPreview(feature, tr)}
                                    </div>
                                  </div>
                                  <AtlasMiniToggle
                                    checked={featureEnabled}
                                    label={tr("Activar feature", "Enable feature")}
                                    onChange={(checked) => setFeatureEnabled(module, feature, checked)}
                                  />
                                </button>
                              );
                            })}
                          </div>
                        </section>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="min-w-0 bg-bg-base p-4">
              <div className="mb-3 overflow-hidden rounded-xl border border-line bg-bg-panel shadow-sm">
                <div className="border-b border-line bg-bg-hover/35 px-3 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                        {tr("Detalle editable", "Editable detail")}
                      </div>
                      <div className="mt-1 flex min-w-0 flex-wrap items-center gap-2">
                        <span className="max-w-full truncate rounded-full border border-sky-400/35 bg-sky-500/10 px-2.5 py-1 text-xs font-semibold text-sky-700 dark:text-sky-200">
                          {selectedModule || tr("sin módulo", "no module")}
                        </span>
                        <ChevronRight className="h-3.5 w-3.5 text-ink-muted" />
                        <span className="max-w-full truncate rounded-full border border-emerald-400/35 bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-200">
                          {selectedFeature || tr("sin feature", "no feature")}
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-wrap justify-end gap-1.5">
                      <span
                        className={[
                          "inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-bold",
                          selectedFeatureEnabled
                            ? "border-emerald-400/45 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200"
                            : "border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-500/40 dark:bg-slate-700/20 dark:text-slate-200",
                        ].join(" ")}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {selectedFeatureEnabled ? tr("Activa", "Active") : tr("Inactiva", "Inactive")}
                      </span>
                      {hasSelectedOverride && (
                        <span className="rounded-full border border-amber-400/45 bg-amber-500/10 px-2 py-1 text-[11px] font-bold text-amber-700 dark:text-amber-200">
                          Override
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="p-3">
                  {selectedFeatureData ? (
                    <div className="space-y-3">
                      <div className="grid gap-2 sm:grid-cols-3">
                        <div className="rounded-lg border border-line bg-bg-base px-3 py-2">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">Feature</div>
                          <div className="mt-1 truncate text-sm font-semibold text-ink-primary">
                            {selectedFeatureData.name}
                          </div>
                        </div>
                        <div className="rounded-lg border border-line bg-bg-base px-3 py-2">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">Params</div>
                          <div className="mt-1 text-sm font-semibold text-ink-primary">
                            {formatAtlasCount(selectedFeatureData.parameter_count)}
                          </div>
                        </div>
                        <div className="rounded-lg border border-line bg-bg-base px-3 py-2">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                            {tr("Secciones", "Sections")}
                          </div>
                          <div className="mt-1 text-sm font-semibold text-ink-primary">
                            {formatAtlasCount(selectedFeatureData.nested_keys.length)}
                          </div>
                        </div>
                      </div>

                      {selectedFeatureData.nested_keys.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {selectedFeatureData.nested_keys.slice(0, 8).map((key) => (
                            <span
                              key={key}
                              className="rounded-full border border-line bg-bg-base px-2 py-1 font-mono text-[11px] text-ink-secondary"
                            >
                              {key}
                            </span>
                          ))}
                          {selectedFeatureData.nested_keys.length > 8 && (
                            <span className="rounded-full border border-line bg-bg-base px-2 py-1 text-[11px] font-semibold text-ink-muted">
                              +{selectedFeatureData.nested_keys.length - 8}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-lg border border-dashed border-line bg-bg-base px-4 py-8 text-center text-sm text-ink-secondary">
                      {tr("Selecciona una feature para ver su detalle.", "Select a feature to see its detail.")}
                    </div>
                  )}
                </div>
              </div>

              <div className="min-w-0 overflow-hidden rounded-xl border border-line bg-bg-panel shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-bg-hover/35 px-3 py-3">
                  <div>
                    <label className="label">
                      {selectedFeature || tr("Selecciona una feature", "Select a feature")}
                    </label>
                    {selectedFeatureData && (
                      <p className="mt-1 text-xs text-ink-secondary">
                        {selectedFeatureData.parameter_count} {tr("parámetro(s) configurables", "configurable parameter(s)")}
                      </p>
                    )}
                  </div>
                  {hasSelectedOverride && (
                    <button type="button" className="btn-secondary text-rose-600" onClick={clearFeatureOverride}>
                      <Trash2 className="h-4 w-4" />
                      {tr("Quitar override", "Clear override")}
                    </button>
                  )}
                </div>
                <div className="max-h-[430px] min-w-0 overflow-y-auto overflow-x-hidden bg-bg-base/35 p-3">
                  {selectedFeature ? (
                    <ConfigObjectEditor
                      value={featureDraftConfig}
                      onChange={setFeatureDraftConfig}
                      tr={tr}
                    />
                  ) : (
                    <div className="rounded-lg border border-dashed border-line bg-bg-panel px-4 py-8 text-center text-sm text-ink-secondary">
                      {tr("Selecciona una feature para editar su configuración.", "Select a feature to edit its configuration.")}
                    </div>
                  )}
                </div>
                {featureDraftError && (
                  <div className="border-t border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">
                    {featureDraftError}
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-bg-panel/80 px-3 py-3">
                  <div className="max-w-xl text-xs text-ink-secondary">
                    {tr(
                      "Los cambios se guardan en el nodo y se aplican sobre un YAML temporal durante la ejecución.",
                      "Changes are saved in the node and applied to a temporary YAML at runtime.",
                    )}
                  </div>
                  <button type="button" className="btn-primary" onClick={applyFeatureDraft} disabled={!selectedFeature}>
                    {tr("Aplicar ajuste", "Apply change")}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {message && (
        <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-200">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-sm text-rose-700 dark:text-rose-200">
          {error}
        </div>
      )}
      <ConfirmDialog
        open={overwriteConfirmOpen}
        title={tr("Sobrescribir YAML", "Overwrite YAML")}
        description={tr(
          `Se sobrescribirá el archivo "${yamlPath}". Esta acción modifica el archivo fuente en disco.`,
          `"${yamlPath}" will be overwritten. This changes the source file on disk.`,
        )}
        tone="warning"
        confirmLabel={actionLoading ? tr("Sobrescribiendo...", "Overwriting...") : tr("Sobrescribir", "Overwrite")}
        loading={actionLoading}
        onCancel={() => setOverwriteConfirmOpen(false)}
        onConfirm={overwriteYaml}
      />
    </div>
  );
}
