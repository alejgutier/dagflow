import type { EtlNodeConfigContext } from "./EtlTransformContext";
import { EtlModelBacktestingConfig } from "./EtlModelBacktestingConfig";
import { EtlModelScoringConfig } from "./EtlModelScoringConfig";

interface EtlNodeFamilyProps {
  ctx: EtlNodeConfigContext;
}

export function EtlModelNodeConfig({ ctx }: EtlNodeFamilyProps) {
  return (
    <>
      <EtlModelBacktestingConfig ctx={ctx} />
      <EtlModelScoringConfig ctx={ctx} />
    </>
  );
}
