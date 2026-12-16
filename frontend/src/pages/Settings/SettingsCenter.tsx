import { T, useTr } from "../../lib/i18n";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  Archive,
  BookOpen,
  CheckCircle2,
  Database,
  FolderOpen,
  MonitorCog,
  RotateCcw,
  Save,
  Settings,
} from "lucide-react";

import { PageHeader } from "../../components/PageHeader";
import { useToast } from "../../components/Toast";
import { apiErrorMessage, DEVELOPMENT_CONSOLE_KEY, DevelopmentNodesApi, ProjectsApi, SettingsApi } from "../../lib/api";
import { manualHref } from "../../lib/manualTopics";
import type { DagflowSettings } from "../../lib/types";
import { useLanguage } from "../../lib/i18n";
import { OperationalHandoffPanel } from "./OperationalHandoffPanel";
import { ConfigurationChecksPanel } from "./ConfigurationChecksPanel";

type SectionKey = Exclude<keyof DagflowSettings, "schema_version">;

const SECTIONS: Array<{
  key: SectionKey;
  title: string;
  eyebrow: string;
  description: string;
  icon: typeof Settings;
}> = [
  {
    key: "general",
    title: "General",
    eyebrow: "Identidad de uso",
    description: "Idioma, formatos y punto de entrada preferido.",
    icon: Settings,
  },
  {
    key: "canvas",
    title: "Canvas",
    eyebrow: "Diseño de flujos",
    description: "Grilla, minimapa y conexiones del editor visual.",
    icon: MonitorCog,
  },
  {
    key: "etl",
    title: "ETL y cache",
    eyebrow: "Datos locales",
    description: "Ruta del cache, previews y límites para datos grandes.",
    icon: Database,
  },
];

function cloneSettings(settings: DagflowSettings): DagflowSettings {
  return JSON.parse(JSON.stringify(settings)) as DagflowSettings;
}

function settingsKey(settings: DagflowSettings | null) {
  return settings ? JSON.stringify(settings) : "";
}

function Field({
  label,
  helper,
  children,
}: {
  label: string;
  helper?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <div className="mt-1">{children}</div>
      {helper && <span className="helper">{helper}</span>}
    </label>
  );
}

function Toggle({
  checked,
  onChange,
  label,
  helper,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  helper?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={
        "flex w-full items-start justify-between gap-4 rounded-lg border px-3 py-3 text-left transition-colors " +
        (checked
          ? "border-emerald-400/45 bg-emerald-500/10"
          : "border-line bg-bg-input/55 hover:border-line-strong hover:bg-bg-hover")
      }
    >
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-ink-primary">{label}</span>
        {helper && <span className="mt-1 block text-xs leading-5 text-ink-muted">{helper}</span>}
      </span>
      <span
        className={
          "mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full border p-0.5 transition-colors " +
          (checked ? "border-emerald-500 bg-emerald-500" : "border-line-strong bg-bg-base")
        }
      >
        <span
          className={
            "h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform " +
            (checked ? "translate-x-4" : "translate-x-0")
          }
        />
      </span>
    </button>
  );
}

function SelectField<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (value: T) => void;
  options: Array<{ value: T; label: string }>;
}) {
  return (
    <select className="input" value={value} onChange={(event) => onChange(event.target.value as T)}>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

function NumberField({
  value,
  min,
  max,
  step = 1,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  return (
    <input
      className="input"
      type="number"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
    />
  );
}

function previewRowsLabel(value: number): string {
  return value <= 0 ? "Todas las filas" : `${value.toLocaleString("es-CO")} filas`;
}

function GigabytesField({
  valueMb,
  minGb,
  maxGb,
  onChangeMb,
}: {
  valueMb: number;
  minGb: number;
  maxGb: number;
  onChangeMb: (value: number) => void;
}) {
  return (
    <input
      className="input"
      type="number"
      min={minGb}
      max={maxGb}
      step={1}
      value={Math.max(minGb, Math.round(valueMb / 1024))}
      onChange={(event) => onChangeMb(Math.round(Number(event.target.value) * 1024))}
    />
  );
}

function SectionPanel({
  title,
  eyebrow,
  icon: Icon,
  children,
}: {
  title: string;
  eyebrow: string;
  icon: typeof Settings;
  children: ReactNode;
}) {
  return (
    <section className="rounded-lg border border-line bg-bg-panel shadow-card">
      <div className="flex items-center gap-3 border-b border-line px-4 py-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-bg-input text-brand-600 dark:text-brand-300">
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-muted">{eyebrow}</div>
          <h2 className="text-base font-semibold text-ink-primary">{title}</h2>
        </div>
      </div>
      <div className="grid gap-4 p-4 md:grid-cols-2">{children}</div>
    </section>
  );
}

function SummaryCard({
  label,
  value,
  helper,
  icon: Icon,
}: {
  label: string;
  value: string;
  helper: string;
  icon: typeof Settings;
}) {
  return (
    <div className="rounded-lg border border-line bg-bg-panel p-4 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-muted">{label}</div>
          <div className="mt-2 text-xl font-semibold text-ink-primary">{value}</div>
          <div className="mt-1 text-xs leading-5 text-ink-secondary">{helper}</div>
        </div>
        <span className="rounded-lg border border-line bg-bg-input p-2 text-brand-600 dark:text-brand-300">
          <Icon className="h-4 w-4" />
        </span>
      </div>
    </div>
  );
}

export function SettingsCenter() {
  const developmentConsole = useQuery({ queryKey: DEVELOPMENT_CONSOLE_KEY, queryFn: DevelopmentNodesApi.console, retry: false });
  const tr = useTr();
  const toast = useToast();
  const { setLanguage } = useLanguage();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const activeSection = SECTIONS.find(({ key }) => key === params.get("section"))?.key ?? "general";
  const [draft, setDraft] = useState<DagflowSettings | null>(null);

  const settingsQuery = useQuery({
    queryKey: ["settings", "me"],
    queryFn: SettingsApi.me,
    staleTime: 30_000,
  });
  useEffect(() => {
    if (settingsQuery.data?.settings) {
      setDraft(cloneSettings(settingsQuery.data.settings));
    }
  }, [settingsQuery.data?.settings]);

  const savedKey = settingsKey(settingsQuery.data?.settings ?? null);
  const draftKey = settingsKey(draft);
  const isDirty = Boolean(draft && savedKey && draftKey !== savedKey);

  const save = useMutation({
    mutationFn: async () => {
      if (!draft) throw new Error("No hay configuración cargada.");
      return SettingsApi.update(draft);
    },
    onSuccess: (data) => {
      qc.setQueryData(["settings", "me"], data);
      setDraft(cloneSettings(data.settings));
      setLanguage(data.settings.general.language);
      toast.success(tr("Configuración actualizada", "Updated settings"), tr("Dagflow guardó tus preferencias.", "Dagflow saved your preferences."));
    },
    onError: (error) => toast.error(tr("No se pudo guardar", "Could not save"), apiErrorMessage(error, "Revisa la configuración e intenta de nuevo.")),
  });

  const reset = useMutation({
    mutationFn: SettingsApi.reset,
    onSuccess: (data) => {
      qc.setQueryData(["settings", "me"], data);
      setDraft(cloneSettings(data.settings));
      setLanguage(data.settings.general.language);
      toast.info(tr("Preferencias restauradas", "Preferences restored"), tr("Dagflow volvió a los valores recomendados.", "Dagflow restored the recommended values."));
    },
    onError: (error) => toast.error(tr("No se pudo restaurar", "Could not restore"), apiErrorMessage(error, "Intenta de nuevo.")),
  });

  const updateSection = <K extends SectionKey>(section: K, patch: Partial<DagflowSettings[K]>) => {
    setDraft((current) => {
      if (!current) return current;
      return {
        ...current,
        [section]: {
          ...(current[section] as Record<string, unknown>),
          ...patch,
        },
      };
    });
  };

  const pickCacheDirectory = useMutation({
    mutationFn: () => ProjectsApi.pickDirectory(draft?.etl.cache_dir || null),
    onSuccess: (result) => {
      if (!result.path) return;
      updateSection("etl", { cache_dir: result.path });
      toast.info(tr("Ruta seleccionada", "Path selected"), tr("Guarda los cambios para usar esta carpeta como caché ETL.", "Save changes to use this folder as an ETL cache."));
    },
    onError: (error) => toast.error(tr("No se pudo abrir el explorador", "Could not open explorer"), apiErrorMessage(error, "Revisa la ruta local.")),
  });

  const summary = useMemo(() => {
    if (!draft) return null;
    return [
      {
        label: "Canvas",
        value: "Compacto",
        helper: `${draft.canvas.show_grid ? "Grilla visible" : "Grilla oculta"} · ${draft.canvas.show_first_flow_guide ? "guía activa" : "guía oculta"}`,
        icon: MonitorCog,
      },
      {
        label: "ETL",
        value: previewRowsLabel(draft.etl.preview_rows),
        helper: draft.etl.cache_dir ? "Cache configurable · recomendado: 10.000" : "Cache predeterminado · recomendado: 10.000",
        icon: Database,
      },
      {
        label: "Datos",
        value: `${Math.round(draft.etl.dataframe_safe_limit_mb / 1024)} GB`,
        helper: "Límite seguro para cargas locales",
        icon: Archive,
      },
    ];
  }, [draft]);

  if (settingsQuery.isPending || !draft) {
    return (
      <div>
        <PageHeader title={tr("Configuración", "Configuration")} subtitle={tr("Preparando el centro de control de Dagflow.", "Preparing the Dagflow control center.")} />
        <div className="grid gap-3 md:grid-cols-3">
          {[0, 1, 2].map((item) => (
            <div key={item} className="h-28 animate-pulse rounded-lg border border-line bg-bg-panel" />
          ))}
        </div>
      </div>
    );
  }

  const currentSection = SECTIONS.find((section) => section.key === activeSection) ?? SECTIONS[0];

  return (
    <div>
      <PageHeader
        title={tr("Configuración", "Configuration")}
        subtitle={tr("Preferencias reales de Dagflow para entrada inicial, canvas, cache ETL y límites de datos grandes.", "Actual Dagflow preferences for initial input, canvas, ETL cache and big data limits.")}
        actions={
          <>
            {(developmentConsole.data?.can_manage || developmentConsole.data?.password_access) &&
              <Link to="/admin/development-nodes" className="btn-secondary">
              <MonitorCog className="h-4 w-4" /> <T es="Nodos de desarrollo" en="Development nodes" />
            </Link>}
            <button
              type="button"
              className="btn-secondary"
              onClick={() => reset.mutate()}
              disabled={reset.isPending || save.isPending}
            >
              <RotateCcw className="h-4 w-4" />
              <T es={"Restaurar"} en={"Restore"} />
            </button>
            <button
              type="button"
              className={isDirty ? "btn-primary btn-save-pulse" : "btn-secondary"}
              onClick={() => save.mutate()}
              disabled={!isDirty || save.isPending || reset.isPending}
            >
              <Save className="h-4 w-4" />
              {save.isPending ? "Guardando..." : tr("Guardar cambios", "Save changes")}
            </button>
          </>
        }
      />

      <div className="mb-4 grid gap-3 xl:grid-cols-3">
        {summary?.map((item) => <SummaryCard key={item.label} {...item} />)}
      </div>

      <OperationalHandoffPanel onRestored={() => qc.invalidateQueries()} />
      <ConfigurationChecksPanel />

      <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
        <aside className="h-fit rounded-lg border border-line bg-bg-panel p-2 shadow-card lg:sticky lg:top-3">
          <div className="px-2 py-2">
            <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-muted">
              <T es={"Centro de control"} en={"control center"} />
            </div>
            <div className="mt-1 text-sm font-semibold text-ink-primary"><T es={"Preferencias"} en={"Preferences"} /></div>
          </div>
          <div className="space-y-1">
            {SECTIONS.map(({ key, title, description, icon: Icon }) => (
              <button
                key={key}
                type="button"
                onClick={() => setParams((current) => {
                  const next = new URLSearchParams(current);
                  if (key === "general") next.delete("section");
                  else next.set("section", key);
                  return next;
                }, { replace: true })}
                className={
                  "flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors " +
                  (activeSection === key
                    ? "border-brand-500/50 bg-brand-500/10 text-ink-primary"
                    : "border-transparent text-ink-secondary hover:border-line hover:bg-bg-hover hover:text-ink-primary")
                }
              >
                <Icon className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{title}</span>
                  <span className="mt-0.5 block text-xs leading-4 text-ink-muted">{description}</span>
                </span>
              </button>
            ))}
          </div>
          <div className="mt-3 rounded-lg border border-line bg-bg-input/55 p-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-ink-primary">
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              <T es={"Guardado por usuario"} en={"Saved by user"} />
            </div>
            <p className="mt-1 text-xs leading-5 text-ink-muted">
              <T es={"Estos cambios no alteran contratos de nodos ni flujos existentes."} en={"These changes do not alter existing node contracts or flows."} />
            </p>
          </div>
        </aside>

        <div className="space-y-4">
          {currentSection.key === "general" && (
            <SectionPanel title={currentSection.title} eyebrow={currentSection.eyebrow} icon={currentSection.icon}>
              <Field label={tr("Idioma", "Language")} helper={tr("Se aplica inmediatamente al guardar la configuración.", "It is applied immediately when you save the configuration.")}>
                <SelectField
                  value={draft.general.language}
                  onChange={(language) => updateSection("general", { language })}
                  options={[
                    { value: "es", label: "Español" },
                    { value: "en", label: "English" },
                  ]}
                />
              </Field>
              <Field label={tr("Página inicial", "Home page")} helper={tr("Dagflow abrirá esta sección al entrar a la raíz de la aplicación.", "Dagflow will open this section when entering the root of the application.")}>
                <SelectField
                  value={draft.general.start_page}
                  onChange={(start_page) => updateSection("general", { start_page })}
                  options={[
                    { value: "dashboard", label: "Dashboard" },
                    { value: "workflows", label: "Flujos" },
                    { value: "executions", label: "Ejecuciones" },
                    { value: "projects", label: "Proyectos" },
                  ]}
                />
              </Field>
            </SectionPanel>
          )}

          {currentSection.key === "canvas" && (
            <SectionPanel title={currentSection.title} eyebrow={currentSection.eyebrow} icon={currentSection.icon}>
              <Field label={tr("Estilo de conexiones", "Connection style")}>
                <SelectField
                  value={draft.canvas.connection_style}
                  onChange={(connection_style) => updateSection("canvas", { connection_style })}
                  options={[
                    { value: "smooth", label: "Curvas suaves" },
                    { value: "step", label: "Ortogonal" },
                    { value: "straight", label: "Recto" },
                  ]}
                />
              </Field>
              <Toggle
                checked={draft.canvas.show_minimap}
                onChange={(show_minimap) => updateSection("canvas", { show_minimap })}
                label={tr("Mostrar minimapa", "Show minimap")}
              />
              <Toggle
                checked={draft.canvas.show_grid}
                onChange={(show_grid) => updateSection("canvas", { show_grid })}
                label={tr("Mostrar grilla", "Show grid")}
              />
              <Toggle
                checked={draft.canvas.show_first_flow_guide}
                onChange={(show_first_flow_guide) => updateSection("canvas", { show_first_flow_guide })}
                label={tr("Mostrar guía inicial del canvas", "Show initial canvas guide")}
                helper={tr("Desactívala para que Dagflow no muestre nunca la guía flotante dentro del canvas.", "Disable it so that Dagflow never shows the floating guide inside the canvas.")}
              />
            </SectionPanel>
          )}

          {currentSection.key === "etl" && (
            <SectionPanel title={currentSection.title} eyebrow={currentSection.eyebrow} icon={currentSection.icon}>
              <Field label={tr("Filas de preview", "Preview rows")} helper={tr("Usa 0 para mostrar todas las filas disponibles. El valor recomendado por defecto es 10.000.", "Use 0 to display all available rows. The default recommended value is 10,000.")}>
                <NumberField
                  value={draft.etl.preview_rows}
                  min={0}
                  max={1000000}
                  onChange={(preview_rows) => updateSection("etl", { preview_rows })}
                />
              </Field>
              <Field
                label={tr("Carpeta de cache ETL", "ETL cache folder")}
                helper={tr("Por defecto Dagflow usa ~/Documents/dagflow_data/etl_cache y crea la carpeta si no existe. Cambia esta ruta si quieres ubicar el cache en otro disco.", "By default Dagflow uses ~/Documents/dagflow_data/etl_cache and creates the folder if it does not exist. Change this path if you want to locate the cache on another disk.")}
              >
                <div className="flex gap-2">
                  <input
                    className="input-mono"
                    value={draft.etl.cache_dir}
                    onChange={(event) => updateSection("etl", { cache_dir: event.target.value })}
                    placeholder="~/Documents/dagflow_data/etl_cache"
                  />
                  <button
                    type="button"
                    className="btn-secondary shrink-0"
                    onClick={() => pickCacheDirectory.mutate()}
                    disabled={pickCacheDirectory.isPending}
                  >
                    <FolderOpen className="h-4 w-4" />
                    {pickCacheDirectory.isPending ? "Abriendo..." : "Examinar"}
                  </button>
                </div>
              </Field>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <Link className="text-brand-600 underline dark:text-brand-300" to="/resources" target="_blank" rel="noreferrer">
                  {tr("Ver caché en Recursos", "Open cache in Resources")}
                </Link>
                <Link className="inline-flex items-center gap-1 text-brand-600 underline dark:text-brand-300"
                  to={manualHref("resources-cache")} target="_blank" rel="noreferrer">
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />{tr("Ver guía de caché", "See cache guide")}
                </Link>
              </div>
              <Field label={tr("Límite seguro DataFrame (GB)", "Safe DataFrame Limit (GB)")} helper={tr("Recomendado para equipos analíticos con datasets grandes. Máximo 1024 GB.", "Recommended for analytical teams with large datasets. Maximum 1024 GB.")}>
                <GigabytesField
                  valueMb={draft.etl.dataframe_safe_limit_mb}
                  minGb={1}
                  maxGb={1024}
                  onChangeMb={(dataframe_safe_limit_mb) => updateSection("etl", { dataframe_safe_limit_mb })}
                />
              </Field>
            </SectionPanel>
          )}

          <section className="rounded-lg border border-line bg-bg-panel p-4 shadow-card">
            <div className="flex items-start gap-3">
              <span className="rounded-lg border border-line bg-bg-input p-2 text-brand-600 dark:text-brand-300">
                <Archive className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-ink-primary"><T es={"Preparado para configuración administrada"} en={"Managed Configuration Ready"} /></div>
                <p className="mt-1 text-xs leading-5 text-ink-secondary">
                  <T es={"Esta versión guarda preferencias por usuario. Si más adelante necesitas políticas globales de equipo, se puede promover esta misma estructura sin rediseñar el producto."} en={"This version saves preferences per user. If you later need global team policies, you can promote this same structure without redesigning the product."} />
                </p>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
