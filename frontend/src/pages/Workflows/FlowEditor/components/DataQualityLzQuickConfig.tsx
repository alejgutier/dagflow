import { NodeConnectionCheck } from "./NodeDependencyCheck";
import { SIMPLE_QUALITY_CHECKS, simpleQualityTableText, qualityConfigErrors } from "../dataQualityLz";
import type { IntegrationConnection } from "../../../../lib/types";

export function DataQualityLzQuickConfig({ config, setCfg, impalaConnections, tr }: {
  config: Record<string, unknown>; setCfg: (key: string, value: unknown) => void;
  impalaConnections: IntegrationConnection[]; tr: (es: string, en: string) => string;
}) {
  const checks = (Array.isArray(config.simple_checks) ? config.simple_checks : ["row_count", "null_pct"]) as string[];
  const errors = qualityConfigErrors(config);
  return <div className="space-y-4 text-ink-primary" data-testid="quality-lz-quick">
    <label className="block text-sm font-medium">{tr("Conexión", "Connection")}
      <select data-config-field="connection_id" className="input mt-1" value={String(config.connection_id ?? "")} onChange={(event) => setCfg("connection_id", event.target.value ? Number(event.target.value) : null)}>
        <option value="">{tr("Selecciona una conexión", "Select a connection")}</option>
        {impalaConnections.filter((connection) => connection.is_active).map((connection) => <option key={connection.id} value={connection.id}>{connection.name}</option>)}
      </select>
      <NodeConnectionCheck id={config.connection_id} />
    </label>
    <label className="block text-sm font-medium">{tr("Tablas a revisar", "Tables to check")}
      <textarea className="input mt-1 min-h-20" value={simpleQualityTableText(config)} onChange={(event) => setCfg("simple_tables", event.target.value)} placeholder={"resultados_riesgos.clientes\ns_productos.productos"} />
      <span className="mt-1 block text-xs font-normal text-ink-muted">{tr("Una por línea. Los controles se aplican a todas.", "One per line. Checks apply to every table.")}</span>
    </label>
    <fieldset><legend className="mb-2 text-sm font-semibold">{tr("¿Qué quieres revisar?", "What do you want to check?")}</legend>
      <div className="grid gap-2 sm:grid-cols-2">{SIMPLE_QUALITY_CHECKS.slice(0, 6).map((check) => <label key={check.key} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors ${checks.includes(check.key) ? "border-brand-500/60 bg-brand-500/10" : "border-line bg-bg-panel hover:bg-bg-hover"}`}>
        <input type="checkbox" className="mt-0.5" checked={checks.includes(check.key)} onChange={(event) => setCfg("simple_checks", event.target.checked ? [...checks, check.key] : checks.filter((key) => key !== check.key))} />
        <span className="min-w-0"><span className="block text-sm font-medium">{tr(check.es, check.en)}</span><span className="mt-1 block text-xs text-ink-secondary">{tr(check.description, check.descriptionEn)}</span></span>
      </label>)}</div>
    </fieldset>
    <p className="text-xs leading-5 text-ink-secondary">{config.period_mode === "range" ? tr("Evalúa los períodos del rango seleccionado. Dagflow elige las columnas compatibles y deja un informe de su evolución.", "Assesses the selected range. Dagflow chooses compatible columns and reports their evolution.") : tr("Compara el último periodo disponible con el anterior. Dagflow elige las columnas compatibles y deja un reporte con lo encontrado.", "Compares the latest available period with the previous one. Dagflow chooses compatible columns and produces a findings report.")}</p>
    <details className="rounded-lg border border-line p-3"><summary className="cursor-pointer text-sm font-medium">{tr("Opciones avanzadas (opcional)", "Advanced options (optional)")}</summary>
      <div className="mt-3 space-y-4">
        <div className="flex flex-wrap gap-3">{SIMPLE_QUALITY_CHECKS.slice(6).map((check) => <label key={check.key} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={checks.includes(check.key)} onChange={(event) => setCfg("simple_checks", event.target.checked ? [...checks, check.key] : checks.filter((key) => key !== check.key))} />{tr(check.es, check.en)}</label>)}</div>
        <div className="grid gap-3 sm:grid-cols-2">{([
          ["change_limit", 10, "Cambio permitido (%)", "Allowed change (%)"],
          ["null_limit", 2, "Nulos permitidos (%)", "Allowed nulls (%)"],
          ["zero_limit", 2, "Ceros permitidos (%)", "Allowed zeros (%)"],
          ["negative_limit", 0, "Negativos permitidos (%)", "Allowed negatives (%)"],
        ] as const).map(([key, fallback, es, en]) => <label key={key} className="text-xs">{tr(es, en)}<input type="number" min="0" step="any" className="input mt-1" value={String(config[`simple_${key}`] ?? fallback)} onChange={(event) => setCfg(`simple_${key}`, event.target.value)} /></label>)}</div>
        <label className="block text-xs">{tr("Si encuentra un problema", "When an issue is found")}<select className="input mt-1" value={String(config.simple_action ?? "warn")} onChange={(event) => setCfg("simple_action", event.target.value)}><option value="warn">{tr("Advertir y continuar", "Warn and continue")}</option><option value="fail">{tr("Fallar el nodo", "Fail the node")}</option><option value="report">{tr("Solo informar", "Report only")}</option></select></label>
        <p className="text-xs leading-5 text-ink-muted">{tr("Valores iniciales: cambios mayores a 10 %, nulos o ceros mayores a 2 % y cualquier negativo generan advertencia. Son ajustables. En medidas numéricas se excluyen IDs y particiones. Usa Personalizado para elegir columnas, fechas, rangos o categorías por tabla.", "Defaults: changes above 10%, nulls or zeros above 2%, and any negatives produce warnings. Adjust as needed. Numeric measures exclude IDs and partitions. Use Custom for per-table columns, dates, ranges or categories.")}</p>
        <p className="text-xs leading-5 text-ink-muted">{tr("Periodo disponible no significa carga finalizada. Sin fechas reconocibles o sin referencia suficiente, el nodo explica qué falta; no inventa periodos ni evita la protección de particiones.", "An available period does not mean a completed load. Without recognizable dates or a sufficient baseline, the node explains what is missing; it never invents periods or bypasses partition protection.")}</p>
      </div>
    </details>
    {errors.length > 0 && <p role="status" className="text-xs text-ink-muted">{errors[0]}</p>}
    <p className="text-xs text-ink-muted">{tr("Pulsa Ejecutar. Después abre el informe del nodo para ver el resumen por tabla, o Resultados para filtrar el detalle en español.", "Click Run. Then open the node report for a table-by-table overview, or Results to filter the details.")}</p>
  </div>;
}
