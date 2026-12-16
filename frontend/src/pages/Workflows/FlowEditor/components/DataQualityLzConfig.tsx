import { NodeConnectionCheck } from "./NodeDependencyCheck";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Copy, DatabaseZap, Plus, RefreshCw, Search, Trash2 } from "lucide-react";
import { IntegrationConnectionsApi } from "../../../../lib/api";
import type { IntegrationConnection } from "../../../../lib/types";
import {
  newQualityRule, newQualityTable, numericQualityType, QUALITY_METRICS, QUALITY_MODES,
  qualityConfigErrors, qualityProtectedTable, qualityTableNameValid, suggestedQualityPeriods,
  simpleQualityMode, simpleQualityTableNames,
  type QualityFilter, type QualityMetric, type QualityRule, type QualityScope, type QualityTable,
} from "../dataQualityLz";
import { DataQualityLzQuickConfig } from "./DataQualityLzQuickConfig";
import { QualityPeriodRangeConfig } from "./QualityPeriodRangeConfig";
import { isQualityRange } from "../qualityPeriodRange";

type Translate = (es: string, en: string) => string;
type Column = { name: string; type: string };

function ColumnPicker({ columns, selected, onChange, tr }: { columns: Column[]; selected: string[]; onChange: (columns: string[]) => void; tr: Translate }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [pasted, setPasted] = useState("");
  const [missing, setMissing] = useState<string[]>([]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const availableNames = useMemo(() => new Set(columns.map((column) => column.name)), [columns]);
  const matches = useMemo(() => columns.filter((c) => c.name.toLowerCase().includes(search.toLowerCase())), [columns, search]);
  const pageIndex = Math.min(page, Math.max(0, Math.ceil(matches.length / 60) - 1));
  const unavailable = selected.filter((name) => !availableNames.has(name));
  return <div className="space-y-2 rounded-lg border border-line p-3">
    <div className="flex items-center gap-2"><Search className="h-4 w-4 shrink-0 text-ink-muted" /><input aria-label={tr("Buscar columnas", "Search columns")} className="input" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} placeholder={tr("Buscar por nombre o prefijo…", "Search name or prefix…")} /></div>
    <div className="flex flex-wrap items-center gap-2 text-xs"><span className="text-ink-secondary">{selected.length} {tr("seleccionadas", "selected")} · {matches.length} {tr("compatibles", "compatible")}</span>
      <button type="button" className="btn-secondary text-xs" onClick={() => onChange([...new Set([...selected, ...matches.map((c) => c.name)])])}>{tr("Seleccionar coincidencias", "Select matches")}</button>
      <button type="button" className="btn-secondary text-xs" onClick={() => onChange([])}>{tr("Limpiar", "Clear")}</button>
    </div>
    <div className="grid max-h-56 gap-1 overflow-y-auto sm:grid-cols-2">
      {matches.slice(pageIndex * 60, (pageIndex + 1) * 60).map((column) => <label key={column.name} className="flex min-w-0 items-center gap-2 rounded bg-bg-input px-2 py-1.5 text-xs"><input type="checkbox" checked={selectedSet.has(column.name)} onChange={(e) => onChange(e.target.checked ? [...selected, column.name] : selected.filter((name) => name !== column.name))} /><span className="truncate" title={`${column.name} (${column.type})`}>{column.name}<span className="ml-1 text-ink-muted">{column.type}</span></span></label>)}
    </div>
    {!matches.length && <p className="text-xs text-ink-muted">{tr("No hay columnas compatibles. Verifica la tabla o cambia el control.", "No compatible columns. Check the table or change the control.")}</p>}
    {matches.length > 60 && <div className="flex items-center justify-between text-xs"><button type="button" className="btn-secondary" disabled={pageIndex === 0} onClick={() => setPage(pageIndex - 1)}>{tr("Anterior", "Previous")}</button><span>{pageIndex + 1} / {Math.ceil(matches.length / 60)}</span><button type="button" className="btn-secondary" disabled={(pageIndex + 1) * 60 >= matches.length} onClick={() => setPage(pageIndex + 1)}>{tr("Siguiente", "Next")}</button></div>}
    <details><summary className="cursor-pointer text-xs text-brand-600 dark:text-brand-300">{tr("Pegar lista de columnas", "Paste column list")}</summary><textarea aria-label={tr("Lista de columnas", "Column list")} className="input mt-2" value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="ingreso, edad, score" /><button type="button" className="btn-secondary mt-1" onClick={() => { const names = pasted.split(/[\n,;]+/).map((v) => v.trim()).filter(Boolean); const byName = new Map(columns.map((c) => [c.name.toLowerCase(), c.name])); setMissing(names.filter((name) => !byName.has(name.toLowerCase()))); onChange([...new Set([...selected, ...names.flatMap((name) => byName.has(name.toLowerCase()) ? [byName.get(name.toLowerCase())!] : [])])]); }}>{tr("Agregar coincidencias", "Add matches")}</button></details>
    {missing.length > 0 && <p role="alert" className="text-xs text-rose-600 dark:text-rose-300">{tr("No agregadas (ausentes o incompatibles):", "Not added (missing or incompatible):")} {missing.join(", ")}</p>}
    {unavailable.length > 0 && <p role="alert" className="text-xs text-rose-600 dark:text-rose-300">{tr("Revisa columnas seleccionadas no disponibles:", "Review unavailable selected columns:")} {unavailable.join(", ")}</p>}
  </div>;
}

function ScopeEditor({ title, value, onChange, columns, partitions, tr }: { title: string; value: QualityScope; onChange: (scope: QualityScope) => void; columns: Column[]; partitions: string[]; tr: Translate }) {
  const update = (index: number, patch: Partial<QualityFilter>) => onChange({ ...value, filters: value.filters.map((f, i) => i === index ? { ...f, ...patch } : f) });
  const ordered = [...columns].sort((a, b) => Number(partitions.includes(b.name)) - Number(partitions.includes(a.name)));
  return <fieldset className="min-w-0 space-y-3 rounded-xl border border-line p-3"><legend className="px-1 text-sm font-semibold">{title}</legend>
    <label className="block text-xs text-ink-secondary">{tr("Nombre del periodo", "Period name")}<input className="input mt-1" value={value.label} onChange={(e) => onChange({ ...value, label: e.target.value })} placeholder="202608" /></label>
    {value.filters.map((filter, index) => <div key={index} className="space-y-1 rounded-lg bg-bg-hover/30 p-2">
      <div className="flex gap-1"><select aria-label={tr("Columna de filtro", "Filter column")} className="input min-w-0" value={filter.column} onChange={(e) => update(index, { column: e.target.value })}><option value="">{tr("Selecciona columna", "Select column")}</option>{filter.column && !columns.some((c) => c.name === filter.column) && <option value={filter.column}>{filter.column}</option>}{ordered.map((column) => <option key={column.name} value={column.name}>{partitions.includes(column.name) ? "◈ " : ""}{column.name}</option>)}</select><button type="button" className="btn-secondary shrink-0" aria-label={tr("Quitar filtro", "Remove filter")} onClick={() => onChange({ ...value, filters: value.filters.filter((_, i) => i !== index) })}><Trash2 className="h-4 w-4" /></button></div>
      <div className="flex gap-2"><select aria-label={tr("Operador", "Operator")} className="input w-24 shrink-0" value={filter.op} onChange={(e) => update(index, { op: e.target.value as QualityFilter["op"], value: "" })}>{["=", ">=", "<=", ">", "<", "in"].map((op) => <option key={op} value={op}>{op === "in" ? tr("En lista", "In list") : op}</option>)}</select><input aria-label={tr("Valor del filtro", "Filter value")} className="input min-w-0" value={Array.isArray(filter.value) ? filter.value.join(",") : filter.value} onChange={(e) => update(index, { value: filter.op === "in" ? e.target.value.split(",").map((v) => v.trim()) : e.target.value })} placeholder={filter.op === "in" ? "7,8" : "2026"} /></div>
    </div>)}
    <button type="button" className="btn-secondary" onClick={() => onChange({ ...value, filters: [...value.filters, { column: partitions[0] ?? "", op: "=", value: "" }] })}><Plus className="h-4 w-4" />{tr("Filtro", "Filter")}</button>
    <p className="text-xs text-ink-muted">{tr("Se cumplen todos los filtros (AND). ◈ indica partición. Admite parámetros del flujo en los valores.", "All filters apply (AND). ◈ marks partitions. Values support workflow parameters.")}</p>
  </fieldset>;
}

function RuleEditor({ rule, onChange, columns, tr }: { rule: QualityRule; onChange: (rule: QualityRule) => void; columns: Column[]; tr: Translate }) {
  const meta = QUALITY_METRICS.find((m) => m.key === rule.metric)!;
  const compatible = columns.filter((c) => !/^(array|map|struct)\b/i.test(c.type) && (!meta.numeric || numericQualityType(c.type)));
  const update = (patch: Partial<QualityRule>) => onChange({ ...rule, ...patch });
  return <div className="space-y-3">
    {rule.metric !== "row_count" && <ColumnPicker columns={compatible} selected={rule.columns} onChange={(value) => update({ columns: value })} tr={tr} />}
    {meta.numeric && <p className="text-xs text-ink-muted">{tr("Elige medidas de negocio; no promedies documentos ni códigos aunque sean numéricos.", "Choose business measures; do not average IDs or codes even if numeric.")}</p>}
    {rule.metric === "range_pct" && <div className="grid grid-cols-2 gap-2">{(["range_min", "range_max"] as const).map((key, i) => <label key={key} className="text-xs">{i ? tr("Máximo válido", "Valid maximum") : tr("Mínimo válido", "Valid minimum")}<input className="input mt-1" type="number" value={rule[key] ?? ""} onChange={(e) => update({ [key]: e.target.value })} /></label>)}</div>}
    {rule.metric === "category_pct" && <label className="block text-xs">{tr("Categorías (una por línea, máximo 30)", "Categories (one per line, up to 30)")}<textarea className="input mt-1" value={(rule.values ?? []).join("\n")} onChange={(e) => update({ values: e.target.value.split("\n") })} /></label>}
    <div className="grid gap-3 sm:grid-cols-2"><label className="text-xs">{tr("Qué evaluar", "What to evaluate")}<select className="input mt-1" value={rule.mode} onChange={(e) => update({ mode: e.target.value as QualityRule["mode"] })}>{QUALITY_MODES.filter(([mode]) => mode !== "change_pp" || rule.metric.endsWith("_pct")).map(([key, es, en]) => <option key={key} value={key}>{tr(es, en)}</option>)}</select></label><label className="text-xs">{tr("Acción al superar el umbral", "Action above threshold")}<select className="input mt-1" value={rule.action} onChange={(e) => update({ action: e.target.value as QualityRule["action"] })}><option value="warn">{tr("Advertir y continuar", "Warn and continue")}</option><option value="fail">{tr("Fallar el nodo", "Fail node")}</option><option value="report">{tr("Solo informar", "Report only")}</option></select></label></div>
    {rule.action !== "report" && <div className="grid gap-3 sm:grid-cols-2"><label className="text-xs">{tr("Umbral permitido", "Allowed threshold")}<input aria-label={tr("Umbral permitido", "Allowed threshold")} className="input mt-1" type="number" min="0" step="any" value={rule.limit} onChange={(e) => update({ limit: e.target.value })} /></label>{rule.mode !== "value_max" && <label className="text-xs">{tr("Dirección del cambio", "Change direction")}<select className="input mt-1" value={rule.direction ?? "both"} onChange={(e) => update({ direction: e.target.value as QualityRule["direction"] })}><option value="both">{tr("Aumento o caída", "Increase or decrease")}</option><option value="increase">{tr("Solo aumento", "Increase only")}</option><option value="decrease">{tr("Solo caída", "Decrease only")}</option></select></label>}</div>}
    {rule.mode === "change_pct" && <label className="block text-xs text-ink-secondary">{tr("Tolerancia absoluta si la referencia es cero (opcional)", "Absolute tolerance for a zero baseline (optional)")}<input type="number" min="0" step="any" className="input mt-1" value={rule.absolute_tolerance ?? ""} onChange={(e) => update({ absolute_tolerance: e.target.value })} /><span className="helper">{tr("Sin esta tolerancia, una referencia cero se muestra como sin comparación.", "Without this tolerance, a zero baseline is marked not comparable.")}</span></label>}
    {rule.mode === "change_pp" && <p className="helper">{tr("Ejemplo: pasar de 2 % a 5 % aumenta 3 puntos porcentuales.", "Example: going from 2% to 5% increases by 3 percentage points.")}</p>}
    {rule.metric.endsWith("_pct") && <p className="helper">{rule.metric === "null_pct" ? tr("Porcentaje sobre todos los registros.", "Percentage of all rows.") : tr("Porcentaje sobre valores no nulos. Los nulos se revisan por separado.", "Percentage of non-null values. Nulls are checked separately.")}</p>}
    {rule.metric === "ndv" && <p className="helper">{tr("Estimación de diversidad; no certifica ausencia de duplicados.", "Diversity estimate; does not certify uniqueness.")}</p>}
  </div>;
}

type ConfigProps = { config: Record<string, unknown>; setCfg: (key: string, value: unknown) => void; impalaConnections: IntegrationConnection[]; tr: Translate };

export function DataQualityLzConfig(props: ConfigProps) {
  const simple = simpleQualityMode(props.config);
  const { tr } = props;
  return <div data-testid="quality-lz-config" className="space-y-4">
    <div className="flex gap-2" role="group" aria-label={tr("Modo de configuración", "Configuration mode")}>
      <button type="button" className={simple ? "btn-primary" : "btn-secondary"} aria-pressed={simple} onClick={() => props.setCfg("configuration_mode", "simple")}>{tr("Rápido", "Quick")}</button>
      <button type="button" className={!simple ? "btn-primary" : "btn-secondary"} aria-pressed={!simple} onClick={() => {
        if (simple) {
          const previous = (Array.isArray(props.config.tables) ? props.config.tables : []) as QualityTable[];
          props.setCfg("tables", simpleQualityTableNames(props.config).map((name) => previous.find((table) => table.name.toLowerCase() === name) ?? newQualityTable(name)));
        }
        props.setCfg("configuration_mode", "custom");
      }}>{tr("Personalizado", "Custom")}</button>
    </div>
    <QualityPeriodRangeConfig {...props} />
    {simple ? <DataQualityLzQuickConfig {...props} /> : <DataQualityLzAdvancedConfig {...props} />}
  </div>;
}

function DataQualityLzAdvancedConfig({ config, setCfg, impalaConnections, tr }: ConfigProps) {
  const range = isQualityRange(config);
  const tables = (Array.isArray(config.tables) ? config.tables : []) as QualityTable[];
  const [selected, setSelected] = useState(0);
  const [step, setStep] = useState(0);
  const [newNames, setNewNames] = useState("");
  const [notice, setNotice] = useState("");
  const [newMetric, setNewMetric] = useState<QualityMetric>("null_pct");
  const tableIndex = Math.min(selected, Math.max(0, tables.length - 1));
  const table = tables[tableIndex];
  const connectionId = Number(config.connection_id);
  const metadataEnabled = Boolean(connectionId && table && qualityTableNameValid(table.name));
  const metadata = useQuery({ queryKey: ["quality-lz-columns", connectionId, table?.name], queryFn: () => IntegrationConnectionsApi.queryLzTableColumns(connectionId, { table: table.name }), enabled: metadataEnabled, retry: false, staleTime: 60_000 });
  const partitionQuery = useQuery({ queryKey: ["quality-lz-partitions", connectionId, table?.name], queryFn: () => IntegrationConnectionsApi.queryLzTablePartitions(connectionId, { table: table.name }), enabled: metadataEnabled, retry: false, staleTime: 60_000 });
  const columns = metadata.data?.columns ?? [];
  const partitions = partitionQuery.data?.partition_columns.map((c) => c.name) ?? [];
  const errors = qualityConfigErrors(config);
  const patchTable = (patch: Partial<QualityTable>) => setCfg("tables", tables.map((t, i) => i === tableIndex ? { ...t, ...patch } : t));
  const stages = [["Tablas", "Tables"], ["Periodos", "Periods"], ["Controles", "Controls"], ["Revisar", "Review"]];
  return <div className="space-y-4 text-ink-primary">
    <div className="flex gap-3 rounded-xl border border-violet-400/25 bg-violet-500/5 p-4"><DatabaseZap className="h-6 w-6 shrink-0 text-violet-600 dark:text-violet-300" /><div><h3 className="text-sm font-semibold">{tr("Calidad de tablas y cambios entre periodos", "Table quality and period changes")}</h3><p className="mt-1 text-xs leading-5 text-ink-secondary">{tr("Elige tablas, periodos y controles. Recibirás un consolidado y un reporte listo para compartir por correo.", "Choose tables, periods and controls. Receive a consolidated dataset and an email-ready report.")}</p></div></div>
    <nav aria-label={tr("Configuración de calidad", "Quality setup")} className="grid grid-cols-4 gap-1">{stages.map(([es, en], i) => <button key={es} type="button" aria-current={step === i ? "step" : undefined} className={`${step === i ? "btn-primary" : "btn-secondary"} justify-center px-1 text-xs`} onClick={() => setStep(i)}>{i + 1}. {tr(es, en)}</button>)}</nav>
    {step === 0 && <div className="space-y-3"><label className="block text-xs font-semibold">{tr("Conexión Impala ODBC", "Impala ODBC connection")}<select data-config-field="connection_id" className="input mt-1" value={String(config.connection_id ?? "")} onChange={(e) => setCfg("connection_id", e.target.value ? Number(e.target.value) : null)}><option value="">{tr("Selecciona conexión", "Select connection")}</option>{impalaConnections.filter((c) => c.is_active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
    <NodeConnectionCheck id={config.connection_id} /></label>
      <label className="block text-xs font-semibold">{tr("Agregar tablas (una por línea)", "Add tables (one per line)")}<textarea className="input mt-1 min-h-24" value={newNames} onChange={(e) => setNewNames(e.target.value)} placeholder={"resultados_riesgos.clientes\ns_productos.cname"} /></label>
      <button type="button" className="btn-secondary" onClick={() => { const names = [...new Set(newNames.split(/[\n,;]+/).map((n) => n.trim()).filter(Boolean))]; const invalid = names.filter((name) => !qualityTableNameValid(name)); if (invalid.length) { setNotice(tr("Nombres inválidos:", "Invalid names:") + " " + invalid.join(", ")); return; } const added = names.filter((name) => !tables.some((t) => t.name.toLowerCase() === name.toLowerCase())); if (tables.length + added.length > 100) { setNotice(tr("Máximo 100 tablas.", "Maximum 100 tables.")); return; } setCfg("tables", [...tables, ...added.map(newQualityTable)]); setNewNames(""); setNotice(""); if (added.length) setSelected(tables.length); }}><Plus className="h-4 w-4" />{tr("Agregar tablas", "Add tables")}</button>
    </div>}
    {notice && <p role="status" className="rounded-lg border border-amber-400/40 bg-amber-500/5 p-3 text-xs">{notice}</p>}
    {table && step < 3 && <div className="space-y-2"><div className="flex items-center gap-2"><select aria-label={tr("Tabla a configurar", "Table to configure")} className="input min-w-0" value={tableIndex} onChange={(e) => setSelected(Number(e.target.value))}>{tables.map((t, i) => <option key={`${i}:${t.name}`} value={i}>{i + 1}. {t.name}</option>)}</select><button type="button" className="btn-secondary" aria-label={tr("Quitar tabla", "Remove table")} onClick={() => setCfg("tables", tables.filter((_, i) => i !== tableIndex))}><Trash2 className="h-4 w-4" /></button><button type="button" className="btn-secondary" aria-label={tr("Actualizar columnas", "Refresh columns")} onClick={() => { void metadata.refetch(); void partitionQuery.refetch(); }}><RefreshCw className={`h-4 w-4 ${metadata.isFetching ? "animate-spin" : ""}`} /></button></div>
      <p className="text-xs text-ink-muted">{metadata.isFetching ? tr("Leyendo columnas…", "Reading columns…") : `${columns.length} ${tr("columnas", "columns")}`} · {partitions.length} {tr("particiones", "partition columns")}</p>
      {metadata.isError && <p role="alert" className="text-xs text-rose-600 dark:text-rose-300">{tr("No se pudieron leer columnas. Verifica conexión, nombre y permisos; vuelve a actualizar.", "Could not read columns. Check connection, name and permissions, then refresh.")}</p>}
      {partitionQuery.isError && qualityProtectedTable(table.name) && <p role="alert" className="text-xs text-rose-600 dark:text-rose-300">{tr("Esta zona exige particiones. No se podrá ejecutar sin verificarlas en Impala.", "This schema requires partitions. Execution requires verified Impala partition metadata.")}</p>}
    </div>}
    {!table && <p className="rounded-lg border border-dashed border-line p-5 text-center text-sm text-ink-muted">{tr("Agrega tu primera tabla para comenzar.", "Add your first table to get started.")}</p>}
    {table && step === 1 && range && <p className="rounded-lg border border-line p-4 text-sm text-ink-secondary">{tr("El rango elegido arriba reemplaza los filtros de los dos cortes. Dagflow detectará las particiones de cada tabla. Los filtros manuales se conservan para cuando vuelvas a Comparar dos cortes.", "The range above replaces the two period filters. Dagflow will detect each table's partitions. Manual filters are preserved for when you return to Compare two periods.")}</p>}
    {table && step === 1 && !range && <div className="space-y-3"><p className="text-xs leading-5 text-ink-secondary">{tr("Selecciona cortes comparables. Si cada día contiene una fotografía completa, filtra un día por periodo, no todas las fotografías del mes.", "Select comparable slices. For daily full snapshots, select one day per period, not every snapshot in the month.")}</p>
      {suggestedQualityPeriods(partitions) && <button type="button" className="btn-secondary" onClick={() => { const periods = suggestedQualityPeriods(partitions); if (periods) patchTable(periods); }}>{tr("Usar últimos dos periodos calendario cerrados", "Use last two closed calendar periods")}</button>}
      <ScopeEditor title={tr("Periodo actual", "Current period")} value={table.current} onChange={(current) => patchTable({ current })} columns={columns} partitions={partitions} tr={tr} />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(table.reference)} onChange={(e) => patchTable({ reference: e.target.checked ? { label: "Referencia", filters: [] } : null })} />{tr("Comparar con otro periodo", "Compare with another period")}</label>
      {table.reference && <ScopeEditor title={tr("Periodo de referencia", "Reference period")} value={table.reference} onChange={(reference) => patchTable({ reference })} columns={columns} partitions={partitions} tr={tr} />}
      {!qualityProtectedTable(table.name) && !table.current.filters.length && <p className="text-xs text-amber-700 dark:text-amber-200">{tr("Sin filtros se leerá toda la tabla. Recomendamos limitar el alcance.", "Without filters the entire table will be read. We recommend limiting the scope.")}</p>}
    </div>}
    {table && step === 2 && <div className="space-y-3">
      {table.rules.map((rule, index) => { const meta = QUALITY_METRICS.find((m) => m.key === rule.metric); return <details key={`${index}:${rule.metric}`} className="rounded-xl border border-line bg-bg-hover/10" open={table.rules.length === 1 ? true : undefined}><summary className="cursor-pointer px-3 py-3 text-sm font-semibold">{index + 1}. {meta ? tr(meta.es, meta.en) : rule.metric} <span className="font-normal text-ink-muted">· {rule.metric === "row_count" ? tr("tabla", "table") : `${rule.columns.length} ${tr("columnas", "columns")}`}</span></summary><div className="space-y-3 border-t border-line p-3"><RuleEditor rule={rule} columns={columns} tr={tr} onChange={(updated) => patchTable({ rules: table.rules.map((r, i) => i === index ? updated : r) })} /><button type="button" className="btn-secondary text-rose-600 dark:text-rose-300" onClick={() => patchTable({ rules: table.rules.filter((_, i) => i !== index) })}><Trash2 className="h-4 w-4" />{tr("Quitar control", "Remove control")}</button></div></details>; })}
      <div className="flex gap-2"><select aria-label={tr("Nuevo control", "New control")} className="input min-w-0" value={newMetric} onChange={(e) => setNewMetric(e.target.value as QualityMetric)}>{QUALITY_METRICS.map((m) => <option key={m.key} value={m.key}>{tr(m.es, m.en)}</option>)}</select><button type="button" className="btn-secondary" onClick={() => patchTable({ rules: [...table.rules, newQualityRule(newMetric)] })}><Plus className="h-4 w-4" />{tr("Control", "Control")}</button></div>
      {tables.length > 1 && <details className="rounded-lg border border-line p-3"><summary className="cursor-pointer text-xs">{tr("Copiar controles a otras tablas", "Copy controls to other tables")}</summary><p className="my-2 text-xs text-ink-muted">{tr("Se reemplazan los controles de las otras tablas por estos nombres de columnas. Revisa su compatibilidad en cada tabla antes de ejecutar; los periodos no cambian.", "Replaces other tables' controls using these column names. Review compatibility on every table before running; periods do not change.")}</p><button type="button" className="btn-secondary" onClick={() => { setCfg("tables", tables.map((t, i) => i === tableIndex ? t : { ...t, rules: structuredClone(table.rules) })); setNotice(tr("Controles copiados. Revisa las columnas de cada tabla.", "Controls copied. Review each table's columns.")); }}><Copy className="h-4 w-4" />{tr("Reemplazar controles de las otras tablas", "Replace other tables' controls")}</button></details>}
    </div>}
    {step === 3 && <div className="space-y-3"><div className="rounded-xl border border-line p-3"><h4 className="text-sm font-semibold">{tr("Resumen de la evaluación", "Evaluation summary")}</h4>{tables.map((t, i) => <button type="button" key={`${i}:${t.name}`} className="mt-2 block w-full rounded-lg bg-bg-input p-3 text-left text-xs" onClick={() => { setSelected(i); setStep(1); }}><strong>{t.name}</strong><span className="mt-1 block text-ink-secondary">{range ? tr("Evolución del rango seleccionado", "Selected range evolution") : `${t.current?.label ?? ""} → ${t.reference?.label ?? tr("Sin referencia", "No baseline")}`} · {t.rules.length} {tr("controles", "controls")} · {new Set(t.rules.flatMap((r) => r.columns)).size} {tr("columnas", "columns")}</span></button>)}</div>
      {errors.length ? <div role="alert" className="rounded-lg border border-amber-400/40 bg-amber-500/5 p-3 text-xs"><strong>{tr("Completa antes de ejecutar", "Complete before running")}</strong><ul className="mt-2 list-disc space-y-1 pl-4">{errors.map((error) => <li key={error}>{error}</li>)}</ul></div> : <p className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-300"><Check className="h-4 w-4" />{tr("Configuración completa. Al ejecutar se validarán columnas y particiones en Impala.", "Configuration complete. Columns and partitions will be validated in Impala at runtime.")}</p>}
      <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={config.fail_on_incomplete !== false} onChange={(e) => setCfg("fail_on_incomplete", e.target.checked)} />{tr("Fallar el nodo si algún control queda sin evaluación o sin comparación. Los errores de consulta siempre fallan.", "Fail the node for unevaluated or non-comparable controls. Query errors always fail.")}</label>
      <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={config.email_only_issues !== false} onChange={(e) => setCfg("email_only_issues", e.target.checked)} />{tr("En el cuerpo del correo, mostrar solo advertencias e incidencias. El reporte adjunto conserva todos los controles.", "Email body shows only warnings and issues. The attached report retains every control.")}</label>
<details className="rounded-lg border border-line p-3"><summary className="cursor-pointer text-xs font-semibold">{tr("Ejecución y referencia histórica", "Execution and historical baseline")}</summary><div className="mt-3 space-y-3"><div className="grid grid-cols-2 gap-2"><label className="text-xs">{tr("Columnas por bloque (1–50)", "Columns per batch (1–50)")}<input type="number" min="1" max="50" className="input mt-1" value={String(config.batch_size ?? 25)} onChange={(e) => setCfg("batch_size", e.target.value)} /></label><label className="text-xs">{tr("Timeout por consulta (s)", "Query timeout (s)")}<input type="number" min="1" max="86400" className="input mt-1" value={String(config.query_timeout_seconds ?? 300)} onChange={(e) => setCfg("query_timeout_seconds", e.target.value)} /></label></div>{!range && <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={config.reuse_reference === true} onChange={(e) => setCfg("reuse_reference", e.target.checked)} />{tr("Confirmo que el corte de referencia es inmutable: permitir reutilizar sus métricas guardadas.", "I confirm the baseline slice is immutable: allow saved metric reuse.")}</label>}<p className="helper">{range ? tr("En evolución, cada período se consulta de nuevo y se usa una sola vez por bloque; no se reutilizan perfiles de otras ejecuciones.", "In evolution mode, each period is freshly queried once per batch; profiles from other executions are not reused.") : tr("Si se recarga ese corte, desactiva esta opción y ejecuta otra vez para actualizar sus métricas. El periodo actual siempre se consulta.", "If that slice is reloaded, disable this option and run again to refresh its metrics. The current period is always queried.")}</p></div></details>
      <p className="rounded-lg border border-sky-400/30 bg-sky-500/5 p-3 text-xs">{tr("Conecta Send Email después de este nodo. Allí podrás incluir la tabla en el mensaje o adjuntar el reporte sin escribir expresiones.", "Connect Send Email after this node to insert the table or attach the report without writing expressions.")}</p>
    </div>}
    <div className="flex justify-between"><button type="button" className="btn-secondary" disabled={step === 0} onClick={() => setStep(step - 1)}>{tr("Anterior", "Previous")}</button><button type="button" className="btn-primary" disabled={step === 3 || !tables.length} onClick={() => setStep(step + 1)}>{tr("Siguiente", "Next")}</button></div>
  </div>;
}
