import { EtlSelectColumnsConfig } from "./EtlSelectColumnsConfig";
import { EtlRenameColumnsConfig } from "./EtlRenameColumnsConfig";
import { EtlCastTypesConfig } from "./EtlCastTypesConfig";
import { EtlFilterRowsConfig } from "./EtlFilterRowsConfig";
import { EtlSortRowsConfig } from "./EtlSortRowsConfig";
import { EtlAddColumnConfig } from "./EtlAddColumnConfig";
import { EtlDropDuplicatesConfig } from "./EtlDropDuplicatesConfig";
import type { EtlTransformContext } from "./EtlTransformContext";

interface EtlTransformNodeConfigProps {
  ctx: EtlTransformContext;
}

export function EtlTransformNodeConfig({ ctx }: EtlTransformNodeConfigProps) {
  return (
    <>
      <EtlSelectColumnsConfig ctx={ctx} />
      <EtlRenameColumnsConfig ctx={ctx} />
      <EtlCastTypesConfig ctx={ctx} />
      <EtlFilterRowsConfig ctx={ctx} />
      <EtlSortRowsConfig ctx={ctx} />
      <EtlAddColumnConfig ctx={ctx} />
      <EtlDropDuplicatesConfig ctx={ctx} />
    </>
  );
}
