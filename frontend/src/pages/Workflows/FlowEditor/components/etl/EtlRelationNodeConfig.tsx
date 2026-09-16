import type { EtlNodeConfigContext } from "./EtlTransformContext";
import { EtlJoinConfig } from "./EtlJoinConfig";
import { EtlUnionConfig } from "./EtlUnionConfig";
import { EtlGroupByConfig } from "./EtlGroupByConfig";
import { EtlPsiConfig } from "./EtlPsiConfig";
import { EtlDatasetComparisonConfig } from "./EtlDatasetComparisonConfig";

interface EtlNodeFamilyProps {
  ctx: EtlNodeConfigContext;
}

export function EtlRelationNodeConfig({ ctx }: EtlNodeFamilyProps) {
  return (
    <>
      <EtlJoinConfig ctx={ctx} />
      <EtlUnionConfig ctx={ctx} />
      <EtlGroupByConfig ctx={ctx} />
      <EtlPsiConfig ctx={ctx} />
      <EtlDatasetComparisonConfig ctx={ctx} />
    </>
  );
}
