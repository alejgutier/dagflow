import { T, useTr } from "../../lib/i18n";
import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  CheckCircle2,
  Cloud,
  Download,
  FileJson,
  GitBranch,
  KeyRound,
  ShieldCheck,
  Upload,
} from "lucide-react";

import { Modal } from "../../components/Modal";
import { useToast } from "../../components/Toast";
import { apiErrorMessage, SystemApi } from "../../lib/api";
import { formatDate } from "../../lib/format";
import type {
  BackupAzurePayload,
  BackupImportResult,
  BackupInspection,
} from "../../lib/types";

type Direction = "export" | "restore";
type Channel = "file" | "azure";

const INITIAL_AZURE: BackupAzurePayload = {
  repo_url: "",
  branch: "master",
  azure_pat: "",
  commit_message: "Update Dagflow operational handoff",
};

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function sourceLabel(preview: BackupInspection) {
  return preview.created_by.username || preview.created_by.email || "Usuario anterior";
}

function Preview({ preview }: { preview: BackupInspection }) {
  const tr = useTr();
  const counts = preview.counts;
  const visibleActions = preview.actions.filter((action) => action.count > 0);
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-300" />
          <div>
            <div className="text-sm font-semibold text-ink-primary"><T es={"Transferencia válida"} en={"Valid transfer"} /></div>
            <div className="mt-1 text-xs leading-5 text-ink-secondary">
              <T es={"Preparada por"} en={"Prepared by"} /> <strong>{sourceLabel(preview)}</strong>
              {preview.created_at ? ` · ${formatDate(preview.created_at)}` : ""}<T es={". Las calendarizaciones se recibirán pausadas."} en={". Schedules will be received slowly."} />
            </div>
          </div>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        {[
          ["Flujos", counts.workflows ?? 0],
          [tr("Nodos", "Nodes"), counts.nodes ?? 0],
          ["Mallas", counts.schedules ?? 0],
          ["Proyectos", counts.projects ?? 0],
          ["Conexiones", counts.connections ?? 0],
          ["Variables", counts.variables ?? 0],
        ].map(([label, count]) => (
          <div key={String(label)} className="rounded-lg border border-line bg-bg-input/55 px-3 py-2.5">
            <div className="text-[11px] font-semibold uppercase text-ink-muted">{label}</div>
            <div className="mt-1 text-lg font-semibold text-ink-primary">{count}</div>
          </div>
        ))}
      </div>

      <div>
        <div className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-muted">
          <T es={"Preparación del nuevo responsable"} en={"Preparation of the new manager"} />
        </div>
        <div className="mt-2 divide-y divide-line overflow-hidden rounded-lg border border-line">
          {visibleActions.length > 0 ? (
            visibleActions.map((action) => (
              <div key={action.key} className="flex items-center justify-between gap-3 bg-bg-panel px-3 py-2.5">
                <span className="text-sm text-ink-secondary">{action.label}</span>
                <span className="rounded-full border border-line bg-bg-input px-2 py-0.5 text-xs font-semibold text-ink-primary">
                  {action.count}
                </span>
              </div>
            ))
          ) : (
            <div className="bg-bg-panel px-3 py-3 text-sm text-emerald-700 dark:text-emerald-300">
              <T es={"No hay recursos pendientes por resolver."} en={"There are no pending appeals to be resolved."} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function OperationalHandoffPanel({ onRestored }: { onRestored: () => void }) {
  const tr = useTr();
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [direction, setDirection] = useState<Direction | null>(null);
  const [channel, setChannel] = useState<Channel>("file");
  const [azure, setAzure] = useState<BackupAzurePayload>(INITIAL_AZURE);
  const [filePayload, setFilePayload] = useState<unknown>(null);
  const [preview, setPreview] = useState<BackupInspection | null>(null);
  const [completed, setCompleted] = useState<{ preview: BackupInspection; result: BackupImportResult } | null>(null);

  const close = () => {
    setDirection(null);
    setPreview(null);
    setFilePayload(null);
  };

  const open = (next: Direction) => {
    setDirection(next);
    setChannel("file");
    setPreview(null);
    setFilePayload(null);
  };

  const exportFile = useMutation({
    mutationFn: SystemApi.exportBackup,
    onSuccess: (data) => {
      const stamp = new Date().toISOString().slice(0, 10);
      downloadJson(`dagflow_operacion_${stamp}.json`, data);
      toast.success(tr("Operación preparada", "Operation ready"), tr("El archivo no contiene bóveda, tokens ni valores secretos.", "The file contains no vault data, tokens, or secret values."));
      close();
    },
    onError: (error) =>
      toast.error(tr("No se pudo preparar", "Could not prepare"), apiErrorMessage(error, "Revisa el servicio de backup e intenta de nuevo.")),
  });

  const publishAzure = useMutation({
    mutationFn: () => SystemApi.publishBackupAzure(azure),
    onSuccess: (result) => {
      toast.success(tr("Operación publicada", "Published operation"), `${result.branch} · ${result.path}`);
      close();
    },
    onError: (error) =>
      toast.error(tr("No se pudo publicar", "Could not publish"), apiErrorMessage(error, "Revisa el repositorio, la rama y el PAT.")),
  });

  const inspectFile = useMutation({
    mutationFn: SystemApi.inspectBackup,
    onSuccess: setPreview,
    onError: (error) =>
      toast.error(tr("Transferencia inválida", "Invalid transfer"), apiErrorMessage(error, "El archivo no corresponde a esta versión de Dagflow.")),
  });

  const inspectAzure = useMutation({
    mutationFn: () => SystemApi.inspectBackupAzure(azure),
    onSuccess: setPreview,
    onError: (error) =>
      toast.error(tr("No se pudo revisar Azure", "Could not check Azure"), apiErrorMessage(error, "Revisa el repositorio, la rama y el PAT.")),
  });

  const handleRestored = (result: BackupImportResult) => {
    if (preview) setCompleted({ preview, result });
    onRestored();
    toast.success(
      tr("Operación recibida", "Operation received"),
      tr(`${result.workflows_created} flujo(s) · ${result.schedules_created} malla(s) pausada(s)`, `${result.workflows_created} workflow(s) · ${result.schedules_created} paused mesh(es)`),
    );
    if (result.warnings.length > 0) toast.info(tr("Revisión necesaria", "Revision required"), result.warnings.slice(0, 2).join(" "));
    close();
  };

  const restoreFile = useMutation({
    mutationFn: () => SystemApi.importBackup(filePayload),
    onSuccess: handleRestored,
    onError: (error) =>
      toast.error(tr("No se pudo recibir", "Could not receive"), apiErrorMessage(error, "Vuelve a revisar el archivo de transferencia.")),
  });

  const restoreAzure = useMutation({
    mutationFn: () => SystemApi.importBackupAzure(azure),
    onSuccess: handleRestored,
    onError: (error) =>
      toast.error(tr("No se pudo recibir", "Could not receive"), apiErrorMessage(error, "Vuelve a revisar la transferencia de Azure.")),
  });

  const readFile = async (file: File) => {
    try {
      const payload = JSON.parse(await file.text());
      setFilePayload(payload);
      setPreview(null);
      inspectFile.mutate(payload);
    } catch (error: any) {
      toast.error(tr("Archivo inválido", "Invalid file"), error?.message ?? "No fue posible leer el JSON.");
    }
  };

  const busy =
    exportFile.isPending ||
    publishAzure.isPending ||
    inspectFile.isPending ||
    inspectAzure.isPending ||
    restoreFile.isPending ||
    restoreAzure.isPending;

  const azureReady = Boolean(azure.repo_url.trim() && azure.branch.trim());

  return (
    <>
      <section className="mb-4 rounded-lg border border-line bg-bg-panel p-4 shadow-card">
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.currentTarget.value = "";
            if (file) void readFile(file);
          }}
        />
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
              <ShieldCheck className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-muted">
                <T es={"Continuidad del equipo"} en={"Team continuity"} />
              </div>
              <h2 className="mt-1 text-base font-semibold text-ink-primary"><T es={"Transferencia operativa"} en={"Operational transfer"} /></h2>
              <p className="mt-1 max-w-4xl text-sm leading-6 text-ink-secondary">
                <T es={"Entrega o recibe la operación completa de Dagflow sin compartir bóveda, tokens ni credenciales. El nuevo responsable valida sus recursos y activa las mallas cuando esté listo."} en={"Deliver or receive the entire Dagflow operation without sharing vault, tokens or credentials. The new manager validates his resources and activates the meshes when ready."} />
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {[
                  "Archivo o Azure",
                  tr("Sin valores secretos", "No secret values"),
                  tr("Revisión antes de importar", "Review before import"),
                  "Mallas siempre pausadas",
                ].map((label) => (
                  <span key={label} className="rounded-full border border-line bg-bg-input px-2.5 py-1 text-xs font-semibold text-ink-secondary">
                    {label}
                  </span>
                ))}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
            <button type="button" className="btn-secondary" onClick={() => open("restore")}>
              <ArrowDownToLine className="h-4 w-4" />
              <T es={"Recibir operación"} en={"Receive operation"} />
            </button>
            <button type="button" className="btn-primary" onClick={() => open("export")}>
              <ArrowUpToLine className="h-4 w-4" />
              <T es={"Entregar operación"} en={"Deliver operation"} />
            </button>
          </div>
        </div>

        {completed && (
          <div className="mt-4 border-t border-line pt-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              <T es={"Operación recibida. Completa estas validaciones antes de activar la malla."} en={"Operation received. Complete these validations before activating the mesh."} />
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {completed.preview.actions
                .filter((action) => action.count > 0)
                .map((action) => (
                  <Link key={action.key} to={action.target} className="btn-secondary">
                    {action.label} · {action.count}
                  </Link>
                ))}
            </div>
          </div>
        )}
      </section>

      <Modal
        open={direction !== null}
        onClose={close}
        title={direction === "export" ? tr("Entregar operación de Dagflow", "Deliver Dagflow operation") : tr("Recibir operación de Dagflow", "Receive operation from Dagflow")}
        widthClassName="max-w-3xl"
        closeOnBackdrop={!busy}
        closeOnEscape={!busy}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={close} disabled={busy}>
              <T es={"Cancelar"} en={"Cancel"} />
            </button>
            {direction === "export" && channel === "file" && (
              <button type="button" className="btn-primary" onClick={() => exportFile.mutate()} disabled={busy}>
                <Download className="h-4 w-4" />
                {exportFile.isPending ? "Preparando..." : "Descargar transferencia"}
              </button>
            )}
            {direction === "export" && channel === "azure" && (
              <button type="button" className="btn-primary" onClick={() => publishAzure.mutate()} disabled={busy || !azureReady}>
                <Cloud className="h-4 w-4" />
                {publishAzure.isPending ? "Publicando..." : "Publicar en Azure"}
              </button>
            )}
            {direction === "restore" && channel === "azure" && !preview && (
              <button type="button" className="btn-primary" onClick={() => inspectAzure.mutate()} disabled={busy || !azureReady}>
                <ShieldCheck className="h-4 w-4" />
                {inspectAzure.isPending ? "Revisando..." : tr("Revisar transferencia", "Review transfer")}
              </button>
            )}
            {direction === "restore" && preview && (
              <button
                type="button"
                className="btn-primary"
                onClick={() => (channel === "file" ? restoreFile.mutate() : restoreAzure.mutate())}
                disabled={busy || !preview.can_restore}
              >
                <Upload className="h-4 w-4" />
                {restoreFile.isPending || restoreAzure.isPending ? "Restaurando..." : "Restaurar con mallas pausadas"}
              </button>
            )}
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-1 rounded-lg border border-line bg-bg-base p-1">
            <button
              type="button"
              className={`flex items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-semibold ${channel === "file" ? "bg-bg-panel text-ink-primary shadow-sm" : "text-ink-secondary hover:bg-bg-hover"}`}
              onClick={() => {
                setChannel("file");
                setPreview(null);
              }}
              disabled={busy}
            >
              <FileJson className="h-4 w-4" /> <T es="Archivo" en="File" />
            </button>
            <button
              type="button"
              className={`flex items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-semibold ${channel === "azure" ? "bg-bg-panel text-ink-primary shadow-sm" : "text-ink-secondary hover:bg-bg-hover"}`}
              onClick={() => {
                setChannel("azure");
                setPreview(null);
              }}
              disabled={busy}
            >
              <Cloud className="h-4 w-4" /> Azure DevOps
            </button>
          </div>

          {channel === "file" && direction === "export" && (
            <div className="rounded-lg border border-line bg-bg-input/45 p-4">
              <div className="flex items-start gap-3">
                <FileJson className="mt-0.5 h-5 w-5 text-brand-600 dark:text-brand-300" />
                <div>
                  <div className="text-sm font-semibold text-ink-primary"><T es={"Archivo portable"} en={"portable file"} /></div>
                  <p className="mt-1 text-xs leading-5 text-ink-secondary">
                    <T es={"Incluye flujos, variables no sensibles, conexiones sin credenciales, proyectos, preferencias y calendarizaciones. Puedes almacenarlo en el medio corporativo aprobado."} en={"Includes flows, non-sensitive variables, non-credentialed connections, projects, preferences, and schedules. You can store it on approved corporate media."} />
                  </p>
                </div>
              </div>
            </div>
          )}

          {channel === "file" && direction === "restore" && !preview && (
            <button type="button" className="flex w-full items-center justify-center gap-3 rounded-lg border border-dashed border-line-strong bg-bg-input/35 px-4 py-8 text-sm font-semibold text-ink-secondary hover:border-brand-500/50 hover:bg-bg-hover" onClick={() => fileInputRef.current?.click()} disabled={busy}>
              <Upload className="h-5 w-5" />
              {inspectFile.isPending ? "Revisando archivo..." : tr("Seleccionar transferencia JSON", "Select JSON transfer")}
            </button>
          )}

          {channel === "azure" && !preview && (
            <div className="space-y-3">
              <label className="block">
                <span className="label">Repositorio Azure DevOps</span>
                <input className="input" value={azure.repo_url} onChange={(event) => setAzure((current) => ({ ...current, repo_url: event.target.value }))} placeholder={tr("https://dev.azure.com/org/proyecto/_git/repo", "https://dev.azure.com/org/proyecto/_git/repo")} />
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="label"><T es={"rama"} en={"branch"} /></span>
                  <div className="relative">
                    <GitBranch className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-muted" />
                    <input className="input pl-9" value={azure.branch} onChange={(event) => setAzure((current) => ({ ...current, branch: event.target.value }))} placeholder="master" />
                  </div>
                </label>
                <label className="block">
                  <span className="label"><T es={"Token de acceso personal"} en={"Personal access token"} /></span>
                  <div className="relative">
                    <KeyRound className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-muted" />
                    <input type="password" className="input pl-9" value={azure.azure_pat || ""} onChange={(event) => setAzure((current) => ({ ...current, azure_pat: event.target.value }))} placeholder={tr("Opcional si AZURE_DEVOPS_PAT está configurado", "Optional if AZURE_DEVOPS_PAT is configured")} autoComplete="off" />
                  </div>
                </label>
              </div>
              {direction === "export" && (
                <label className="block">
                  <span className="label"><T es={"Mensaje del commit"} en={"commit message"} /></span>
                  <input className="input" value={azure.commit_message || ""} onChange={(event) => setAzure((current) => ({ ...current, commit_message: event.target.value }))} />
                </label>
              )}
              <p className="text-xs leading-5 text-ink-muted">
                <T es={"Dagflow usa"} en={"dagflow usa"} /> <code>.dagflow/operational-handoff.json</code><T es={". El PAT se utiliza solo durante esta operación y no se guarda en el respaldo."} en={". The PAT is used only during this operation and is not saved in the backup."} />
              </p>
            </div>
          )}

          {direction === "restore" && preview && <Preview preview={preview} />}
        </div>
      </Modal>
    </>
  );
}
