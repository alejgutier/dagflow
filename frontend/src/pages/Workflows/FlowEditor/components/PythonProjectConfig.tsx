import { Link } from "react-router-dom";
import { NodeSecretCheck, NodeVariableCheck } from "./NodeDependencyCheck";
import { T } from "../../../../lib/i18n";
import { type Dispatch, type SetStateAction } from "react";
import { useQuery } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";

import { ProjectsApi } from "../../../../lib/api";
import { ProjectOrchestratorPanel } from "../../../Projects/ProjectOrchestratorPanel";
import { inferProjectName } from "../../../../lib/projectIdentity";
import type { Project, ProjectOrchestratorTreeEntry, ProjectSource } from "../../../../lib/types";

import type { NodeFormState } from "../NodeConfigModal";
import type { InlineProjectForm } from "../nodeConfig/types";

type Translate = (es: string, en: string) => string;

interface SecretOption {
  id: number;
  name: string;
}

interface PythonProjectConfigProps {
  state: NodeFormState;
  projects: Project[];
  activeSecrets: SecretOption[];
  showCreateProject: boolean;
  createProjectError: string | null;
  newProject: InlineProjectForm;
  setCfg: (key: string, value: unknown) => void;
  setCfgMany: (patch: Record<string, unknown>) => void;
  setShowCreateProject: Dispatch<SetStateAction<boolean>>;
  setCreateProjectError: Dispatch<SetStateAction<string | null>>;
  setProjectField: <K extends keyof InlineProjectForm>(key: K, value: InlineProjectForm[K]) => void;
  setNewProject: Dispatch<SetStateAction<InlineProjectForm>>;
  normalizeExecutionEntryPoint: (value: string, runAsModule: boolean) => string;
  tr: Translate;
}

const CREATE_PROJECT_VALUE = "__create_project__";

function pythonFiles(entries: ProjectOrchestratorTreeEntry[]): string[] {
  return entries.flatMap((entry) =>
    entry.kind === "directory"
      ? pythonFiles(entry.children)
      : entry.path.toLowerCase().endsWith(".py") ? [entry.path] : [],
  ).sort((left, right) => left.localeCompare(right));
}

function textInputValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

export function PythonProjectConfig({
  state,
  projects,
  activeSecrets,
  showCreateProject,
  createProjectError,
  newProject,
  setCfg,
  setCfgMany,
  setShowCreateProject,
  setCreateProjectError,
  setProjectField,
  setNewProject,
  normalizeExecutionEntryPoint,
  tr,
}: PythonProjectConfigProps) {
  const selectedProjectId = Number(state.config.project_id) || 0;
  const executionMode = state.config.execution_mode === "file" ? "file" : "project";
  const mainFile = textInputValue(state.config.main_file).trim();
  const selectedProject = projects.find((project) => project.id === selectedProjectId);
  const tree = useQuery({
    queryKey: ["project-main-files", selectedProjectId],
    queryFn: () => ProjectsApi.orchestratorTree(selectedProjectId),
    enabled: !showCreateProject && selectedProjectId > 0 && executionMode === "file",
    retry: false,
  });
  const source = useQuery({
    queryKey: ["project-source-status", selectedProjectId],
    queryFn: () => ProjectsApi.sourceStatus(selectedProjectId),
    enabled: !showCreateProject && Boolean(selectedProject),
    staleTime: 30_000,
    retry: false,
  });
  const availableFiles = pythonFiles(tree.data?.entries ?? []);
  const inferredProjectName = inferProjectName(
    newProject.source,
    newProject.local_path,
    newProject.repo_url,
  );

  return (
    <>
      <div>
        <label className="label">{tr("Proyecto", "Project")}</label>
        <select
          className="input mt-1"
          data-config-field="project_id"
          value={showCreateProject ? CREATE_PROJECT_VALUE : ((state.config.project_id as number | null) ?? "")}
          onChange={(event) => {
            if (event.target.value === CREATE_PROJECT_VALUE) {
              setShowCreateProject(true);
              setCreateProjectError(null);
              setCfgMany({ project_id: null, orchestrator_steps: null, main_file: "" });
              return;
            }
            setShowCreateProject(false);
            setCreateProjectError(null);
            const project = projects.find((item) => item.id === Number(event.target.value));
            setCfgMany({
              project_id: project?.id ?? null,
              orchestrator_steps: null,
              main_file: "",
              execution_mode: project && !project.entry_point?.trim() ? "file" : executionMode,
            });
          }}
        >
          <option value={CREATE_PROJECT_VALUE}>{tr("+ Crear nuevo proyecto", "+ Create new project")}</option>
          <option value="">{tr("-- Selecciona un proyecto --", "-- Select a project --")}</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
        {selectedProjectId > 0 && !selectedProject && !showCreateProject && (
          <p className="mt-1 text-xs text-ink-secondary">{tr("Si el proyecto ya no aparece en la lista, selecciónalo de nuevo.", "If the project is missing from the list, select it again.")}</p>
        )}
        {selectedProject && !showCreateProject && (
          <p className="mt-1 text-xs text-ink-secondary">
            {source.data?.prepared ? tr("Código disponible", "Source available")
              : source.data ? tr("Código pendiente de preparar", "Source needs preparation")
              : source.isError ? tr("No se pudo comprobar el código", "Source check unavailable")
              : tr("Comprobando código…", "Checking source…")}
            {" · "}
            <Link target="_blank" rel="noreferrer" to={`/projects?project=${selectedProjectId}`}
              className="text-brand-600 underline dark:text-brand-300">{tr("Revisar código y Python", "Review source and Python")}</Link>
          </p>
        )}
      </div>

      <div className="space-y-2">
        <label className="label">{tr("Cómo ejecutar este proyecto", "How to run this project")}</label>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {([
            ["project", tr("Punto de entrada del proyecto", "Project entry point")],
            ["file", tr("Elegir archivo principal .py", "Choose a main .py file")],
          ] as const).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              aria-pressed={executionMode === mode}
              onClick={() => setCfgMany({ execution_mode: mode, orchestrator_steps: null })}
              className={`rounded-md border px-3 py-2 text-left text-sm ${executionMode === mode ? "border-brand-400 bg-brand-500/10 text-ink-primary" : "border-line text-ink-secondary"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {executionMode === "project" && selectedProject && !selectedProject.entry_point?.trim() && (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            {tr("El punto de entrada es obligatorio para la ejecución orquestada. Configúralo en Proyectos o cambia a Elegir archivo principal .py.", "An entry point is required for orchestrated execution. Configure it in Projects or switch to Choose a main .py file.")}
          </p>
        )}
      </div>

      {executionMode === "file" && (
        <div>
          <label className="label">{tr("Archivo principal", "Main file")}</label>
          {availableFiles.length > 0 && (
            <select
              className="input mt-1"
              value={availableFiles.includes(mainFile) ? mainFile : ""}
              onChange={(event) => setCfg("main_file", event.target.value)}
            >
              <option value="">{tr("Selecciona un archivo .py", "Select a .py file")}</option>
              {availableFiles.map((path) => <option key={path} value={path}>{path}</option>)}
            </select>
          )}
          <input
            className="input-mono mt-2"
            data-config-field="main_file"
            value={textInputValue(state.config.main_file)}
            onChange={(event) => setCfg("main_file", event.target.value)}
            placeholder="scripts/main.py"
          />
          <NodeVariableCheck value={mainFile} />
          {mainFile && !mainFile.includes("***") && !mainFile.includes("{{") && !mainFile.includes("$") && tree.isSuccess &&
            !availableFiles.includes(mainFile.replaceAll("\\", "/").replace(/^\.\//, "")) && (
              <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                {tr("El archivo no aparece en la carpeta inspeccionada. Comprueba la ruta relativa.", "The file is missing from the inspected folder. Check the relative path.")}
              </p>
            )}
          <p className="mt-1 text-xs text-ink-muted">
            {tr("Ruta relativa a la carpeta del proyecto. Dagflow ejecuta ese archivo desde la raíz del proyecto.", "Path relative to the project folder. Dagflow runs that file from the project root.")}
            {tree.isError ? ` ${tr("Si no aparece la lista, escribe la ruta manualmente.", "If the list is unavailable, type the path manually.")}` : ""}
          </p>
          <label className="mt-3 flex items-center gap-2 text-xs text-ink-secondary">
            <input
              type="checkbox"
              checked={Boolean(state.config.install_project_package)}
              onChange={(event) => setCfg("install_project_package", event.target.checked)}
            />
            {tr("Instalar también el proyecto como paquete (pip install -e .), si lo necesita", "Also install the project as a package (pip install -e .), if needed")}
          </label>
        </div>
      )}

      {executionMode === "project" && !showCreateProject && state.config.project_id ? (
        <div className="min-w-0">
          <ProjectOrchestratorPanel
            projectId={Number(state.config.project_id)}
            compact
            argsOverride={textInputValue(state.config.args)}
            workbenchOnly
            nodeStepSnapshots={state.config.orchestrator_steps}
            onNodeStepSnapshotsChange={(steps) => setCfg("orchestrator_steps", steps)}
          />
        </div>
      ) : null}

      {showCreateProject && (
        <div className="space-y-4 rounded-md border border-line bg-bg-hover/40 p-4">
          <div>
            <label className="label">{tr("Fuente", "Source")}</label>
            <select
              className="input mt-1"
              value={newProject.source}
              onChange={(event) => setProjectField("source", event.target.value as ProjectSource)}
            >
              <option value="local">Local</option>
              <option value="azure_devops">Azure</option>
            </select>
          </div>

          {newProject.source === "local" ? (
            <div>
              <label className="label">{tr("Path local", "Local path")}</label>
              <input
                className="input-mono mt-1"
                value={newProject.local_path}
                onChange={(event) => setProjectField("local_path", event.target.value)}
                placeholder="C:\\Users\\usuario\\Repos\\ventas_diario"
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1.5fr)_minmax(160px,0.7fr)_minmax(0,1fr)]">
              <div>
                <label className="label">URL</label>
                <input
                  className="input-mono mt-1"
                  value={newProject.repo_url}
                  onChange={(event) => setProjectField("repo_url", event.target.value)}
                  placeholder={tr("https://dev.azure.com/org/proyecto/_git/repo", "https://dev.azure.com/org/proyecto/_git/repo")}
                />
              </div>
              <div>
                <label className="label">{tr("Rama", "Branch")}</label>
                <input
                  className="input-mono mt-1"
                  value={newProject.repo_branch}
                  onChange={(event) => setProjectField("repo_branch", event.target.value)}
                  placeholder="feature/mi-rama"
                />
              </div>
              <div>
                <label className="label">PAT</label>
                <input
                  type="password"
                  className="input-mono mt-1"
                  value={newProject.azure_pat}
                  onChange={(event) => setProjectField("azure_pat", event.target.value)}
                  autoComplete="new-password"
                />
              </div>
            </div>
          )}

          <div className="rounded-md border border-line bg-bg-base/65 px-3 py-2 text-xs text-ink-secondary">
            {inferredProjectName ? (
              <>
                {tr("Se creará como", "It will be created as")} {" "}
                <strong className="font-semibold text-ink-primary">{inferredProjectName}</strong>. {" "}
                {tr(
                  newProject.source === "local"
                    ? "Dagflow usa automáticamente el nombre de la carpeta seleccionada."
                    : "Dagflow usa automáticamente el nombre del repositorio indicado.",
                  newProject.source === "local"
                    ? "Dagflow automatically uses the selected folder's name."
                    : "Dagflow automatically uses the repository name.",
                )}
              </>
            ) : (
              tr(
                newProject.source === "local"
                  ? "El nombre se inferirá al seleccionar la carpeta del proyecto."
                  : "El nombre se inferirá al indicar el repositorio que se clonará.",
                newProject.source === "local"
                  ? "The name will be inferred when the project folder is selected."
                  : "The name will be inferred from the repository to clone.",
              )
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {executionMode === "project" && <div>
              <label className="label" htmlFor="inline-project-entry-point"><T es={"Punto de entrada (obligatorio)"} en={"Entry point (required)"} /></label>
              <input
                id="inline-project-entry-point"
                aria-required="true"
                className="input-mono mt-1"
                value={newProject.entry_point}
                onChange={(event) => setProjectField("entry_point", event.target.value)}
                onBlur={() =>
                  setProjectField(
                    "entry_point",
                    normalizeExecutionEntryPoint(newProject.entry_point, newProject.run_as_module),
                  )
                }
                placeholder={newProject.run_as_module ? "ventas_diario.ejecucion" : "scripts/ventas_diario.py o ventas_diario"}
              />
              <label className="mt-2 flex items-center gap-2 text-xs text-ink-secondary">
                <input
                  type="checkbox"
                  checked={newProject.run_as_module}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setNewProject((current) => ({
                      ...current,
                      run_as_module: checked,
                      entry_point: normalizeExecutionEntryPoint(current.entry_point, checked),
                    }));
                  }}
                />
                {tr("Correr como módulo", "Run as module")} (<code>python -m</code>)
              </label>
              {newProject.run_as_module ? (
                <p className="mt-1 text-xs text-ink-muted">
                  {tr("Dagflow agrega .ejecucion una sola vez al guardar.", "Dagflow adds .ejecucion exactly once on save.")}
                </p>
              ) : (
                <p className="mt-1 text-xs text-ink-muted">
                  {tr(
                    "Usa un script/comando directo o solo el paquete; si coincide, Dagflow resolverá paquete.ejecucion.",
                    "Use a direct script/command or just the package; when it matches, Dagflow resolves package.ejecucion.",
                  )}
                </p>
              )}
            </div>}
            <div>
              <label className="label"><T es={"Argumentos predeterminados"} en={"Default arguments"} /></label>
              <input
                className="input-mono mt-1"
                value={newProject.default_args}
                onChange={(event) => setProjectField("default_args", event.target.value)}
                placeholder="-y 2026 -m 5 -d 4"
              />
            </div>
          </div>

          {createProjectError && (
            <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
              {createProjectError}
            </div>
          )}
        </div>
      )}

      <div>
        <label className="label">{tr("Argumentos para este nodo (opcional)", "Arguments for this node (optional)")}</label>
        <input
          className="input-mono mt-1"
          data-config-field="args" value={textInputValue(state.config.args)}
          onChange={(event) => setCfg("args", event.target.value)}
          placeholder={tr(
            "-y 2026 -m 5 -d 4 (vacío = usa default_args del proyecto)",
            "-y 2026 -m 5 -d 4 (empty = use project default_args)",
          )}
        />
        <NodeVariableCheck value={state.config.args} />
      </div>

      <div className="rounded-md border border-line bg-bg-hover/30 p-3">
        <label className="label flex items-center gap-2">
          <KeyRound className="h-3.5 w-3.5 text-brand-400" />
          {tr("Password desde Bóveda", "Password from Vault")}
        </label>
        <select
          className="input mt-2"
          data-config-field="password_secret_id" value={(state.config.password_secret_id as number | null) ?? ""}
          onChange={(event) => setCfg("password_secret_id", event.target.value ? Number(event.target.value) : null)}
        >
          <option value="">{tr("No enviar password por stdin", "Do not send password through stdin")}</option>
          {activeSecrets.map((secret) => (
            <option key={secret.id} value={secret.id}>
              {secret.name}
            </option>
          ))}
        </select>
        <NodeSecretCheck id={state.config.password_secret_id} />
        <div className="helper">
          {tr(
            "Si el proyecto solicita una contraseña con input() o stdin, Dagflow enviará este secreto como una línea de entrada durante la ejecución.",
            "If the project asks for a password with input() or stdin, Dagflow will send this secret as one input line during execution.",
          )}
        </div>
        {activeSecrets.length === 0 && (
          <div className="helper">
            {tr(
              "Crea primero un secreto activo en Bóveda para poder seleccionarlo.",
              "Create an active secret in Vault first so you can select it.",
            )}
          </div>
        )}
      </div>

      <label className="flex items-center gap-2 text-sm text-ink-primary">
        <input
          type="checkbox"
          checked={Boolean(state.config.force_refresh)}
          disabled={Boolean(selectedProject?.preserve_local_source)}
          onChange={(event) => setCfg("force_refresh", event.target.checked)}
        />
        {selectedProject?.preserve_local_source
          ? tr("Copia local protegida en Proyectos", "Local copy protected in Projects")
          : tr("Forzar re-clone del repo en este run", "Force repo re-clone in this run")}
      </label>
    </>
  );
}
