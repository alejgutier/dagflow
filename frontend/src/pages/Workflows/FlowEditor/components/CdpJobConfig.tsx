import { NodeSecretCheck } from "./NodeDependencyCheck";
import { T, useTr } from "../../../../lib/i18n";
import { FileCode2, KeyRound, RefreshCw } from "lucide-react";

import type { CdpCmlJob, CdpCmlProject } from "../../../../lib/types";
import type { NodeFormState } from "../NodeConfigModal";
import { PythonCodeEditor } from "./CodeEditors";

type Translate = (es: string, en: string) => string;

interface SecretOption {
  id: number;
  name: string;
}

interface AsyncList<T> {
  data?: T[];
  isFetching: boolean;
  error: unknown;
}

interface PendingAction {
  isPending: boolean;
  mutate: () => void;
}

interface CdpJobConfigProps {
  state: NodeFormState;
  activeSecrets: SecretOption[];
  isLegacyCml: boolean;
  cmlHost: string;
  cmlApiKeySecretId: number | null;
  selectedCmlProjectId: string;
  selectedCmlProjectName: string;
  cmlJobScriptPath: string;
  canLoadCmlScript: boolean;
  cmlProjects: AsyncList<CdpCmlProject>;
  cmlJobs: AsyncList<CdpCmlJob>;
  cmlScriptLoadedPath: string;
  cmlScriptContent: string;
  cmlScriptError: string | null;
  cmlScriptSaved: string | null;
  loadCmlScript: PendingAction;
  clearCmlJobWith: (configPatch: Record<string, unknown>) => void;
  selectCmlProject: (project: CdpCmlProject | null) => void;
  selectCmlJob: (job: CdpCmlJob | null) => void;
  setLegacyJobUrl: (value: string) => void;
  setCfg: (key: string, value: unknown) => void;
  setCfgMany: (patch: Record<string, unknown>) => void;
  setCmlScriptContent: (value: string) => void;
  setCmlScriptLoadedPath: (value: string) => void;
  setCmlScriptError: (value: string | null) => void;
  setCmlScriptSaved: (value: string | null) => void;
  tr: Translate;
}

function queryErrorText(error: unknown, fallback: string): string {
  if (!error) return fallback;
  const withResponse = error as { response?: { data?: { detail?: string } }; message?: string };
  return withResponse.response?.data?.detail ?? withResponse.message ?? fallback;
}

export function CdpJobConfig({
  state,
  activeSecrets,
  isLegacyCml,
  cmlHost,
  cmlApiKeySecretId,
  selectedCmlProjectId,
  selectedCmlProjectName,
  cmlJobScriptPath,
  canLoadCmlScript,
  cmlProjects,
  cmlJobs,
  cmlScriptLoadedPath,
  cmlScriptContent,
  cmlScriptError,
  cmlScriptSaved,
  loadCmlScript,
  clearCmlJobWith,
  selectCmlProject,
  selectCmlJob,
  setLegacyJobUrl,
  setCfg,
  setCfgMany,
  setCmlScriptContent,
  setCmlScriptLoadedPath,
  setCmlScriptError,
  setCmlScriptSaved,
  tr,
}: CdpJobConfigProps) {
  const cmlProjectOptions = cmlProjects.data ?? [];
  const cmlJobOptions = cmlJobs.data ?? [];

  return (
    <>
      <div className="rounded-lg border border-sky-500/25 bg-sky-500/10 px-4 py-3">
        <div className="text-sm font-semibold text-ink-primary">
          {tr("API moderna de Cloudera AI/CML", "Modern Cloudera AI/CML API")}
        </div>
        <p className="mt-1 text-sm text-ink-secondary">
          {tr(
            "Dagflow usa la API moderna con Authorization: Bearer, lista proyectos visibles y luego los jobs del proyecto seleccionado.",
            "Dagflow uses the modern API with Authorization: Bearer, lists visible projects, then lists jobs from the selected project.",
          )}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <label className="label">{tr("Dominio CML / Cloudera AI", "CML / Cloudera AI domain")}</label>
          <input
            className="input-mono mt-1"
            value={(state.config.cml_host as string) ?? ""}
            onChange={(event) => clearCmlJobWith({ cml_host: event.target.value })}
            placeholder="https://ml-xxxx.cloudera.site"
          />
          <div className="helper">
            {isLegacyCml
              ? tr("Dominio del workbench, sin incluir /api/v1.", "Workbench domain, without /api/v1.")
              : tr(
                  "Pega solo el dominio base del workbench. No agregues /api/v2 ni rutas internas.",
                  "Paste only the base workbench domain. Do not add /api/v2 or internal paths.",
                )}
          </div>
        </div>
        <div>
          <label className="label flex items-center gap-2">
            <KeyRound className="h-3.5 w-3.5 text-brand-400" />
            {isLegacyCml
              ? tr("Legacy API Key desde Bóveda", "Legacy API key from Vault")
              : tr("API Key desde Bóveda", "API key from Vault")}
          </label>
          <select data-config-field="api_key_secret_id"
            className="input mt-1"
            value={(state.config.api_key_secret_id as number | null) ?? ""}
            onChange={(event) =>
              clearCmlJobWith({
                api_key_secret_id: event.target.value ? Number(event.target.value) : null,
              })
            }
          >
            <option value="">{tr("-- Selecciona un secreto --", "-- Select a secret --")}</option>
            {activeSecrets.map((secret) => (
              <option key={secret.id} value={secret.id}>
                {secret.name}
              </option>
            ))}
          </select>
          <NodeSecretCheck id={(state.config.api_key_secret_id as number | null) ?? ""} />
          {activeSecrets.length === 0 && (
            <div className="helper">
              {tr("Guarda primero la API key de Cloudera en Bóveda.", "Save the Cloudera API key in Vault first.")}
            </div>
          )}
          {activeSecrets.length > 0 && (
            <div className="helper">
              {isLegacyCml
                ? tr(
                    "Selecciona la Legacy API Key. No guardes 'Bearer' ni comillas.",
                    "Select the Legacy API Key. Do not store 'Bearer' or quotes.",
                  )
                : tr(
                    "Selecciona la API Key moderna v2. Puedes guardarla limpia o con 'Bearer'; Dagflow la normaliza y la envía como Bearer.",
                    "Select the modern v2 API key. You can store it raw or with 'Bearer'; Dagflow normalizes it and sends it as Bearer.",
                  )}
            </div>
          )}
        </div>
      </div>

      {isLegacyCml ? (
        <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-amber-100">
                {tr("Start Job API legacy", "Legacy Start Job API")}
              </div>
              <p className="mt-1 text-sm text-ink-secondary">
                {tr(
                  "En este modo Cloudera no lista jobs automáticamente. Pega la URL del job o completa owner, proyecto y job id.",
                  "In this mode Cloudera does not list jobs automatically. Paste the job URL or fill owner, project and job id.",
                )}
              </p>
            </div>
            <span className="rounded-full border border-amber-500/40 px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-amber-200">
              <T es={"legado v1"} en={"legacy v1"} />
            </span>
          </div>
          <div className="mt-4">
            <label className="label">{tr("URL del job o endpoint start", "Job URL or start endpoint")}</label>
            <input
              className="input-mono mt-1"
              value={(state.config.legacy_job_url as string) ?? ""}
              onChange={(event) => setLegacyJobUrl(event.target.value)}
              placeholder={tr("https://ml-xxxx.cloudera.site/api/v1/projects/usuario/proyecto/jobs/123/start", "https://ml-xxxx.cloudera.site/api/v1/projects/user/project/jobs/123/start")}
            />
            <div className="helper">
              {tr(
                "Si pegas la URL completa, Dagflow intenta extraer automáticamente owner, proyecto y job id.",
                "If you paste the full URL, Dagflow tries to extract owner, project and job id automatically.",
              )}
            </div>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div>
              <label className="label">{tr("Owner / usuario", "Owner / user")}</label>
              <input
                className="input mt-1"
                value={(state.config.legacy_owner as string) ?? ""}
                onChange={(event) => setCfg("legacy_owner", event.target.value)}
                placeholder="usuario"
              />
            </div>
            <div>
              <label className="label">{tr("Proyecto CML", "CML project")}</label>
              <input
                className="input mt-1"
                value={(state.config.legacy_project_name as string) ?? ""}
                onChange={(event) => setCfg("legacy_project_name", event.target.value)}
                placeholder="nombre_proyecto"
              />
            </div>
            <div>
              <label className="label">{tr("Job ID", "Job ID")}</label>
              <input
                className="input-mono mt-1"
                value={(state.config.legacy_job_id as string) ?? (state.config.job_id as string) ?? ""}
                onChange={(event) => setCfgMany({ legacy_job_id: event.target.value, job_id: event.target.value })}
                placeholder="123"
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4 rounded-lg border border-line bg-bg-hover/25 p-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="label">{tr("Proyecto CML", "CML project")}</label>
              <select
                className="input mt-1"
                value={selectedCmlProjectId}
                onChange={(event) => {
                  const selected = cmlProjectOptions.find((project) => project.id === event.target.value) ?? null;
                  selectCmlProject(selected);
                }}
                disabled={!cmlHost || !cmlApiKeySecretId || cmlProjects.isFetching}
              >
                <option value="">
                  {cmlProjects.isFetching
                    ? tr("Cargando proyectos...", "Loading projects...")
                    : tr("-- Selecciona un proyecto --", "-- Select a project --")}
                </option>
                {selectedCmlProjectId && !cmlProjectOptions.some((project) => project.id === selectedCmlProjectId) && (
                  <option value={selectedCmlProjectId}>{selectedCmlProjectName || selectedCmlProjectId}</option>
                )}
                {cmlProjectOptions.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
              {!cmlHost || !cmlApiKeySecretId ? (
                <div className="helper">
                  {tr("Ingresa dominio y API key para listar proyectos CML.", "Enter domain and API key to list CML projects.")}
                </div>
              ) : cmlProjects.error ? (
                <div className="mt-2 rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
                  {queryErrorText(cmlProjects.error, tr("No se pudieron cargar los proyectos.", "Could not load projects."))}
                </div>
              ) : cmlProjectOptions.length === 0 && !cmlProjects.isFetching ? (
                <div className="helper">
                  {tr(
                    "No se encontraron proyectos visibles para esa API key.",
                    "No visible projects were found for that API key.",
                  )}
                </div>
              ) : null}
            </div>

            <div>
              <label className="label">{tr("Job del proyecto", "Project job")}</label>
              <select
                className="input mt-1"
                value={(state.config.job_id as string) ?? ""}
                onChange={(event) => {
                  const selected = cmlJobOptions.find((job) => job.id === event.target.value) ?? null;
                  selectCmlJob(selected);
                }}
                disabled={!selectedCmlProjectId || cmlJobs.isFetching}
              >
                <option value="">
                  {cmlJobs.isFetching
                    ? tr("Cargando jobs...", "Loading jobs...")
                    : tr("-- Selecciona un job --", "-- Select a job --")}
                </option>
                {Boolean(state.config.job_id) &&
                  !cmlJobOptions.some((job) => job.id === String(state.config.job_id ?? "")) && (
                    <option value={(state.config.job_id as string) ?? ""}>
                      {(state.config.job_name as string) || (state.config.job_id as string)}
                    </option>
                  )}
                {cmlJobOptions.map((job) => (
                  <option key={job.id} value={job.id}>
                    {job.name}
                  </option>
                ))}
              </select>
              {!selectedCmlProjectId ? (
                <div className="helper">
                  {tr("Selecciona un proyecto para listar sus jobs.", "Select a project to list its jobs.")}
                </div>
              ) : cmlJobs.error ? (
                <div className="mt-2 rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
                  {queryErrorText(cmlJobs.error, tr("No se pudieron cargar los jobs del proyecto.", "Could not load project jobs."))}
                </div>
              ) : cmlJobOptions.length === 0 && !cmlJobs.isFetching ? (
                <div className="helper">
                  {tr(
                    "Este proyecto no tiene jobs visibles para esa API key.",
                    "This project has no visible jobs for that API key.",
                  )}
                </div>
              ) : null}
            </div>
          </div>

          {Boolean(state.config.job_id) && (
            <div className="rounded-md border border-line bg-bg-panel/70 px-3 py-2 text-sm text-ink-secondary">
              <div>
                {tr("Listo para ejecutar:", "Ready to run:")}{" "}
                <span className="font-medium text-ink-primary">
                  {(state.config.job_name as string) || (state.config.job_id as string)}
                </span>
              </div>
              <div className="font-mono text-xs text-ink-muted">
                <T es="Proyecto" en="Project" /> {(state.config.project_name as string) || selectedCmlProjectId || "-"} <T es={"· Identificación del trabajo"} en={"· Job identification"} />{" "}
                {(state.config.job_id as string) || "-"}
              </div>
            </div>
          )}

          {Boolean(state.config.job_id) && (
            <div className="rounded-lg border border-sky-500/25 bg-sky-500/5 p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
                    <FileCode2 className="h-4 w-4 text-sky-300" />
                    {tr("Script Python del job", "Job Python script")}
                  </div>
                  <p className="helper mt-1">
                    {tr(
                      "Carga, edita y guarda el archivo que ejecuta este job. En ejecución, Dagflow puede reemplazar parámetros del flujo como $añomes antes de lanzarlo.",
                      "Load, edit and save the file executed by this job. At runtime, Dagflow can replace workflow parameters like $yyyymm before launching it.",
                    )}
                  </p>
                </div>
                {cmlScriptLoadedPath && (
                  <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] font-semibold text-emerald-300">
                    {tr("cargado", "loaded")}
                  </span>
                )}
              </div>
              <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-[1fr_auto]">
                <input
                  className="input-mono"
                  value={cmlJobScriptPath}
                  onChange={(event) => {
                    setCfg("job_script_path", event.target.value);
                    setCmlScriptLoadedPath("");
                    setCmlScriptError(null);
                    setCmlScriptSaved(null);
                  }}
                  placeholder="src/mi_job.py"
                />
                <button
                  type="button"
                  className="btn-secondary justify-center"
                  disabled={!canLoadCmlScript || loadCmlScript.isPending}
                  onClick={() => loadCmlScript.mutate()}
                >
                  <RefreshCw className={`h-4 w-4 ${loadCmlScript.isPending ? "animate-spin" : ""}`} />
                  {loadCmlScript.isPending ? tr("Cargando", "Loading") : tr("Recargar", "Reload")}
                </button>
              </div>
              <div className="helper mt-1">
                {tr(
                  "La ruta es relativa al proyecto CML, normalmente /home/cdsw. Ejemplo: src/main.py.",
                  "Path is relative to the CML project, usually /home/cdsw. Example: src/main.py.",
                )}
              </div>
              {(cmlScriptLoadedPath || cmlScriptContent || Boolean(state.config.job_script_content)) && (
                <div className="mt-3">
                  <PythonCodeEditor
                    value={cmlScriptContent}
                    disabled={!canLoadCmlScript || loadCmlScript.isPending}
                    onChange={(value) => {
                      setCmlScriptContent(value);
                      setCmlScriptSaved(null);
                      setCfg("job_script_content", value);
                      setCfg("job_script_apply_before_run", true);
                    }}
                  />
                  <div className="mt-2">
                    <label className="flex items-start gap-2 text-sm text-ink-primary">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={state.config.job_script_apply_before_run !== false && Boolean(cmlJobScriptPath)}
                        onChange={(event) => setCfg("job_script_apply_before_run", event.target.checked)}
                      />
                      <span>
                        {tr("Actualizar este archivo antes de ejecutar el job", "Update this file before running the job")}
                        <span className="block text-xs text-ink-muted">
                          {tr(
                            "Así puedes usar parámetros del flujo dentro del script sin editarlo manualmente en Cloudera.",
                            "This lets you use workflow parameters in the script without manually editing it in Cloudera.",
                          )}
                        </span>
                      </span>
                    </label>
                    <p className="helper mt-2">
                      {tr(
                        "El botón Guardar del nodo actualiza este archivo en CML y conserva aquí la plantilla reutilizable.",
                        "The node Save button updates this file in CML and keeps the reusable template here.",
                      )}
                    </p>
                  </div>
                </div>
              )}
              {cmlScriptSaved && (
                <div className="mt-3 rounded border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
                  {cmlScriptSaved}
                </div>
              )}
              {cmlScriptError && (
                <div className="mt-3 rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
                  {cmlScriptError}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {isLegacyCml ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_180px]">
          <div className="rounded-lg border border-line bg-bg-hover/40 px-3 py-2 text-sm text-ink-secondary">
            {tr(
              "La API legacy confirma que el job fue lanzado. El seguimiento de finalización queda en Cloudera.",
              "The legacy API confirms that the job was launched. Completion tracking remains in Cloudera.",
            )}
          </div>
          <div>
            <label className="label">{tr("Timeout request API", "API request timeout")}</label>
            <input
              type="number"
              min={5}
              className="input mt-1"
              value={(state.config.request_timeout_seconds as number) ?? 60}
              onChange={(event) => setCfg("request_timeout_seconds", Number(event.target.value))}
            />
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <label className="flex items-center gap-2 text-sm text-ink-primary">
            <input
              type="checkbox"
              checked={state.config.wait_for_completion !== false}
              onChange={(event) => setCfg("wait_for_completion", event.target.checked)}
            />
            {tr("Esperar finalización", "Wait for completion")}
          </label>
          <div>
            <label className="label">{tr("Polling (segundos)", "Polling (seconds)")}</label>
            <input
              type="number"
              min={5}
              className="input mt-1"
              value={(state.config.poll_interval_seconds as number) ?? 15}
              onChange={(event) => setCfg("poll_interval_seconds", Number(event.target.value))}
            />
          </div>
          <div>
            <label className="label">{tr("Timeout request API", "API request timeout")}</label>
            <input
              type="number"
              min={5}
              className="input mt-1"
              value={(state.config.request_timeout_seconds as number) ?? 60}
              onChange={(event) => setCfg("request_timeout_seconds", Number(event.target.value))}
            />
          </div>
        </div>
      )}
    </>
  );
}
