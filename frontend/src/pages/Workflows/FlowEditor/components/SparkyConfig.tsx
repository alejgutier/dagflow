import { NodeConnectionCheck, NodeSecretCheck } from "./NodeDependencyCheck";
import { T, useTr } from "../../../../lib/i18n";
import { type ReactNode } from "react";
import { ChevronDown, CloudLightning, FileCode2, KeyRound, Table2 } from "lucide-react";

import type { IntegrationConnection } from "../../../../lib/types";

type Translate = (es: string, en: string) => string;

interface SecretOption {
  id: number;
  name: string;
}

interface SparkyConfigProps {
  config: Record<string, unknown>;
  impalaConnections: IntegrationConnection[];
  activeSecrets: SecretOption[];
  setCfg: (key: string, value: unknown) => void;
  renderEtlDatasetSelect: (label: string, pathKey: string, nodeKey: string, helper?: string, defaultIndex?: number) => ReactNode;
  renderInputSchemaSummary: () => ReactNode;
  tr: Translate;
}

const SPARKY_HOSTNAMES = [
  "sbmdeblze003.bancolombia.corp",
  "sbmdeblze004.bancolombia.corp",
];

const SPARKY_UPLOAD_MODES = [
  {
    value: "dataframe",
    labelEs: "Dataset del flujo",
    labelEn: "Flow dataset",
    descriptionEs: "Usa la salida cacheada de un nodo anterior y llama subir_df.",
    descriptionEn: "Uses a cached upstream node output and calls subir_df.",
  },
  {
    value: "csv",
    labelEs: "CSV local",
    labelEn: "Local CSV",
    descriptionEs: "Sube un archivo CSV desde el computador con subir_csv.",
    descriptionEn: "Uploads a local CSV file with subir_csv.",
  },
  {
    value: "excel",
    labelEs: "Excel local",
    labelEn: "Local Excel",
    descriptionEs: "Sube un archivo Excel desde el computador con subir_excel.",
    descriptionEn: "Uploads a local Excel file with subir_excel.",
  },
] as const;

const SPARKY_WRITE_MODES = ["overwrite", "append"] as const;

function csvText(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean).join(", ");
  if (value === null || value === undefined) return "";
  return String(value);
}

function csvItems(value: unknown): string[] {
  return csvText(value)
    .split(/[,\n;]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function SparkyConfig({
  config,
  impalaConnections,
  activeSecrets,
  setCfg,
  renderEtlDatasetSelect,
  renderInputSchemaSummary,
  tr,
}: SparkyConfigProps) {
  const sparkyEnvironment = String(config.environment ?? "onpremise");
  const sparkyUploadMode = String(config.upload_mode ?? "dataframe");
  const sparkySelectedMode =
    SPARKY_UPLOAD_MODES.find((mode) => mode.value === sparkyUploadMode) ?? SPARKY_UPLOAD_MODES[0];
  const rawWriteMode = String(config.modo ?? "overwrite");
  const sparkyWriteMode = SPARKY_WRITE_MODES.includes(rawWriteMode as (typeof SPARKY_WRITE_MODES)[number])
    ? rawWriteMode
    : "overwrite";
  const sparkyPartitionCount = csvItems(config.partition).length;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-violet-500/30 bg-violet-500/10 px-4 py-3">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-violet-500/15 p-2 text-violet-600 dark:text-violet-300">
            <CloudLightning className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-semibold text-ink-primary">Sparky</div>
            <p className="mt-1 text-sm text-ink-secondary">
              {tr(
                "Carga datasets del flujo o archivos locales en Impala/Hadoop usando sparky-bc.",
                "Loads flow datasets or local files into Impala/Hadoop using sparky-bc.",
              )}
            </p>
          </div>
        </div>
      </div>

      <div>
        <label className="label">{tr("Ambiente", "Environment")}</label>
        <div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-2">
          {[
            {
              value: "onpremise",
              titleEs: "OnPremise",
              titleEn: "OnPremise",
              descriptionEs: tr("Usa Sparky con password desde Bóveda y host 003/004.", "Use Sparky with password from Vault and host 003/004."),
              descriptionEn: "Uses Sparky with Vault password and host 003/004.",
            },
            {
              value: "cloud",
              titleEs: "CDP Public Cloud",
              titleEn: "CDP Public Cloud",
              descriptionEs: "Usa SparkyCDP con project_name y DSN configurado.",
              descriptionEn: "Uses SparkyCDP with project_name and configured DSN.",
            },
          ].map((environment) => {
            const active = sparkyEnvironment === environment.value;
            return (
              <button
                key={environment.value}
                type="button"
                className={`rounded-lg border px-3 py-2 text-left transition ${
                  active
                    ? "border-violet-500 bg-violet-500/10 text-ink-primary"
                    : "border-line bg-bg-hover/20 text-ink-secondary hover:border-violet-500/50"
                }`}
                onClick={() => setCfg("environment", environment.value)}
              >
                <div className="text-sm font-semibold">{tr(environment.titleEs, environment.titleEn)}</div>
                <div className="mt-1 text-xs text-ink-muted">
                  {tr(environment.descriptionEs, environment.descriptionEn)}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <label className="label">{tr("Qué vas a subir", "What to upload")}</label>
        <div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-3">
          {SPARKY_UPLOAD_MODES.map((mode) => {
            const active = sparkySelectedMode.value === mode.value;
            return (
              <button
                key={mode.value}
                type="button"
                className={`rounded-lg border px-3 py-2 text-left transition ${
                  active
                    ? "border-violet-500 bg-violet-500/10 text-ink-primary"
                    : "border-line bg-bg-hover/20 text-ink-secondary hover:border-violet-500/50"
                }`}
                onClick={() => setCfg("upload_mode", mode.value)}
              >
                <div className="text-sm font-semibold">{tr(mode.labelEs, mode.labelEn)}</div>
                <div className="mt-1 text-xs text-ink-muted">{tr(mode.descriptionEs, mode.descriptionEn)}</div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <label className="label">{tr("Conexión Impala ODBC", "Impala ODBC connection")}</label>
          <select data-config-field="connection_id"
            className="input mt-1"
            value={(config.connection_id as number | null) ?? ""}
            onChange={(event) => setCfg("connection_id", event.target.value ? Number(event.target.value) : null)}
          >
            <option value="">{tr("-- Selecciona conexión --", "-- Select connection --")}</option>
            {impalaConnections.map((connection) => (
              <option key={connection.id} value={connection.id}>
                {connection.name} · {(connection.config?.dsn as string) || connection.tenant_id}
              </option>
            ))}
          </select>
          <NodeConnectionCheck id={config.connection_id} />
          {impalaConnections.length === 0 && (
            <div className="helper">
              {tr(
                "Crea primero una conexión Impala ODBC en la sección Conexiones.",
                "Create an Impala ODBC connection in Connections first.",
              )}
            </div>
          )}
        </div>

        {sparkyEnvironment === "cloud" ? (
          <div>
            <label className="label">{tr("Project name SparkyCDP", "SparkyCDP project name")}</label>
            <input
              className="input mt-1"
              value={(config.project_name as string) ?? "dagflow_sparky"}
              onChange={(event) => setCfg("project_name", event.target.value)}
              placeholder="dagflow_sparky"
            />
            <div className="helper">
              {tr(
                "Nombre operativo para crear la sesión de Sparky en CDP.",
                "Operational name used to create the Sparky session in CDP.",
              )}
            </div>
          </div>
        ) : (
          <div>
            <label className="label">{tr("Host Sparky OnPremise", "OnPremise Sparky host")}</label>
            <select
              className="input mt-1"
              value={(config.hostname as string) ?? SPARKY_HOSTNAMES[0]}
              onChange={(event) => setCfg("hostname", event.target.value)}
            >
              {SPARKY_HOSTNAMES.map((hostname) => (
                <option key={hostname} value={hostname}>
                  {hostname}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {sparkyEnvironment === "onpremise" && (
        <div>
          <label className="label flex items-center gap-2">
            <KeyRound className="h-3.5 w-3.5 text-violet-400" />
            {tr("Password desde Bóveda", "Password from Vault")}
          </label>
          <select data-config-field="password_secret_id"
            className="input mt-1"
            value={(config.password_secret_id as number | null) ?? ""}
            onChange={(event) => setCfg("password_secret_id", event.target.value ? Number(event.target.value) : null)}
          >
            <option value="">{tr("-- Selecciona secreto --", "-- Select secret --")}</option>
            {activeSecrets.map((secret) => (
              <option key={secret.id} value={secret.id}>
                {secret.name}
              </option>
            ))}
          </select>
          <NodeSecretCheck id={(config.password_secret_id as number | null) ?? ""} />
          <div className="helper">
            {tr(
              "Dagflow lo lee al ejecutar y no guarda la contraseña en el nodo.",
              "Dagflow reads it at runtime and does not store the password in the node.",
            )}
          </div>
        </div>
      )}

      <div className="rounded-xl border border-line bg-bg-hover/25 p-4">
        <div className="mb-3 flex items-start gap-3">
          <div className="rounded-lg bg-bg-input p-2 text-violet-500">
            {sparkyUploadMode === "dataframe" ? <Table2 className="h-4 w-4" /> : <FileCode2 className="h-4 w-4" />}
          </div>
          <div>
            <div className="text-sm font-semibold text-ink-primary">
              {tr(sparkySelectedMode.labelEs, sparkySelectedMode.labelEn)}
            </div>
            <div className="mt-1 text-xs text-ink-muted">
              {tr(sparkySelectedMode.descriptionEs, sparkySelectedMode.descriptionEn)}
            </div>
          </div>
        </div>

        {sparkyUploadMode === "dataframe" ? (
          <div className="space-y-3">
            {renderEtlDatasetSelect(tr("Dataset de entrada", "Input dataset"), "input_path", "input_node_key")}
            {renderInputSchemaSummary()}
            <label className="flex items-start gap-2 rounded-lg border border-line bg-bg-panel px-3 py-2 text-sm text-ink-secondary">
              <input
                type="checkbox"
                className="mt-1"
                checked={Boolean(config.parquet)}
                onChange={(event) => setCfg("parquet", event.target.checked)}
              />
              <span>
                <span className="block font-semibold text-ink-primary">parquet=True</span>
                <span className="text-xs">
                  {tr(
                    "Actívalo solo si tu versión de Sparky espera ese parámetro en subir_df.",
                    "Enable only if your Sparky version expects this subir_df parameter.",
                  )}
                </span>
              </span>
            </label>
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <label className="label">{tr("Ruta local del archivo", "Local file path")}</label>
              <input
                className="input-mono mt-1"
                value={(config.file_path as string) ?? ""}
                onChange={(event) => setCfg("file_path", event.target.value)}
                placeholder={
                  sparkyUploadMode === "csv" ? "/Users/alejandro/Downloads/base.csv" : "/Users/alejandro/Downloads/base.xlsx"
                }
              />
              <div className="helper">
                {tr("La ruta se evalúa en este computador local.", "The path is evaluated on this local computer.")}
              </div>
            </div>
            {sparkyUploadMode === "csv" && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div>
                  <label className="label">{tr("Separador", "Separator")}</label>
                  <input
                    className="input-mono mt-1"
                    value={(config.csv_sep as string) ?? ";"}
                    onChange={(event) => setCfg("csv_sep", event.target.value)}
                    placeholder=";"
                  />
                </div>
                <div>
                  <label className="label">{tr("Encoding", "Encoding")}</label>
                  <input
                    className="input-mono mt-1"
                    value={(config.encoding as string) ?? "utf-8"}
                    onChange={(event) => setCfg("encoding", event.target.value)}
                    placeholder="utf-8"
                  />
                </div>
                <label className="flex items-center gap-2 rounded-lg border border-line bg-bg-panel px-3 py-2 text-sm text-ink-secondary">
                  <input
                    type="checkbox"
                    checked={config.csv_header !== false}
                    onChange={(event) => setCfg("csv_header", event.target.checked)}
                  />
                  {tr("Tiene encabezado", "Has header")}
                </label>
              </div>
            )}
            {sparkyUploadMode === "excel" && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className="label">sheetname</label>
                  <input
                    className="input-mono mt-1"
                    value={(config.sheet_name as string) ?? ""}
                    onChange={(event) => setCfg("sheet_name", event.target.value)}
                    placeholder={tr("opcional, ej. 1 o Hoja1", "optional, e.g. 1 or Sheet1")}
                  />
                </div>
                <div>
                  <label className="label">{tr("Encoding", "Encoding")}</label>
                  <input
                    className="input-mono mt-1"
                    value={(config.encoding as string) ?? "utf-8"}
                    onChange={(event) => setCfg("encoding", event.target.value)}
                    placeholder="utf-8"
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-line bg-bg-hover/25 p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-ink-primary">
              {tr("Destino en Impala/Hadoop", "Impala/Hadoop target")}
            </div>
            <p className="helper mt-1">
              {tr(
                "Usa el nombre completo de la tabla, incluyendo esquema o zona. Dagflow no envía zona por separado.",
                "Use the full table name, including schema or zone. Dagflow does not send zone separately.",
              )}
            </p>
          </div>
          <span className="rounded-md border border-line bg-bg-input px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
            {sparkyPartitionCount
              ? tr(`${sparkyPartitionCount} partición(es)`, `${sparkyPartitionCount} partition(s)`)
              : tr("sin partición", "no partition")}
          </span>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label className="label"><T es={"nombre_tabla"} en={"table_name"} /></label>
            <input
              className="input-mono mt-1"
              value={(config.target_table as string) ?? ""}
              onChange={(event) => setCfg("target_table", event.target.value)}
              placeholder="proceso_riesgos.mi_tabla"
            />
          </div>
          <div>
            <label className="label"><T es={"modo"} en={"mode"} /></label>
            <select className="input mt-1" value={sparkyWriteMode} onChange={(event) => setCfg("modo", event.target.value)}>
              {SPARKY_WRITE_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {mode}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label"><T es={"dividir"} en={"split"} /></label>
            <input
              className="input-mono mt-1"
              value={csvText(config.partition)}
              onChange={(event) => setCfg("partition", event.target.value)}
              placeholder="ingestion_year, ingestion_month"
            />
          </div>
        </div>
      </div>

      <details className="group rounded-xl border border-line bg-bg-hover/20">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
          <div>
            <div className="text-sm font-semibold text-ink-primary">
              {tr("Opciones avanzadas Sparky", "Advanced Sparky options")}
            </div>
            <div className="mt-1 text-xs text-ink-muted"><T es="spark_options, kwargs adicionales y ajustes puntuales." en="spark_options, additional kwargs, and specific settings." /></div>
          </div>
          <ChevronDown className="h-4 w-4 text-ink-muted transition group-open:rotate-180" />
        </summary>
        <div className="space-y-3 border-t border-line px-4 py-4">
          <div>
            <label className="label">spark_options</label>
            <textarea
              className="input-mono mt-1 min-h-[74px]"
              value={(config.spark_options as string) ?? ""}
              onChange={(event) => setCfg("spark_options", event.target.value)}
              placeholder="--conf spark.sql.shuffle.partitions=200"
            />
          </div>
          <div>
            <label className="label">kwargs</label>
            <textarea
              className="input-mono mt-1 min-h-[86px]"
              value={(config.extra_options as string) ?? ""}
              onChange={(event) => setCfg("extra_options", event.target.value)}
              placeholder={"encoding=utf-8\nsep=;\nquotechar=\""}
            />
            <div className="helper">
              {tr(
                "Un argumento por línea en formato llave=valor. Dagflow convierte true/false/null y números simples.",
                "One argument per line as key=value. Dagflow converts true/false/null and simple numbers.",
              )}
            </div>
          </div>
        </div>
      </details>
    </div>
  );
}
