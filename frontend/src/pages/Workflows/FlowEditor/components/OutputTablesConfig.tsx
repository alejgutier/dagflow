import { Plus, Trash2 } from "lucide-react";
import { useTr } from "../../../../lib/i18n";
import type { IntegrationConnection } from "../../../../lib/types";

type TableOutput = { connection_id: number | ""; table: string; cutoff: string; partition_column: string };

export function OutputTablesConfig({ value, connections, detached, onChange, waitForJob }: {
  value: unknown;
  connections: IntegrationConnection[];
  detached: boolean;
  onChange: (outputs: TableOutput[]) => void;
  waitForJob: () => void;
}) {
  const tr = useTr();
  const outputs = Array.isArray(value) ? value as TableOutput[] : [];
  const active = connections.filter(connection => connection.is_active);

  function update(index: number, patch: Partial<TableOutput>) {
    onChange(outputs.map((output, position) => position === index ? { ...output, ...patch } : output));
  }

  return <details className="rounded-lg border border-line bg-bg-panel p-3">
    <summary className="cursor-pointer font-medium text-ink-primary">
      {tr("Tablas de salida", "Output tables")}{outputs.length ? ` · ${outputs.length}` : ""}
    </summary>
    <div className="mt-3 space-y-3">
      <p className="text-xs text-ink-secondary">{tr(
        "Declara las tablas que deja este paso. Al terminar, Dagflow guardará una copia para Semantic y Paradox.",
        "Declare the tables this step produces. When it finishes, Dagflow will save a snapshot for Semantic and Paradox.",
      )}</p>
      {detached && outputs.length > 0 && <div className="flex flex-wrap items-center gap-2 text-xs">
        <p>{tr("Para publicar las tablas, Dagflow debe esperar a que termine el job.", "Dagflow must wait for the job to finish to publish its tables.")}</p>
        <button type="button" className="btn-secondary" onClick={waitForJob}>
          {tr("Esperar a que termine", "Wait for the job")}
        </button>
      </div>}
      {outputs.map((output, index) => <fieldset key={index} className="grid gap-2 rounded-md border border-line p-2 sm:grid-cols-2">
        <legend className="px-1 text-xs font-medium">{tr(`Salida ${index + 1}`, `Output ${index + 1}`)}</legend>
        <label className="block">
          <span className="label">{tr("Conexión Impala", "Impala connection")}</span>
          <select className="input w-full" value={output.connection_id}
            onChange={e => update(index, { connection_id: e.target.value ? Number(e.target.value) : "" })}>
            <option value="">{tr("Elige una conexión", "Choose a connection")}</option>
            {output.connection_id && !active.some(item => item.id === output.connection_id) &&
              <option value={output.connection_id} disabled>{tr("Conexión no disponible", "Connection unavailable")}</option>}
            {active.map(connection => <option key={connection.id} value={connection.id}>{connection.name}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="label">{tr("Tabla", "Table")}</span>
          <input className="input w-full" value={output.table} maxLength={255} placeholder="base.tabla"
            onChange={e => update(index, { table: e.target.value })} />
        </label>
        <label className="block">
          <span className="label">{tr("Fecha de corte", "Cutoff date")}</span>
          <input className="input w-full" value={output.cutoff} placeholder="$fechahoy"
            onChange={e => update(index, { cutoff: e.target.value })} />
        </label>
        <label className="block">
          <span className="label">{tr("Columna de partición (opcional)", "Partition column (optional)")}</span>
          <input className="input w-full" value={output.partition_column} placeholder="fecha_corte"
            onChange={e => update(index, { partition_column: e.target.value })} />
        </label>
        <button type="button" className="btn-secondary w-fit" onClick={() => onChange(outputs.filter((_, i) => i !== index))}>
          <Trash2 size={14} />{tr(`Quitar salida ${index + 1}`, `Remove output ${index + 1}`)}
        </button>
      </fieldset>)}
      {outputs.length > 0 && <p className="text-xs text-ink-secondary">{tr(
        "El corte acepta una fecha, un parámetro como $fechahoy o una referencia XCom. La columna de partición limita la lectura a ese corte.",
        "Use a date, a parameter such as $fechahoy, or an XCom reference. The partition column limits the read to that cutoff.",
      )}</p>}
      {!active.length && <p className="text-xs text-ink-secondary">
        {tr("Configura una conexión Impala ODBC activa en Conexiones.", "Set up an active Impala ODBC connection in Connections.")}
      </p>}
      {outputs.length < 16 && <button type="button" className="btn-secondary" disabled={!active.length}
        onClick={() => onChange([...outputs, { connection_id: active.length === 1 ? active[0].id : "",
          table: "", cutoff: "$fechahoy", partition_column: "" }])}>
        <Plus size={14} />{tr("Agregar tabla de salida", "Add output table")}
      </button>}
    </div>
  </details>;
}
