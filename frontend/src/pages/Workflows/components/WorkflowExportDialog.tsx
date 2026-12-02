import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ChevronRight, Download, File, Folder, Loader2 } from "lucide-react";

import { Modal } from "../../../components/Modal";
import { WorkflowsApi } from "../../../lib/api";
import { friendlyErrorMessage } from "../../../lib/errors";
import { useTr } from "../../../lib/i18n";
import type { WorkflowExportExclusions, WorkflowExportFileEntry } from "../../../lib/types";
import { areAllExportEntriesExcluded, excludeAllExportEntries, isExportPathExcluded, setExportPathIncluded } from "./workflowExportSelection";
import type { ExportFolderContents } from "./workflowExportSelection";

function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface ExportEntryProps {
  workflowId: number;
  projectId: number;
  projectName: string;
  includeVersions: boolean;
  entry: WorkflowExportFileEntry;
  excluded: string[];
  ancestors?: ExportFolderContents[];
  onSelect: (path: string, included: boolean, ancestors: ExportFolderContents[]) => void;
  busy: boolean;
}

function ExportEntry(props: ExportEntryProps) {
  const { workflowId, projectId, projectName, includeVersions, entry, excluded, ancestors = [], onSelect, busy } = props;
  const tr = useTr();
  const [expanded, setExpanded] = useState(false);
  const omitted = isExportPathExcluded(entry.path, excluded);
  const isDirectory = entry.kind === "directory";
  const partial = isDirectory && !omitted && !entry.automatic && excluded.some((path) => path.startsWith(`${entry.path}/`));
  const children = useQuery({
    queryKey: ["workflow-export-files", workflowId, includeVersions, projectId, entry.path],
    queryFn: () => WorkflowsApi.exportFiles(workflowId, includeVersions, { projectId, directory: entry.path }),
    enabled: isDirectory && expanded && !entry.automatic,
    staleTime: 0,
    retry: false,
  });
  return (
    <li>
      <div className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 hover:bg-bg-hover">
        {isDirectory ? (
          <button type="button" className="shrink-0 rounded p-0.5 disabled:opacity-30"
            aria-label={tr(`Desplegar ${entry.path}`, `Expand ${entry.path}`)}
            aria-expanded={expanded} disabled={busy || entry.automatic}
            onClick={() => setExpanded((value) => !value)}>
            <ChevronRight className={`h-3.5 w-3.5 transition-transform ${expanded ? "rotate-90" : ""}`} />
          </button>
        ) : <span className="w-4 shrink-0" />}
        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" checked={!entry.automatic && !omitted && !partial}
            ref={(input) => { if (input) input.indeterminate = partial; }}
            disabled={busy || entry.automatic}
            aria-label={tr(`Incluir ${projectName}/${entry.path}`, `Include ${projectName}/${entry.path}`)}
            onChange={(event) => onSelect(entry.path, event.target.checked, ancestors)} />
          {isDirectory ? <Folder className="h-4 w-4 shrink-0 text-brand-500" /> : <File className="h-4 w-4 shrink-0 text-ink-muted" />}
          <span className={`truncate ${entry.automatic || omitted ? "text-ink-muted line-through" : "text-ink-primary"}`} title={entry.path}>
            {entry.name}
          </span>
        </label>
        {entry.automatic ? <span className="shrink-0 text-xs text-ink-muted">{tr("Excluido automáticamente", "Automatically excluded")}</span>
          : entry.bytes !== null ? <span className="shrink-0 text-xs tabular-nums text-ink-muted">{fileSize(entry.bytes)}</span> : null}
      </div>
      {isDirectory && expanded && !entry.automatic && (
        <div className="ml-5 border-l border-line pl-2">
          {children.isLoading && <p className="p-2 text-xs text-ink-muted">{tr("Cargando carpeta...", "Loading folder...")}</p>}
          {children.isError && <p role="alert" className="p-2 text-xs text-red-600">{friendlyErrorMessage(children.error, tr("No se pudo abrir la carpeta.", "Could not open folder."))}</p>}
          <ul>
            {children.data?.projects[0]?.entries.map((child) => (
              <ExportEntry key={child.path} {...props} entry={child}
                ancestors={[...ancestors, { path: entry.path, entries: children.data?.projects[0]?.entries ?? [] }]} />
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

interface WorkflowExportDialogProps {
  workflowId: number;
  workflowName: string;
  format: "json" | "zip";
  includeVersions: boolean;
  busy: boolean;
  onClose: () => void;
  onUseZip: () => void;
  onExport: (exclusions: WorkflowExportExclusions) => Promise<unknown>;
}

export function WorkflowExportDialog({
  workflowId, workflowName, format, includeVersions, busy, onClose, onUseZip, onExport,
}: WorkflowExportDialogProps) {
  const tr = useTr();
  const [exclusions, setExclusions] = useState<WorkflowExportExclusions>({});
  const [exportError, setExportError] = useState<unknown>(null);
  const isJson = format === "json";
  const files = useQuery({
    queryKey: ["workflow-export-files", workflowId, includeVersions, format],
    queryFn: () => WorkflowsApi.exportFiles(workflowId, includeVersions, { includeEntries: !isJson }),
    staleTime: 0,
    retry: false,
  });
  const projects = files.data?.projects ?? [];
  const hasLocalProjects = projects.some((project) => project.source === "local");
  const hasAzureProjects = projects.some((project) => project.source === "azure_devops");
  const requiresZip = isJson && hasLocalProjects;
  const emptyProjectIds = new Set(projects.filter((project) => !isJson && project.source === "local"
    && areAllExportEntriesExcluded(project.entries, exclusions[project.id] ?? [])).map((project) => project.id));
  const hasSelectableFiles = projects.some((project) => project.source === "local" && project.entries.some((entry) => !entry.automatic));
  const changeSelection = (update: (current: WorkflowExportExclusions) => WorkflowExportExclusions) => {
    setExportError(null);
    setExclusions(update);
  };
  return (
    <Modal open onClose={() => { if (!busy) onClose(); }} title={tr(`Exportar ${format.toUpperCase()}`, `Export ${format.toUpperCase()}`)}
      widthClassName="max-w-3xl" closeOnBackdrop={!busy} closeOnEscape={!busy}
      footer={<>
        <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>{tr("Cancelar", "Cancel")}</button>
        {requiresZip ? (
          <button type="button" className="btn-primary" disabled={busy || files.isFetching} onClick={onUseZip}>
            {tr("Continuar con ZIP", "Continue with ZIP")}
          </button>
        ) : <button type="button" className="btn-primary" disabled={busy || files.isFetching || files.isError || emptyProjectIds.size > 0}
          onClick={async () => {
            setExportError(null);
            try { await onExport(exclusions); } catch (error) { setExportError(error); }
          }}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          {busy ? tr("Exportando...", "Exporting...") : tr(`Descargar ${format.toUpperCase()}`, `Download ${format.toUpperCase()}`)}
        </button>}
      </>}>
      <p className="font-semibold text-ink-primary">{workflowName}</p>
      {requiresZip && (
        <div role="alert" className="mt-3 flex items-start gap-2 rounded-md border border-amber-400/40 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">{tr("Los proyectos locales requieren ZIP", "Local projects require ZIP")}</p>
            <p>{tr(
              "Se detectaron proyectos locales en el flujo o en su historial. Usa ZIP para compartir el flujo completo con sus archivos.",
              "Local projects were found in the workflow or its history. Use ZIP to share the complete workflow and its files.",
            )}</p>
          </div>
        </div>
      )}
      {isJson && files.isSuccess && !requiresZip && (
        <p className="mt-1 text-sm text-ink-secondary">{tr("El JSON incluye el flujo y su historial.", "The JSON includes the workflow and its history.")}</p>
      )}
      {isJson && !requiresZip && hasAzureProjects && (
        <p className="mt-2 text-sm text-ink-secondary">{tr(
          "Se incluyen los repositorios, ramas y opciones de ejecución de Azure DevOps. Cada persona puede usar su propio PAT al importar.",
          "Azure DevOps repositories, branches, and run settings are included. Each recipient can use their own PAT on import.",
        )}</p>
      )}
      {!isJson && includeVersions && (
        <p className="mt-1 text-sm text-ink-secondary">{tr("El ZIP incluirá también el historial del flujo.", "The ZIP will also include the workflow history.")}</p>
      )}
      {!isJson && hasLocalProjects && <p className="mt-1 text-sm text-ink-secondary">{tr(
        "Marca los archivos y carpetas que quieres incluir. Todos los archivos exportables están seleccionados por defecto. Los entornos virtuales y archivos protegidos quedan excluidos automáticamente.",
        "Check the files and folders to include. All exportable files are selected by default. Virtual environments and protected files are automatically excluded.",
      )}</p>}
      {hasSelectableFiles && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="mr-auto text-xs text-ink-muted">{tr("Contenido de la exportación", "Export contents")}</span>
          <button type="button" className="btn-secondary text-xs" disabled={busy || files.isFetching}
            onClick={() => changeSelection(() => ({}))}>
            {tr("Seleccionar todo", "Select all")}
          </button>
          <button type="button" className="btn-secondary text-xs" disabled={busy || files.isFetching}
            onClick={() => changeSelection(() => excludeAllExportEntries(projects))}>
            {tr("Desmarcar todo", "Clear selection")}
          </button>
        </div>
      )}
      {exportError != null && <p role="alert" className="mt-3 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/30 dark:text-red-200">
        {friendlyErrorMessage(exportError, tr("No se pudo exportar. Revisa la selección e intenta nuevamente.", "Export failed. Review the selection and try again."))}
      </p>}
      <div className="mt-4 max-h-[52vh] space-y-3 overflow-y-auto">
        {files.isLoading && <p role="status" className="p-3 text-sm text-ink-muted">{tr("Revisando proyectos vinculados...", "Checking linked projects...")}</p>}
        {files.isError && <p role="alert" className="p-3 text-sm text-red-600">{friendlyErrorMessage(files.error, tr("No se pudieron revisar los proyectos.", "Could not check linked projects."))}</p>}
        {!isJson && files.data?.projects.length === 0 && <p className="text-sm text-ink-muted">{tr("Este flujo no tiene archivos de Python Project para seleccionar.", "This workflow has no Python Project files to select.")}</p>}
        {isJson && projects.length > 0 && (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {projects.map((project) => (
              <li key={project.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 break-words font-medium text-ink-primary">{project.name}</span>
                <span className="shrink-0 text-xs text-ink-muted">{project.source === "local" ? tr("Proyecto local", "Local project") : "Azure DevOps"}</span>
              </li>
            ))}
          </ul>
        )}
        {!isJson && projects.map((project) => (
          <section key={project.id} className="rounded-lg border border-line">
            <h3 className="border-b border-line bg-bg-base px-3 py-2 text-sm font-semibold">{project.name}</h3>
            {emptyProjectIds.has(project.id) && <p role="alert" className="px-3 py-2 text-sm text-red-700 dark:text-red-300">{tr(
              `No hay contenido seleccionado de «${project.name}». Marca al menos un archivo o carpeta para incluirlo en la exportación.`,
              `No contents of “${project.name}” are selected. Check at least one file or folder to include it in the export.`,
            )}</p>}
            {project.source === "azure_devops" ? (
              <p className="px-3 py-2 text-xs text-ink-muted">{tr("Se comparte la configuración del repositorio de Azure.", "Azure repository configuration is shared.")}</p>
            ) : (
              <ul className="p-1">
                {project.entries.map((entry) => (
                  <ExportEntry key={entry.path} workflowId={workflowId} projectId={project.id} projectName={project.name}
                    includeVersions={includeVersions} entry={entry} excluded={exclusions[project.id] ?? []} busy={busy}
                    onSelect={(path, included, ancestors) => changeSelection((current) => ({
                      ...current, [project.id]: setExportPathIncluded(path, included, current[project.id] ?? [], ancestors),
                    }))} />
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </Modal>
  );
}
