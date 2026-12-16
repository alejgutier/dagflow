import { T, useTr } from "../../lib/i18n";
import { useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  HardDrive,
  Info,
  ShieldCheck,
  Upload,
  Wrench,
  XCircle,
} from "lucide-react";

import { PageHeader } from "../../components/PageHeader";
import { useToast } from "../../components/Toast";
import { SystemApi } from "../../lib/api";
import { friendlyErrorMessage } from "../../lib/errors";
import { formatDate } from "../../lib/format";
import { useLanguage } from "../../lib/i18n";
import { isTunneledAccess, pollInterval } from "../../lib/networkProfile";
import type { DiagnosticCheck, PreflightStatus } from "../../lib/types";

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function statusVisual(status: PreflightStatus) {
  if (status === "ok") {
    return {
      icon: CheckCircle2,
      className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
      label: "OK",
    };
  }
  if (status === "warning") {
    return {
      icon: AlertTriangle,
      className: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
      label: "Warning",
    };
  }
  return {
    icon: XCircle,
    className: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300",
    label: "Error",
  };
}

function DiagnosticCard({ check }: { check: DiagnosticCheck }) {
  const visual = statusVisual(check.status);
  const Icon = visual.icon;
  const hasDetail = Object.keys(check.detail ?? {}).length > 0;
  return (
    <article className={`rounded-2xl border bg-bg-panel p-4 shadow-card ${visual.className}`}>
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-current/10">
          <Icon className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-ink-primary">{check.label}</h2>
            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${visual.className}`}>
              {visual.label}
            </span>
          </div>
          <p className="mt-2 text-sm leading-6 text-ink-secondary">{check.message}</p>
          {hasDetail && (
            <pre className="mt-3 max-h-28 overflow-auto rounded-lg border border-line bg-bg-base/70 p-2 font-mono text-[11px] text-ink-secondary">
              {JSON.stringify(check.detail, null, 2)}
            </pre>
          )}
        </div>
      </div>
    </article>
  );
}

export function SystemDiagnosticsAdmin() {
  const qc = useQueryClient();
  const toast = useToast();
  const tunneledAccess = isTunneledAccess();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { language } = useLanguage();
  const tr = (es: string, en: string) => (language === "en" ? en : es);

  const info = useQuery({
    queryKey: ["system-info"],
    queryFn: SystemApi.info,
    staleTime: tunneledAccess ? 5 * 60_000 : 30_000,
  });
  const diagnostics = useQuery({
    queryKey: ["system-diagnostics"],
    queryFn: ({ signal }) => SystemApi.diagnostics({ signal }),
    refetchInterval: tunneledAccess ? false : pollInterval(60_000, 120_000),
    staleTime: tunneledAccess ? 5 * 60_000 : 30_000,
  });
  const readiness = useQuery({
    queryKey: ["enterprise-readiness"],
    queryFn: SystemApi.enterpriseReadiness,
    refetchInterval: tunneledAccess ? false : pollInterval(60_000, 120_000),
    staleTime: tunneledAccess ? 5 * 60_000 : 30_000,
  });
  const backupStatus = useQuery({
    queryKey: ["backup-status"],
    queryFn: SystemApi.backupStatus,
    refetchInterval: tunneledAccess ? false : pollInterval(60_000, 120_000),
    staleTime: tunneledAccess ? 5 * 60_000 : 30_000,
  });

  const exportBackup = useMutation({
    mutationFn: SystemApi.exportBackup,
    onSuccess: (data) => {
      const stamp = new Date().toISOString().slice(0, 10);
      downloadJson(`dagflow_instancia_${stamp}.json`, data);
      toast.success(tr("Backup portable exportado", "Portable backup exported"));
    },
    onError: (error) =>
      toast.error(
        tr("No se pudo exportar", "Could not export"),
        friendlyErrorMessage(error, "No se pudo exportar el backup."),
      ),
  });

  const supportBundle = useMutation({
    mutationFn: SystemApi.downloadSupportBundle,
    onSuccess: (blob) => {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      downloadBlob(`dagflow-support-${stamp}.zip`, blob);
      toast.success(tr("Paquete de soporte listo", "Support bundle ready"));
    },
    onError: (error) =>
      toast.error(
        tr("No se pudo generar el paquete", "Could not generate bundle"),
        friendlyErrorMessage(error, "No se pudo generar el diagnóstico sanitizado."),
      ),
  });

  const importBackup = useMutation({
    mutationFn: SystemApi.importBackup,
    onSuccess: (result) => {
      qc.invalidateQueries();
      toast.success(
        tr("Backup restaurado", "Backup restored"),
        [
          `${result.workflows_created} ${tr("flujo(s)", "workflow(s)")}`,
          `${result.projects_created} ${tr("proyecto(s)", "project(s)")}`,
          `${result.variables_created ?? 0} ${tr("variable(s)", "variable(s)")}`,
          `${result.schedules_created} ${tr("malla(s) pausada(s)", "paused schedule(s)")}`,
        ].join(" · "),
      );
      if (result.warnings.length > 0) {
        toast.info(tr("Importación con alertas", "Import warnings"), result.warnings.slice(0, 2).join(" "));
      }
    },
    onError: (error) =>
      toast.error(
        tr("No se pudo importar", "Could not import"),
        friendlyErrorMessage(error, "No se pudo importar el backup."),
      ),
  });

  const snapshot = useMutation({
    mutationFn: SystemApi.createBackupSnapshot,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["backup-status"] });
      toast.success(tr("Snapshot creado", "Snapshot created"));
    },
    onError: (error) =>
      toast.error(
        tr("No se pudo crear snapshot", "Could not create snapshot"),
        friendlyErrorMessage(error, "Revisa que SQLite y backups estén activos."),
      ),
  });

  const handleImportFile = async (file: File) => {
    try {
      const payload = JSON.parse(await file.text());
      importBackup.mutate(payload);
    } catch (error: any) {
      toast.error(tr("JSON inválido", "Invalid JSON"), error?.message ?? "Parse error");
    }
  };

  const checks = diagnostics.data?.checks ?? [];
  const errors = checks.filter((check) => check.status === "error").length;
  const warnings = checks.filter((check) => check.status === "warning").length;
  const readinessActions = readiness.data?.checks.filter((check) => check.status !== "ok") ?? [];

  return (
    <>
      <PageHeader
        title={tr("Diagnóstico del sistema", "System diagnostics")}
        subtitle={tr(
          "Validación operativa para mover Dagflow entre equipos Windows, Mac o Linux.",
          "Operational validation for moving Dagflow across Windows, Mac, or Linux machines.",
        )}
        actions={
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) handleImportFile(file);
                event.target.value = "";
              }}
            />
            <button
              className="btn-secondary"
              onClick={() => supportBundle.mutate()}
              disabled={supportBundle.isPending}
            >
              <Wrench className="h-4 w-4" />
              {supportBundle.isPending
                ? tr("Preparando soporte...", "Preparing support...")
                : tr("Paquete de soporte", "Support bundle")}
            </button>
            <button
              className="btn-secondary"
              onClick={() => fileInputRef.current?.click()}
              disabled={importBackup.isPending}
            >
              <Upload className="h-4 w-4" />
              {importBackup.isPending ? tr("Importando...", "Importing...") : tr("Restaurar backup", "Restore backup")}
            </button>
            <button
              className="btn-primary"
              onClick={() => exportBackup.mutate()}
              disabled={exportBackup.isPending}
            >
              <Download className="h-4 w-4" />
              {exportBackup.isPending ? tr("Exportando...", "Exporting...") : tr("Exportar backup", "Export backup")}
            </button>
          </>
        }
      />

      <section className="mb-5 grid grid-cols-1 gap-3 md:grid-cols-4">
        <div className="rounded-2xl border border-line bg-bg-panel p-4 shadow-card">
          <div className="flex items-center gap-3">
            <Info className="h-5 w-5 text-brand-700 dark:text-brand-300" />
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Dagflow</div>
              <div className="mt-1 text-lg font-semibold text-ink-primary">v{info.data?.version ?? "..."}</div>
            </div>
          </div>
        </div>
        <div className="rounded-2xl border border-line bg-bg-panel p-4 shadow-card">
          <div className="flex items-center gap-3">
            <Database className="h-5 w-5 text-sky-700 dark:text-sky-300" />
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{tr("Base", "Database")}</div>
              <div className="mt-1 text-lg font-semibold text-ink-primary">{info.data?.database ?? "..."}</div>
            </div>
          </div>
        </div>
        <div className="rounded-2xl border border-line bg-bg-panel p-4 shadow-card">
          <div className="flex items-center gap-3">
            <HardDrive className="h-5 w-5 text-amber-700 dark:text-amber-300" />
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">OS</div>
              <div className="mt-1 text-lg font-semibold text-ink-primary">{info.data?.platform ?? "..."}</div>
            </div>
          </div>
        </div>
        <div className="rounded-2xl border border-line bg-bg-panel p-4 shadow-card">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-5 w-5 text-emerald-700 dark:text-emerald-300" />
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{tr("Estado", "Status")}</div>
              <div className="mt-1 text-lg font-semibold text-ink-primary">
                {errors > 0 ? `${errors} error` : warnings > 0 ? `${warnings} warning` : "OK"}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="mb-5 rounded-2xl border border-line bg-bg-panel p-4 shadow-card">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
              <ShieldCheck className="h-4 w-4 text-emerald-700 dark:text-emerald-300" />
              {tr("Readiness enterprise", "Enterprise readiness")}
            </h2>
            <p className="mt-1 text-xs leading-5 text-ink-secondary">
              {tr(
                "Score operacional para adopción: versionado, backups, secrets, cache ETL y fallos recientes.",
                "Operational adoption score: versioning, backups, secrets, ETL cache, and recent failures.",
              )}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-3">
            <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${
              info.data?.enterprise_mode
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300"
            }`}>
              {info.data?.enterprise_mode ? tr("Modo empresa", "Enterprise mode") : tr("Modo local", "Local mode")}
            </span>
            <div className="text-right">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted"><T es={"Puntaje"} en={"Score"} /></div>
              <div className="text-3xl font-bold text-ink-primary">{readiness.data?.score ?? "..."}</div>
            </div>
            <button
              className="btn-secondary"
              onClick={() => readiness.refetch()}
              disabled={readiness.isFetching}
            >
              {readiness.isFetching ? tr("Revisando...", "Checking...") : tr("Actualizar", "Refresh")}
            </button>
          </div>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-4">
          <div className="rounded-xl border border-line bg-bg-base/60 p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted"><T es={"Flujos"} en={"Workflows"} /></div>
            <div className="mt-1 text-sm font-semibold text-ink-primary">{readiness.data?.summary.workflows ?? "..."}</div>
          </div>
          <div className="rounded-xl border border-line bg-bg-base/60 p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted"><T es={"Versiones"} en={"Versions"} /></div>
            <div className="mt-1 text-sm font-semibold text-ink-primary">{readiness.data?.summary.versions ?? "..."}</div>
          </div>
          <div className="rounded-xl border border-line bg-bg-base/60 p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted"><T es={"Cache ETL"} en={"ETL Cache"} /></div>
            <div className="mt-1 text-sm font-semibold text-ink-primary">{readiness.data?.summary.etl_cache_label ?? "..."}</div>
          </div>
          <div className="rounded-xl border border-line bg-bg-base/60 p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted"><T es={"Acciones"} en={"Actions"} /></div>
            <div className={readinessActions.length ? "mt-1 text-sm font-semibold text-amber-700 dark:text-amber-300" : "mt-1 text-sm font-semibold text-emerald-700 dark:text-emerald-300"}>
              {readinessActions.length || "OK"}
            </div>
          </div>
        </div>
        <div className="mt-3 rounded-xl border border-line bg-bg-input/45 px-3 py-2 text-xs leading-5 text-ink-secondary">
          {tr("Perfil", "Profile")}: <span className="font-semibold text-ink-primary">{info.data?.enterprise_profile ?? "Local controlado"}</span>
          {" · "}
          {tr("Auditoría", "Audit")}: <span className="font-semibold text-ink-primary">{readiness.data?.summary.audit_events ?? 0}</span>
          {" · "}
          {tr("Frontend static", "Static frontend")}: <span className="font-semibold text-ink-primary">{readiness.data?.summary.frontend_static_ready ? "OK" : tr("pendiente", "pending")}</span>
        </div>
        {readinessActions.length > 0 && (
          <div className="mt-4 grid gap-2 md:grid-cols-2">
            {readinessActions.slice(0, 6).map((item) => (
              <div key={item.key} className="rounded-xl border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-200">
                <div className="font-semibold">{item.label}</div>
                <div className="mt-1 leading-5">{item.action}</div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="mb-5 rounded-2xl border border-line bg-bg-panel p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
              <Wrench className="h-4 w-4 text-brand-700 dark:text-brand-300" />
              {tr("Smoke test operativo", "Operational smoke test")}
            </h2>
            <p className="mt-1 text-xs text-ink-secondary">
              {diagnostics.data
                ? tr(`${tr("Última revisión", "Last check")}: ${formatDate(diagnostics.data.checked_at, language)}`, `${tr("Última revisión", "Last check")}: ${formatDate(diagnostics.data.checked_at, language)}`)
                : tr("Cargando diagnóstico...", "Loading diagnostics...")}
            </p>
          </div>
          <button
            className="btn-secondary"
            onClick={() => diagnostics.refetch()}
            disabled={diagnostics.isFetching}
          >
            {diagnostics.isFetching ? tr("Revisando...", "Checking...") : tr("Revisar ahora", "Check now")}
          </button>
        </div>
      </section>

      <section className="mb-5 rounded-2xl border border-line bg-bg-panel p-4 shadow-card">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
              <HardDrive className="h-4 w-4 text-brand-700 dark:text-brand-300" />
              {tr("Backups y recuperación", "Backups and recovery")}
            </h2>
            <p className="mt-1 text-xs leading-5 text-ink-secondary">
              {tr(
                "Exporta un backup portable con flujos, variables, conexiones, proyectos, recursos y malla. La bóveda, secretos, logs, ejecuciones y cachés no viajan; las calendarizaciones se restauran pausadas.",
                "Export a portable backup with workflows, variables, connections, projects, resources, and schedules. Vault, secrets, logs, executions, and caches are excluded; schedules are restored paused.",
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              className="btn-secondary"
              onClick={() => snapshot.mutate()}
              disabled={snapshot.isPending || !backupStatus.data?.enabled}
            >
              <ShieldCheck className="h-4 w-4" />
              {snapshot.isPending ? tr("Creando...", "Creating...") : tr("Crear snapshot", "Create snapshot")}
            </button>
            <button
              className="btn-primary"
              onClick={() => exportBackup.mutate()}
              disabled={exportBackup.isPending}
            >
              <Download className="h-4 w-4" />
              {tr("Exportar backup portable", "Export portable backup")}
            </button>
          </div>
        </div>

        <div className="mt-4 rounded-xl border border-amber-300/50 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          {tr(
            "Para migrar a otro usuario del PC auxiliar: exporta aquí, restaura con el nuevo usuario, vuelve a resolver secretos en Bóveda y activa la malla solo después de validar conexiones.",
            "To migrate to another auxiliary-PC user: export here, restore with the new user, resolve Vault secrets again, and activate schedules only after validating connections.",
          )}
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-4">
          <div className="rounded-xl border border-line bg-bg-base/60 p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted"><T es={"Estado"} en={"Status"} /></div>
            <div className={`mt-1 text-sm font-semibold ${backupStatus.data?.enabled ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"}`}>
              {backupStatus.data?.enabled ? tr("Activo", "Active") : tr("No activo", "Inactive")}
            </div>
          </div>
          <div className="rounded-xl border border-line bg-bg-base/60 p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted"><T es={"Instantáneas"} en={"Snapshots"} /></div>
            <div className="mt-1 text-sm font-semibold text-ink-primary">{backupStatus.data?.count ?? 0}</div>
          </div>
          <div className="rounded-xl border border-line bg-bg-base/60 p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted"><T es={"Último"} en={"Last"} /></div>
            <div className="mt-1 truncate text-sm font-semibold text-ink-primary">
              {backupStatus.data?.latest ? formatDate(backupStatus.data.latest.modified_at, language) : "—"}
            </div>
          </div>
          <div className="rounded-xl border border-line bg-bg-base/60 p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted"><T es={"Retención"} en={"Retention"} /></div>
            <div className="mt-1 text-sm font-semibold text-ink-primary">
              {backupStatus.data?.retention ?? "—"} · {backupStatus.data?.interval_minutes ?? "—"} min
            </div>
          </div>
        </div>
        <div className="mt-3 rounded-xl border border-line bg-bg-input/45 px-3 py-2 text-xs text-ink-secondary">
          {backupStatus.data?.directory ?? tr("Cargando ruta de backups...", "Loading backup path...")}
        </div>
      </section>

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {checks.map((check) => (
          <DiagnosticCard key={check.key} check={check} />
        ))}
        {diagnostics.isLoading && (
          <div className="rounded-2xl border border-line bg-bg-panel px-4 py-8 text-center text-sm text-ink-secondary">
            {tr("Cargando checks...", "Loading checks...")}
          </div>
        )}
      </section>
    </>
  );
}
