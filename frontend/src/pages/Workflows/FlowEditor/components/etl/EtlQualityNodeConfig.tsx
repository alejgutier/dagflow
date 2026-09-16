import type { EtlNodeConfigContext } from "./EtlTransformContext";
import { EtlQualityReportsConfig } from "./EtlQualityReportsConfig";

interface EtlNodeFamilyProps {
  ctx: EtlNodeConfigContext;
}

export function EtlQualityNodeConfig({ ctx }: EtlNodeFamilyProps) {
  return (
    <>
      <EtlQualityReportsConfig ctx={ctx} />
    </>
  );
}
