import { ResourceImpactPreview } from "../../components/ResourceImpactPreview";
import { useFormDraft } from "../../hooks/useFormDraft";
import { ResourceConfigurationReview } from "../../components/ResourceConfigurationReview";
import { T, useTr } from "../../lib/i18n";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Cloud, FolderOpen } from "lucide-react";

import { ProjectsApi } from "../../lib/api";
import { inferProjectName } from "../../lib/projectIdentity";
import type { InstallRequirementsPolicy, Project, ProjectSource } from "../../lib/types";

interface FormState {
  name: string;
  description: string;
  source: ProjectSource;
  local_path: string;
  repo_url: string;
  repo_branch: string;
  azure_pat: string;
  preserve_local_source: boolean;
  entry_point: string;
  run_as_module: boolean;
  python_executable: string;
  venv_path: string;
  default_args: string;
  install_requirements: boolean;
  install_requirements_policy: InstallRequirementsPolicy;
  upgrade_requirements: boolean;
}

const EXECUTION_ENTRY_SUFFIX = ".ejecucion";
const IMPACT_FIELDS: (keyof FormState)[] = [
  "source", "local_path", "repo_url", "repo_branch", "azure_pat", "preserve_local_source", "entry_point", "run_as_module",
  "python_executable", "venv_path", "default_args", "install_requirements_policy", "upgrade_requirements",
];

function normalizeExecutionEntryPoint(value: string, runAsModule: boolean) {
  let text = value.trim();
  if (!text || !runAsModule) return text;
  while (text.endsWith(`${EXECUTION_ENTRY_SUFFIX}${EXECUTION_ENTRY_SUFFIX}`)) {
    text = text.slice(0, -EXECUTION_ENTRY_SUFFIX.length);
  }
  return text.endsWith(EXECUTION_ENTRY_SUFFIX) ? text : `${text}${EXECUTION_ENTRY_SUFFIX}`;
}

function emptyForm(): FormState {
  return {
    name: "",
    description: "",
    source: "local",
    local_path: "",
    repo_url: "",
    repo_branch: "master",
    azure_pat: "",
    preserve_local_source: false,
    entry_point: "",
    run_as_module: true,
    python_executable: "",
    venv_path: "",
    default_args: "",
    install_requirements: true,
    install_requirements_policy: "missing_only",
    upgrade_requirements: false,
  };
}

function fromProject(p: Project): FormState {
  return {
    name: p.name,
    description: p.description ?? "",
    source: p.source,
    local_path: p.local_path ?? "",
    repo_url: p.repo_url ?? "",
    repo_branch: p.repo_branch ?? "master",
    azure_pat: p.azure_pat ?? "",
    preserve_local_source: Boolean(p.preserve_local_source),
    entry_point: p.entry_point ?? "",
    run_as_module: p.run_as_module,
    python_executable: p.python_executable ?? "",
    venv_path: p.venv_path ?? "",
    default_args: p.default_args ?? "",
    install_requirements: p.install_requirements,
    install_requirements_policy: p.install_requirements_policy ?? (p.install_requirements ? "missing_only" : "first_run"),
    upgrade_requirements: p.upgrade_requirements ?? false,
  };
}

export function ProjectForm({
  initial,
  onClose,
}: {
  initial: Project | null;
  onClose: () => void;
}) {
  const tr = useTr();
  const qc = useQueryClient();
  const { values: form, setValues: setForm, accept, requestClose } = useFormDraft(
    `project:${initial?.id ?? "new"}`, () => initial ? fromProject(initial) : emptyForm(),
  );
  const savedForm = initial ? fromProject(initial) : form;
  const [error, setError] = useState<string | null>(null);
  const usesExternalVenv = form.venv_path.trim().length > 0;

  const submit = useMutation({
    mutationFn: async (payload: FormState) => {
      const payloadUsesExternalVenv = payload.venv_path.trim().length > 0;
      const inferredName = inferProjectName(payload.source, payload.local_path, payload.repo_url);
      if (!initial && !inferredName) {
        throw new Error(
          payload.source === "local"
            ? "Selecciona la carpeta del proyecto para inferir su nombre."
            : "Indica el repositorio para inferir el nombre del proyecto.",
        );
      }
      const body: any = {
        ...payload,
        name: initial ? payload.name.trim() : inferredName,
        description: initial ? payload.description.trim() || null : null,
        local_path: payload.source === "local" ? payload.local_path.trim() : null,
        repo_url: payload.source === "azure_devops" ? payload.repo_url.trim() : null,
        repo_branch: payload.repo_branch.trim() || "master",
        azure_pat: payload.azure_pat.trim() || null,
        preserve_local_source: payload.source === "azure_devops" && Boolean(payload.preserve_local_source),
        entry_point: normalizeExecutionEntryPoint(payload.entry_point, payload.run_as_module) || null,
        python_executable: payload.python_executable.trim() || null,
        venv_path: payload.venv_path.trim() || null,
        default_args: payload.default_args.trim() || null,
        install_requirements: !payloadUsesExternalVenv,
      };
      return initial
        ? await ProjectsApi.update(initial.id, body)
        : await ProjectsApi.create(body);
    },
    onSuccess: () => {
      accept();
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: ["project-source-status"] });
      qc.invalidateQueries({ queryKey: ["project-orchestrator"] });
      onClose();
    },
    onError: (err: any) => {
      setError(err?.response?.data?.detail ?? err.message ?? "Error desconocido");
    },
  });
  const pickDirectory = useMutation({
    mutationFn: () => ProjectsApi.pickDirectory(form.local_path || null),
    onSuccess: (result) => {
      if (result.path) {
        set("local_path", result.path);
        return;
      }
      if (!result.cancelled && result.error) {
        setError(result.error);
      }
    },
    onError: (err: any) => {
      setError(err?.response?.data?.detail ?? err.message ?? "No se pudo abrir el explorador.");
    },
  });
  const pickPythonExecutable = useMutation({
    mutationFn: () => ProjectsApi.pickFile(form.python_executable || form.local_path || null),
    onSuccess: (result) => {
      if (result.path) {
        set("python_executable", result.path);
        return;
      }
      if (!result.cancelled && result.error) {
        setError(result.error);
      }
    },
    onError: (err: any) => {
      setError(err?.response?.data?.detail ?? err.message ?? "No se pudo abrir el selector de Python.");
    },
  });
  const pickVenvDirectory = useMutation({
    mutationFn: () => ProjectsApi.pickDirectory(form.venv_path || form.local_path || null),
    onSuccess: (result) => {
      if (result.path) {
        set("venv_path", result.path);
        return;
      }
      if (!result.cancelled && result.error) {
        setError(result.error);
      }
    },
    onError: (err: any) => {
      setError(err?.response?.data?.detail ?? err.message ?? "No se pudo abrir el explorador.");
    },
  });

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  const selectSource = (nextSource: ProjectSource) => {
    setForm((current) => ({
      ...current,
      source: nextSource,
      repo_branch:
        nextSource === "azure_devops" && (!current.repo_branch || current.repo_branch === "main")
          ? "master"
          : current.repo_branch,
    }));
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        submit.mutate(form);
      }}
      className="space-y-4"
    >
      {initial && <ResourceConfigurationReview kind="project" id={initial.id} />}
      <div className="space-y-3">
        {initial ? (
          <div>
            <label className="label"><T es={"Nombre"} en={"Name"} /></label>
            <input
              className="input mt-1"
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
              required
            />
          </div>
        ) : null}
        <div>
          <div className="label"><T es={"Origen"} en={"Source"} /></div>
          <div className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-2">
            <button
              type="button"
              onClick={() => selectSource("local")}
              data-config-field={form.source === "local" ? "source" : undefined}
              className={[
                "group relative overflow-hidden rounded-xl border p-4 text-left transition-all duration-200",
                "hover:-translate-y-0.5 hover:shadow-card focus:outline-none focus:ring-2 focus:ring-teal-400/35",
                form.source === "local"
                  ? "border-teal-400/55 bg-teal-500/12 shadow-[0_0_0_1px_rgba(45,212,191,0.16),0_18px_42px_rgba(20,184,166,0.12)]"
                  : "border-line bg-bg-base/70 hover:border-teal-400/35 hover:bg-teal-500/8",
              ].join(" ")}
              aria-pressed={form.source === "local"}
            >
              <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-teal-300/70 to-transparent opacity-0 transition-opacity group-hover:opacity-100" />
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div
                    className={[
                      "flex h-10 w-10 items-center justify-center rounded-lg border transition-colors",
                      form.source === "local"
                        ? "border-teal-300/45 bg-teal-400/16 text-teal-700 dark:text-teal-200"
                        : "border-teal-400/20 bg-teal-500/10 text-teal-700 dark:text-teal-300",
                    ].join(" ")}
                  >
                    <FolderOpen className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-ink-primary"><T es={"Carpeta local"} en={"local folder"} /></div>
                    <p className="mt-1 text-xs leading-5 text-ink-secondary">
                      <T es={"Usa un proyecto disponible en este equipo."} en={"Use a project available on this computer."} />
                    </p>
                  </div>
                </div>
                {form.source === "local" && <CheckCircle2 className="h-5 w-5 text-teal-700 dark:text-teal-300" />}
              </div>
            </button>

            <button
              type="button"
              onClick={() => selectSource("azure_devops")}
              data-config-field={form.source === "azure_devops" ? "source" : undefined}
              className={[
                "group relative overflow-hidden rounded-xl border p-4 text-left transition-all duration-200",
                "hover:-translate-y-0.5 hover:shadow-card focus:outline-none focus:ring-2 focus:ring-sky-400/35",
                form.source === "azure_devops"
                  ? "border-sky-400/55 bg-sky-500/12 shadow-[0_0_0_1px_rgba(56,189,248,0.16),0_18px_42px_rgba(14,165,233,0.12)]"
                  : "border-line bg-bg-base/70 hover:border-sky-400/35 hover:bg-sky-500/8",
              ].join(" ")}
              aria-pressed={form.source === "azure_devops"}
            >
              <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-sky-300/70 to-transparent opacity-0 transition-opacity group-hover:opacity-100" />
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div
                    className={[
                      "flex h-10 w-10 items-center justify-center rounded-lg border transition-colors",
                      form.source === "azure_devops"
                        ? "border-sky-300/45 bg-sky-400/16 text-sky-700 dark:text-sky-200"
                        : "border-sky-400/20 bg-sky-500/10 text-sky-700 dark:text-sky-300",
                    ].join(" ")}
                  >
                    <Cloud className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-ink-primary"><T es={"Repositorios de Azure DevOps"} en={"Azure DevOps repositories"} /></div>
                    <p className="mt-1 text-xs leading-5 text-ink-secondary">
                      <T es={"Clona y administra un repositorio corporativo."} en={"Clone and manage a corporate repository."} />
                    </p>
                  </div>
                </div>
                {form.source === "azure_devops" && <CheckCircle2 className="h-5 w-5 text-sky-700 dark:text-sky-300" />}
              </div>
            </button>
          </div>
        </div>
      </div>

      {initial ? (
        <div>
          <label className="label"><T es={"Descripción"} en={"Description"} /></label>
          <input
            className="input mt-1"
            value={form.description}
            onChange={(e) => set("description", e.target.value)}
            placeholder={tr("Opcional", "Optional")}
          />
        </div>
      ) : (
        <div className="rounded-xl border border-line bg-bg-base/70 px-3 py-2 text-xs text-ink-secondary">
          {inferProjectName(form.source, form.local_path, form.repo_url) ? (
            <>
              <T es={"Se creará como"} en={"It will be created as"} /> <strong className="text-ink-primary">{inferProjectName(form.source, form.local_path, form.repo_url)}</strong><T es={", usando el nombre de"} en={", using the name of"} /> {form.source === "local" ? tr("la carpeta seleccionada", "the selected folder") : tr("el repositorio", "the repository")}.
            </>
          ) : (
            <>
              {form.source === "local"
                ? tr("El nombre se tomará automáticamente de la carpeta seleccionada.", "The name will be automatically taken from the selected folder.")
                : tr("El nombre se tomará automáticamente del repositorio.", "The name will be automatically taken from the repository.")}
            </>
          )}
        </div>
      )}

      {form.source === "local" ? (
        <div>
          <label className="label"><T es={"Ruta local del proyecto"} en={"Project local path"} /></label>
          <div className="mt-1 grid grid-cols-[1fr_auto] gap-2">
            <input
              className="input-mono"
              data-config-field="local_path"
              value={form.local_path}
              onChange={(e) => set("local_path", e.target.value)}
              placeholder="C:\\Users\\usuario\\Repos\\ventas_diario"
              required
            />
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setError(null);
                pickDirectory.mutate();
              }}
              disabled={pickDirectory.isPending}
            >
              <FolderOpen className="h-4 w-4" />
              {pickDirectory.isPending ? "Abriendo..." : "Explorar"}
            </button>
          </div>
          <div className="helper">
            <T es={"Abre el selector de carpetas del sistema para elegir una ruta local real."} en={"Open the system folder selector to choose a real local path."} />
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="md:col-span-2">
            <label className="label"><T es={"URL del repositorio"} en={"Repository URL"} /></label>
            <input
              className="input-mono mt-1"
              data-config-field="repo_url"
              value={form.repo_url}
              onChange={(e) => set("repo_url", e.target.value)}
              placeholder={tr("https://dev.azure.com/<org>/<proyecto>/_git/<repo>", "https://dev.azure.com/<org>/<project>/_git/<repo>")}
              required
            />
            <div className="helper">
              <T es={"Usa la URL de clonación HTTPS de Azure DevOps. Debe contener"} en={"Use the Azure DevOps HTTPS clone URL. It must contain"} /> <code>/_git/</code><T es={"; no pegues solo la URL del navegador."} en={"; don't just paste the browser URL."} />
            </div>
          </div>
          <div>
            <label className="label"><T es={"Rama"} en={"Branch"} /></label>
            <input
              className="input mt-1"
              data-config-field="repo_branch"
              value={form.repo_branch}
              onChange={(e) => set("repo_branch", e.target.value)}
            />
          </div>
          <div>
            <label className="label"><T es={"Token de acceso personal"} en={"Personal access token"} /></label>
            <input
              className="input-mono mt-1"
              type="password"
              data-config-field="azure_pat"
              value={form.azure_pat}
              onChange={(e) => set("azure_pat", e.target.value)}
              placeholder={tr("(deja vacío para usar AZURE_DEVOPS_PAT del .env)", "(leave empty to use AZURE_DEVOPS_PAT from .env)")}
            />
          </div>
          <div className="md:col-span-2">
            <label className="label" htmlFor="project-source-protection">
              <T es="Actualizaciones del repositorio" en="Repository updates" />
            </label>
            <select
              id="project-source-protection"
              className="input mt-1"
              value={form.preserve_local_source ? "protected" : "azure"}
              onChange={(event) => set("preserve_local_source", event.target.value === "protected")}
            >
              <option value="azure">{tr("Actualizar desde Azure", "Update from Azure")}</option>
              <option value="protected">{tr("Proteger copia local", "Protect local copy")}</option>
            </select>
            <p className="helper">
              {form.preserve_local_source
                ? tr("Las ejecuciones usan los archivos de la copia local, incluidos los reemplazos.", "Runs use the local files, including replacements.")
                : tr("Dagflow puede restaurar los archivos versionados desde Azure al preparar una ejecución o actualizar desde Proyectos.", "Dagflow can restore tracked files from Azure when preparing a run or updating from Projects.")}
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <label className="label" htmlFor="project-entry-point"><T es={"Punto de entrada"} en={"Entry point"} /></label>
          <input
            id="project-entry-point"
            aria-describedby="project-entry-point-help"
            className="input-mono mt-1"
            data-config-field="entry_point"
            value={form.entry_point}
            onChange={(e) => set("entry_point", e.target.value)}
            onBlur={() => set("entry_point", normalizeExecutionEntryPoint(form.entry_point, form.run_as_module))}
            placeholder={form.run_as_module ? "ventas_diario.ejecucion" : "scripts/ventas_diario.py o ventas_diario"}
          />
          <p id="project-entry-point-help" className="mt-1 text-xs text-ink-muted">
            {tr("Obligatorio para la ejecución orquestada del proyecto. Solo puedes dejarlo vacío si eliges un archivo principal .py en el nodo.", "Required for orchestrated project execution. Leave it blank only when choosing a main .py file in the node.")}
          </p>
          <label className="mt-2 flex items-center gap-2 text-xs text-ink-secondary">
            <input
              type="checkbox"
              checked={form.run_as_module}
              onChange={(e) => {
                const checked = e.target.checked;
                setForm((current) => ({
                  ...current,
                  run_as_module: checked,
                  entry_point: normalizeExecutionEntryPoint(current.entry_point, checked),
                }));
              }}
            />
            <T es={"Correr como módulo ("} en={"Run as module ("} /><code>python -m</code>)
          </label>
          {form.run_as_module ? (
            <p className="mt-1 text-xs text-ink-muted">
              <T es={"Dagflow agrega"} en={"Dagflow adds"} /> <code><T es={".ejecucion"} en={".execution"} /></code> <T es={"una sola vez al guardar, aunque lo escribas manualmente."} en={"only once when saving, even if you write it manually."} />
            </p>
          ) : (
            <p className="mt-1 text-xs text-ink-muted">
              <T
                es="Usa un script o comando directo, o sólo el paquete. Si coincide con el proyecto, Dagflow resolverá automáticamente"
                en="Use a direct script or command, or only the package. If it matches the project, Dagflow will automatically resolve"
              />{" "}<code><T es={"paquete.ejecucion"} en={"package.execution"} /></code>.
            </p>
          )}
        </div>
        <div>
          <label className="label"><T es="Argumentos predeterminados" en="Default arguments" /></label>
          <input
            className="input-mono mt-1"
            value={form.default_args}
            onChange={(e) => set("default_args", e.target.value)}
            placeholder="-y 2026 -m 5 -d 4"
          />
        </div>
      </div>

      <div className="rounded-lg border border-line bg-bg-hover/25 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-ink-primary"><T es={"Dependencias Python"} en={"Python Dependencies"} /></div>
            <p className="mt-1 text-xs text-ink-muted">
              {usesExternalVenv
                ? tr("Este proyecto usará la venv seleccionada tal como está; Dagflow no instalará ni actualizará dependencias.", "This project will use the selected venv as is; Dagflow will not install or update dependencies.")
                : tr("Si no defines una venv externa, Dagflow prepara el ambiente del proyecto y puede instalar requirements.txt.", "If you do not define an external venv, Dagflow prepares the project environment and can install requirements.txt.")}
            </p>
          </div>
          {usesExternalVenv && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300/60 bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <T es={"Venv externa"} en={"external venv"} />
            </span>
          )}
        </div>
        <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label className="label"><T es={"Estrategia de instalación"} en={"Installation strategy"} /></label>
            <select
              className="input mt-1"
              data-config-field="install_requirements_policy"
              value={form.install_requirements_policy}
              onChange={(e) => set("install_requirements_policy", e.target.value as InstallRequirementsPolicy)}
              disabled={usesExternalVenv}
            >
              <option value="always"><T es={"Instalar siempre antes del run"} en={"Always install before run"} /></option>
              <option value="first_run"><T es={"Instalar solo si es la primera vez"} en={"Install only if it is the first time"} /></option>
              <option value="missing_only"><T es={"Instalar únicamente dependencias faltantes"} en={"Install only missing dependencies"} /></option>
            </select>
            <p className="mt-1 text-xs text-ink-muted">
              {usesExternalVenv
                ? tr("La venv externa es responsabilidad del usuario o del equipo; Dagflow solo la activa para ejecutar.", "The external venv is the responsibility of the user or the team; Dagflow only triggers it to run.")
                : tr("Dagflow guarda estado por proyecto y evita trabajo repetido cuando el ambiente ya cumple el requirements.txt.", "Dagflow saves state per project and avoids repeated work when the environment already meets the requirements.txt.")}
            </p>
          </div>
          <label className="mt-6 flex items-center gap-2 text-sm text-ink-primary">
            <input
              type="checkbox"
              checked={form.upgrade_requirements}
              onChange={(e) => set("upgrade_requirements", e.target.checked)}
              disabled={usesExternalVenv}
            />
            <T es={"Permitir upgrades cuando la versión instalada no sea la más reciente permitida"} en={"Allow upgrades when the installed version is not the most recent allowed"} />
          </label>
        </div>
      </div>

      <div>
        <label className="label"><T es={"Ejecutable Python (opcional)"} en={"Python executable (optional)"} /></label>
        <div className="mt-1 grid grid-cols-[1fr_auto] gap-2">
          <input
            className="input-mono"
            data-config-field="python_executable"
            value={form.python_executable}
            onChange={(e) => set("python_executable", e.target.value)}
            placeholder="C:\\Users\\usuario\\AppData\\Local\\Programs\\Python\\Python311\\python.exe"
          />
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setError(null);
              pickPythonExecutable.mutate();
            }}
            disabled={pickPythonExecutable.isPending}
          >
            <FolderOpen className="h-4 w-4" />
            {pickPythonExecutable.isPending ? "Abriendo..." : "Examinar"}
          </button>
        </div>
      </div>

      <div>
        <label className="label"><T es={"Carpeta de ambiente virtual (opcional)"} en={"Virtual environment folder (optional)"} /></label>
        <div className="mt-1 grid grid-cols-[1fr_auto] gap-2">
          <input
            className="input-mono"
            data-config-field="venv_path"
            value={form.venv_path}
            onChange={(e) => set("venv_path", e.target.value)}
            placeholder="venv, .venv o C:\\Users\\usuario\\ambientes\\mi-proyecto"
          />
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setError(null);
              pickVenvDirectory.mutate();
            }}
            disabled={pickVenvDirectory.isPending}
          >
            <FolderOpen className="h-4 w-4" />
            {pickVenvDirectory.isPending ? "Abriendo..." : "Examinar"}
          </button>
        </div>
        <p className="mt-1 text-xs text-ink-muted">
          <T es={"Si está vacío, Dagflow usa la carpeta venv dentro del proyecto. Puedes indicar una ruta relativa al proyecto o una ruta absoluta."} en={"If empty, Dagflow uses the venv folder inside the project. You can indicate a path relative to the project or an absolute path."} />
        </p>
      </div>

      {error && (
        <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {initial && IMPACT_FIELDS.some((key) => form[key] !== savedForm[key]) && (
        <ResourceImpactPreview kind="project" id={initial.id} />
      )}

      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={requestClose ?? onClose}>
          <T es={"Cancelar"} en={"Cancel"} />
        </button>
        <button type="submit" className="btn-primary" disabled={submit.isPending}>
          {submit.isPending
            ? "Guardando..."
            : form.source === "azure_devops"
              ? initial
                ? tr("Guardar cambios", "Save changes")
                : tr("Crear proyecto", "Create project")
              : initial
                ? tr("Guardar cambios", "Save changes")
                : tr("Crear proyecto", "Create project")}
        </button>
      </div>
    </form>
  );
}
