import { EtlModelNodeConfig } from "./etl/EtlModelNodeConfig";
import { EtlOutputNodeConfig } from "./etl/EtlOutputNodeConfig";
import { EtlQualityNodeConfig } from "./etl/EtlQualityNodeConfig";
import { EtlRelationNodeConfig } from "./etl/EtlRelationNodeConfig";
import { EtlSourceNodeConfig } from "./etl/EtlSourceNodeConfig";
import { EtlTransformNodeConfig } from "./etl/EtlTransformNodeConfig";
import type { EtlNodeConfigContext } from "./etl/EtlTransformContext";

interface EtlNodeConfigProps {
  ctx: EtlNodeConfigContext;
}

export function EtlNodeConfig({ ctx }: EtlNodeConfigProps) {
  const { renderEtlNodeGuide, scriptPickError } = ctx;

  return (
    <div className="space-y-4 rounded-xl border border-line bg-bg-panel p-4">
      {renderEtlNodeGuide()}
      <EtlSourceNodeConfig ctx={ctx} />
      <EtlTransformNodeConfig ctx={ctx} />
      <EtlQualityNodeConfig ctx={ctx} />
      <EtlRelationNodeConfig ctx={ctx} />
      <EtlModelNodeConfig ctx={ctx} />
      <EtlOutputNodeConfig ctx={ctx} />

      {scriptPickError && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
          {scriptPickError}
        </div>
      )}
    </div>
  );
}
