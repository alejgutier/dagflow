import { NodeConnectionCheck, NodeSecretCheck } from "./NodeDependencyCheck";
import { KeyRound, Ship } from "lucide-react";

import type { IntegrationConnection, Secret } from "../../../../lib/types";
import type { NodeFormState } from "../nodeConfig/types";
import { HARBOR_OPERATIONS, HARBOR_PARTITION_MODES } from "../nodeConfig/harborSparkyConfig";

type Translate = (es: string, en: string) => string;

interface HarborConfigProps {
  state: NodeFormState;
  impalaConnections: IntegrationConnection[];
  activeSecrets: Secret[];
  setCfg: (key: string, value: unknown) => void;
  tr: Translate;
}

export function HarborConfig({
  state,
  impalaConnections,
  activeSecrets,
  setCfg,
  tr,
}: HarborConfigProps) {
  const harborOperation = String(state.config.operation ?? "migrate_to_cdp");
  const harborOperationMeta =
    HARBOR_OPERATIONS.find((item) => item.value === harborOperation) ?? HARBOR_OPERATIONS[0];
  const harborNeedsTarget = harborOperation === "migrate_to_cdp" || harborOperation === "migrate_to_onprem";
  const harborIsDownload = harborOperation === "download_onprem" || harborOperation === "download_cdp";
  const harborNeedsProcessZone = true;
  const harborNeedsPassword = harborOperation !== "list_partitions";
  const harborSourceEnv =
    harborOperation === "migrate_to_cdp" || harborOperation === "download_onprem" ? "OnPremise" : "CDP";
  const harborTargetEnv = harborOperation === "migrate_to_cdp" ? "CDP" : "OnPremise";
  const harborPartitionMode = String(state.config.partition_mode ?? "none");
  const targetProcessZone = String(state.config.target_process_zone ?? state.config.process_zone ?? "proceso");

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-3">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-cyan-500/15 p-2 text-cyan-600 dark:text-cyan-300">
            <Ship className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-semibold text-ink-primary">Harbor</div>
            <p className="mt-1 text-sm text-ink-secondary">
              {tr(
                "Transporta tablas entre ambientes Impala usando DSN ODBC ya configurados en Conexiones.",
                "Move tables across Impala environments using ODBC DSNs already configured in Connections.",
              )}
            </p>
          </div>
        </div>
      </div>

      <div>
        <label className="label">{tr("Operación", "Operation")}</label>
        <div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-2">
          {HARBOR_OPERATIONS.map((operation) => {
            const active = operation.value === harborOperation;
            return (
              <button
                key={operation.value}
                type="button"
                className={`rounded-lg border px-3 py-2 text-left transition ${
                  active
                    ? "border-cyan-500 bg-cyan-500/10 text-ink-primary"
                    : "border-line bg-bg-hover/20 text-ink-secondary hover:border-cyan-500/50"
                }`}
                onClick={() => setCfg("operation", operation.value)}
              >
                <div className="text-sm font-semibold">{tr(operation.labelEs, operation.labelEn)}</div>
                <div className="mt-1 text-xs text-ink-muted">
                  {tr(operation.descriptionEs, operation.descriptionEn)}
                </div>
              </button>
            );
          })}
        </div>
        <div className="helper">
          {tr(harborOperationMeta.descriptionEs, harborOperationMeta.descriptionEn)}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <label className="label">{tr(`DSN origen ${harborSourceEnv}`, `${harborSourceEnv} source DSN`)}</label>
          <select data-config-field="source_connection_id"
            className="input mt-1"
            aria-label={tr(`DSN origen ${harborSourceEnv}`, `${harborSourceEnv} source DSN`)}
            value={(state.config.source_connection_id as number | null) ?? ""}
            onChange={(event) => setCfg("source_connection_id", event.target.value ? Number(event.target.value) : null)}
          >
            <option value="">{tr("— Selecciona conexión —", "— Select connection —")}</option>
            {impalaConnections.map((connection) => (
              <option key={connection.id} value={connection.id}>
                {connection.name} · {(connection.config?.dsn as string) || connection.tenant_id}
              </option>
            ))}
          </select>
          <NodeConnectionCheck id={state.config.source_connection_id} />
        </div>
        {harborNeedsTarget ? (
          <div>
            <label className="label">{tr(`DSN destino ${harborTargetEnv}`, `${harborTargetEnv} target DSN`)}</label>
            <select data-config-field="target_connection_id"
              className="input mt-1"
              aria-label={tr(`DSN destino ${harborTargetEnv}`, `${harborTargetEnv} target DSN`)}
              value={(state.config.target_connection_id as number | null) ?? ""}
              onChange={(event) => setCfg("target_connection_id", event.target.value ? Number(event.target.value) : null)}
            >
              <option value="">{tr("— Selecciona conexión —", "— Select connection —")}</option>
              {impalaConnections.map((connection) => (
                <option key={connection.id} value={connection.id}>
                  {connection.name} · {(connection.config?.dsn as string) || connection.tenant_id}
                </option>
              ))}
            </select>
            <NodeConnectionCheck id={state.config.target_connection_id} />
          </div>
        ) : (
          <div className="rounded-lg border border-line bg-bg-hover/30 px-3 py-2 text-sm text-ink-secondary">
            <div className="font-semibold text-ink-primary">
              {tr("Sin DSN destino", "No target DSN")}
            </div>
            <p className="mt-1 text-xs">
              {tr("La descarga escribe archivos en el equipo servidor.", "Download writes files on the server machine.")}
            </p>
          </div>
        )}
      </div>
      {impalaConnections.length === 0 && (
        <div className="helper">
          {tr(
            "Crea primero conexiones Impala ODBC en la sección Conexiones.",
            "Create Impala ODBC connections in Connections first.",
          )}
        </div>
      )}

      <div className={`grid grid-cols-1 gap-4 ${harborNeedsTarget ? "md:grid-cols-2" : ""}`}>
        <div>
          <label className="label">{tr(`Tabla(s) origen ${harborSourceEnv}`, `${harborSourceEnv} source table(s)`)}</label>
          <textarea
            className="input-mono mt-1 min-h-[90px]"
            aria-label={tr(`Tabla(s) origen ${harborSourceEnv}`, `${harborSourceEnv} source table(s)`)}
            value={(state.config.source_table as string) ?? ""}
            onChange={(event) => setCfg("source_table", event.target.value)}
            placeholder={"proceso.tabla_origen\nproceso.otra_tabla"}
          />
          <div className="helper">
            {tr("Una tabla por línea, o separadas por coma.", "One table per line, or comma-separated.")}
          </div>
        </div>
        {harborNeedsTarget && (
          <div>
            <label className="label">{tr("Tabla(s) destino", "Target table(s)")}</label>
            <textarea
              className="input-mono mt-1 min-h-[90px]"
              aria-label={tr("Tabla(s) destino", "Target table(s)")}
              value={(state.config.target_table as string) ?? ""}
              onChange={(event) => setCfg("target_table", event.target.value)}
              placeholder={"proceso.tabla_destino\nproceso.otra_tabla_destino"}
            />
            <div className="helper">
              {tr(
                "Puedes poner una sola tabla destino o una por cada origen.",
                "Use one target table or one per source table.",
              )}
            </div>
          </div>
        )}
      </div>

      {(harborNeedsProcessZone || harborNeedsPassword) && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {harborNeedsProcessZone && (
            <div>
              <label className="label">{tr("Zona de proceso origen", "Source process zone")}</label>
              <input
                className="input mt-1"
                aria-label={tr("Zona de proceso origen", "Source process zone")}
                value={(state.config.process_zone as string) ?? "proceso"}
                onChange={(event) => setCfg("process_zone", event.target.value)}
                placeholder="proceso"
              />
            </div>
          )}
          {harborNeedsTarget && (
            <div>
              <label className="label">{tr("Zona de proceso destino", "Target process zone")}</label>
              <input
                className="input mt-1"
                aria-label={tr("Zona de proceso destino", "Target process zone")}
                value={targetProcessZone}
                onChange={(event) => setCfg("target_process_zone", event.target.value)}
                placeholder="proceso"
              />
              <div className="helper">
                {tr(
                  "Si el destino usa otra zona, indícala aquí.",
                  "Enter the destination zone when it differs from the source.",
                )}
              </div>
            </div>
          )}
          {harborNeedsPassword && (
            <div>
              <label className="label flex items-center gap-2">
                <KeyRound className="h-3.5 w-3.5 text-cyan-400" />
                {tr("Password OnPrem desde Bóveda", "OnPrem password from Vault")}
              </label>
              <select data-config-field="onprem_password_secret_id"
                className="input mt-1"
                aria-label={tr("Password OnPrem desde Bóveda", "OnPrem password from Vault")}
                value={(state.config.onprem_password_secret_id as number | null) ?? ""}
                onChange={(event) =>
                  setCfg("onprem_password_secret_id", event.target.value ? Number(event.target.value) : null)
                }
              >
                <option value="">{tr("— Selecciona secreto —", "— Select secret —")}</option>
                {activeSecrets.map((secret) => (
                  <option key={secret.id} value={secret.id}>
                    {secret.name}
                  </option>
                ))}
              </select>
              <NodeSecretCheck id={(state.config.onprem_password_secret_id as number | null) ?? ""} />
              <div className="helper">
                {tr(
                  "Dagflow lo inyecta como variable de entorno temporal, no lo guarda en el nodo.",
                  "Dagflow injects it as a temporary environment variable; it is not stored in the node.",
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="rounded-xl border border-line bg-bg-hover/25 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-ink-primary">{tr("Particiones", "Partitions")}</div>
            <p className="helper mt-1">
              {tr(
                "Déjalo en tabla completa si no quieres filtrar. Para lotes puedes definir filtros por tabla.",
                "Leave full table if you do not want filtering. For batches you can define per-table filters.",
              )}
            </p>
          </div>
          <select
            className="input w-full md:w-[220px]"
            value={harborPartitionMode}
            onChange={(event) => setCfg("partition_mode", event.target.value)}
          >
            {HARBOR_PARTITION_MODES.map((mode) => (
              <option key={mode.value} value={mode.value}>
                {tr(mode.labelEs, mode.labelEn)}
              </option>
            ))}
          </select>
        </div>
        {harborPartitionMode === "list" && (
          <div className="mt-3">
            <label className="label">{tr("Particiones", "Partitions")}</label>
            <textarea
              className="input-mono mt-1 min-h-[74px]"
              value={(state.config.partitions as string) ?? ""}
              onChange={(event) => setCfg("partitions", event.target.value)}
              placeholder={"20250419\n20250519\n20250619"}
            />
          </div>
        )}
        {harborPartitionMode === "range" && (
          <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="label">{tr("Desde", "From")}</label>
              <input
                className="input-mono mt-1"
                value={(state.config.partition_start as string) ?? ""}
                onChange={(event) => setCfg("partition_start", event.target.value)}
                placeholder="202501"
              />
            </div>
            <div>
              <label className="label">{tr("Hasta", "To")}</label>
              <input
                className="input-mono mt-1"
                value={(state.config.partition_end as string) ?? ""}
                onChange={(event) => setCfg("partition_end", event.target.value)}
                placeholder="202506"
              />
            </div>
          </div>
        )}
        {harborPartitionMode === "per_table" && (
          <div className="mt-3">
            <label className="label">{tr("Filtro por tabla", "Per-table filter")}</label>
            <textarea
              className="input-mono mt-1 min-h-[100px]"
              value={(state.config.partitions_by_table as string) ?? ""}
              onChange={(event) => setCfg("partitions_by_table", event.target.value)}
              placeholder={"proceso.tabla_a=202501,202502\nproceso.tabla_b=202503"}
            />
            <div className="helper">
              {tr("Formato: tabla=particion1,particion2. También acepta JSON.", "Format: table=partition1,partition2. JSON also works.")}
            </div>
          </div>
        )}
      </div>

      {harborIsDownload && (
        <div className="rounded-xl border border-line bg-bg-hover/25 p-4">
          <div className="text-sm font-semibold text-ink-primary">
            {tr("Opciones de descarga", "Download options")}
          </div>
          <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="label">{tr("Formato", "Format")}</label>
              <select
                className="input mt-1"
                value={(state.config.fmt as string) ?? "parquet"}
                onChange={(event) => setCfg("fmt", event.target.value)}
              >
                <option value="parquet">Parquet</option>
                <option value="csv">CSV</option>
              </select>
            </div>
            <div>
              <label className="label">{tr("Estrategia", "Strategy")}</label>
              <select
                className="input mt-1"
                value={(state.config.strategy as string) ?? "multiple"}
                onChange={(event) => setCfg("strategy", event.target.value)}
              >
                <option value="multiple">{tr("Múltiples archivos", "Multiple files")}</option>
                <option value="single">{tr("Archivo único", "Single file")}</option>
              </select>
            </div>
            <div>
              <label className="label">{tr("Directorio de salida", "Output directory")}</label>
              <input
                className="input-mono mt-1"
                value={(state.config.output_dir as string) ?? ""}
                onChange={(event) => setCfg("output_dir", event.target.value)}
                placeholder={tr("vacío = harbor_downloads", "empty = harbor_downloads")}
              />
            </div>
            {(state.config.fmt ?? "parquet") === "csv" && (
              <div>
                <label className="label">{tr("Delimitador CSV", "CSV delimiter")}</label>
                <input
                  className="input-mono mt-1"
                  value={(state.config.delimiter as string) ?? ";"}
                  onChange={(event) => setCfg("delimiter", event.target.value)}
                  placeholder=";"
                />
              </div>
            )}
          </div>
        </div>
      )}

      {harborOperation === "migrate_to_cdp" && (
        <div>
          <label className="label">{tr("WebHDFS URL (opcional)", "WebHDFS URL (optional)")}</label>
          <input
            className="input-mono mt-1"
            value={(state.config.webhdfs_url as string) ?? ""}
            onChange={(event) => setCfg("webhdfs_url", event.target.value)}
            placeholder="https://..."
          />
        </div>
      )}

      <div className="rounded-xl border border-line bg-bg-hover/25 p-4">
        <div className="text-sm font-semibold text-ink-primary">{tr("Avanzado", "Advanced")}</div>
        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
          <label className="flex items-center gap-2 text-sm text-ink-primary">
            <input
              type="checkbox"
              checked={state.config.install_harbor !== false}
              onChange={(event) => setCfg("install_harbor", event.target.checked)}
            />
            {tr(
              "Preparar Harbor 1.0.4 en un entorno aislado",
              "Set up Harbor 1.0.4 in an isolated environment",
            )}
          </label>
          <label className="flex items-center gap-2 text-sm text-ink-primary">
            <input
              type="checkbox"
              checked={Boolean(state.config.fail_fast)}
              onChange={(event) => setCfg("fail_fast", event.target.checked)}
            />
            {tr("Detener lote en el primer error", "Stop batch on first error")}
          </label>
          <div>
            <label className="label">
              {tr("Python ejecutable (opcional)", "Python executable (optional)")}
            </label>
            <input
              className="input-mono mt-1"
              value={(state.config.python_executable as string) ?? ""}
              onChange={(event) => setCfg("python_executable", event.target.value)}
              placeholder="/usr/bin/python"
            />
          </div>
          <div>
            <label className="label">cwd</label>
            <input
              className="input-mono mt-1"
              value={(state.config.cwd as string) ?? ""}
              onChange={(event) => setCfg("cwd", event.target.value)}
              placeholder={tr("opcional", "optional")}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
