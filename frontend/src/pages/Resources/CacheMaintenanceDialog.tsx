import { useQuery } from "@tanstack/react-query";
import { BookOpen } from "lucide-react";
import { Link } from "react-router-dom";

import { Modal } from "../../components/Modal";
import { EtlApi } from "../../lib/api";
import { friendlyErrorMessage } from "../../lib/errors";
import { useTr } from "../../lib/i18n";
import { manualHref } from "../../lib/manualTopics";

export type CacheMaintenanceTarget = { kind: "legacy" } | {
  kind: "node";
  workflowId: number;
  workflowName: string;
  nodeKey: string;
  nodeNames: Map<string, string>;
};

type ConfirmedCacheMaintenance = { kind: "legacy" }
  | (Extract<CacheMaintenanceTarget, { kind: "node" }> & { paths: string[] });

export function CacheMaintenanceDialog({ target, saving, onClose, onConfirm }: {
  target: CacheMaintenanceTarget;
  saving: boolean;
  onClose: () => void;
  onConfirm: (target: ConfirmedCacheMaintenance) => void;
}) {
  const tr = useTr();
  const legacy = target.kind === "legacy";
  const preview = useQuery({
    queryKey: ["etl-cleanup-preview", legacy ? "legacy" : [target.workflowId, target.nodeKey]],
    queryFn: async () => legacy
      ? { kind: "legacy" as const, result: await EtlApi.compactLegacyCache(null, { dry_run: true }) }
      : { kind: "node" as const, result: await EtlApi.deleteCacheFiles(target.workflowId, [], { dry_run: true, node_key: target.nodeKey }) },
    refetchOnMount: "always",
    placeholderData: undefined,
    retry: false,
  });
  const plan = preview.data;
  const canApply = plan && (plan.result.deleted_files > 0 || (plan.kind === "legacy" && plan.result.xcoms_rewritten > 0));
  const confirm = () => {
    if (!canApply || preview.isFetching || preview.isError || saving) return;
    if (target.kind === "node" && plan.kind === "node") onConfirm({ ...target, paths: plan.result.deleted_paths });
    else if (target.kind === "legacy") onConfirm(target);
  };
  const affected = plan?.kind === "node" ? plan.result.affected_node_keys ?? [] : [];
  const retainedFiles = plan?.kind === "legacy" ? plan.result.remaining_legacy_files : 0;

  return (
    <Modal open onClose={() => { if (!saving) onClose(); }} closeOnBackdrop={!saving} closeOnEscape={!saving}
      title={legacy ? tr("Revisar compactación de caché", "Review cache compaction") : tr("Revisar limpieza de caché", "Review cache cleanup")}
      widthClassName="max-w-lg"
      footer={<>
        <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>{tr("Cancelar", "Cancel")}</button>
        <button type="button" className="btn-danger" onClick={confirm} disabled={!canApply || preview.isFetching || preview.isError || saving}>
          {saving ? tr("Aplicando…", "Applying…") : legacy ? tr("Confirmar compactación", "Confirm compaction") : tr("Confirmar limpieza", "Confirm cleanup")}
        </button>
      </>}>
      <div className="space-y-3 text-sm text-ink-secondary">
        {target.kind === "node" && <p className="break-words text-ink-primary">
          {target.workflowName} · {target.nodeNames.get(target.nodeKey) ?? target.nodeKey}
        </p>}
        {preview.isFetching && <p role="status">{tr("Calculando espacio e impacto…", "Estimating space and impact…")}</p>}
        {preview.isError ? <p role="alert" className="text-rose-600 dark:text-rose-300">
          {friendlyErrorMessage(preview.error, tr("No se pudo calcular la limpieza.", "Cleanup could not be estimated."))}{" "}
          <button type="button" className="underline" onClick={() => void preview.refetch()}>{tr("Reintentar", "Retry")}</button>
        </p> : plan && <>
          <p><strong className="text-ink-primary">{plan.result.deleted_label}</strong> {tr("estimados para liberar", "estimated space to free")}
            {" · "}{plan.result.deleted_files} {plan.result.deleted_files === 1 ? tr("archivo", "file") : tr("archivos", "files")}</p>
          {plan.kind === "legacy" ? <>
            <p>{plan.result.xcoms_rewritten} {tr("referencias se volverán a enlazar a su archivo de origen disponible.", "references will be relinked to an available source file.")}</p>
            {retainedFiles > 0 && <p>{retainedFiles === 1 ? tr("Se conservará 1 archivo antiguo.", "1 legacy file will be kept.")
              : tr(`Se conservarán ${retainedFiles} archivos antiguos.`, `${retainedFiles} legacy files will be kept.`)}</p>}
          </> : <>
            {affected.length > 0 && target.kind === "node" && <div>
              <p className="font-semibold text-ink-primary">{tr("Productores con resultados afectados", "Producers with affected results")}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {affected.slice(0, 8).map((key) => <li key={key} className="break-words">{target.nodeNames.get(key) ?? key}</li>)}
                {affected.length > 8 && <li>{tr(`Y ${affected.length - 8} más`, `And ${affected.length - 8} more`)}</li>}
              </ul>
            </div>}
            {plan.result.affected_xcoms != null && plan.result.affected_xcoms > 0 && <p>
              {plan.result.affected_xcoms} {tr("referencias guardadas en este flujo se eliminarán.", "saved references in this workflow will be removed.")}
            </p>}
            {plan.result.deleted_files > 0 && <p>{tr("Si necesitas estos resultados, vuelve a ejecutar sus productores antes de sus consumidores.", "To recover these results, run their producers before their consumers.")}</p>}
            {plan.result.rejected_paths.length > 0 && <p>{plan.result.rejected_paths.length} {tr("archivos fuera de alcance o ya no disponibles se omitirán.", "files outside the scope or no longer available will be skipped.")}</p>}
          </>}
        </>}
        <Link to={manualHref("resources-cache")} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-600 underline dark:text-brand-300">
          <BookOpen className="h-4 w-4" aria-hidden="true" />{tr("Ver guía de caché", "See cache guide")}
        </Link>
      </div>
    </Modal>
  );
}
