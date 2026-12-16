import { createContext, lazy, Suspense, useContext, useRef, useState, type ReactNode } from "react";
import { Network } from "lucide-react";
import { useTr } from "../../../../lib/i18n";
import type { DevelopmentConsole, Execution, NodeType } from "../../../../lib/types";
import { hosts, sourceKey, tables, type Host, type Ref, type RequestScope, type Tables } from "../../../../lib/nexo";
import type { Dataset } from "../../../../lib/semanticDataset";
import { canOpenNexo } from "../developmentPalette";
import type { EtlDatasetOption } from "../nodeConfig/types";

const NexoNodeConfig = lazy(() => import("./NexoNodeConfig"));
type Props = {
  type: NodeType; access?: DevelopmentConsole; workflowId?: number; nodeKey?: string | null;
  config: Record<string,unknown>; inputs: EtlDatasetOption[]; onChange: (patch: Record<string,unknown>) => void;
  applyPlan?: (id: number) => void; prepareInput?: (nodeKey: string) => Promise<Execution>;
  persistConnections?: () => Promise<void>;
  children: ReactNode; hidden: boolean;
};
export type PanelProps = Pick<Props, "nodeKey" | "inputs" | "onChange" | "config" | "applyPlan" | "prepareInput" | "persistConnections"> & {
  scope: RequestScope; preset?: Tables;
};
type Shortcut = (value: Tables) => void;
const Launch = createContext<Shortcut | null>(null);

export function NexoShortcut({sources, dates}: {sources: Ref[]; dates?: (string | null)[]}) {
  const launch = useContext(Launch);
  const tr = useTr();
  if (!launch || !sources.length || sources.length > 10 ||
      !sources.every(source => sourceKey(source) && !/^table-[a-f0-9]{48}$/.test(source.node_key))) return null;
  return <button type="button" className="btn-secondary" onClick={() => launch(tables(sources, dates))}>
    <Network size={14} />{tr("Analizar estas fuentes con Nexo","Analyze these sources with Nexo")}
  </button>;
}

export function NexoSemanticShortcut({plan}: {plan: Dataset}) {
  return <NexoShortcut sources={[plan.observations, ...plan.histories]}
    dates={[plan.observations.cutoff_column, ...plan.histories.map(item => item.available_at_column)]} />;
}

// Hosts keep their own drafts and permissions. This provider only hands publication
// references to the private assistant on an explicit click, never to the host config.
export function NexoHost({type, workflowId, nodeKey, access, children, hidden, ...props}: Props) {
  const tr = useTr();
  const {development_revision: revision} = props.config;
  const standalone = type === "nexo";
  const [opened, setOpened] = useState<{key: string; preset?: Tables} | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const key = JSON.stringify([workflowId, nodeKey, type, revision]);
  const allowed = workflowId && canOpenNexo(workflowId, type, revision, access) &&
    hosts.includes(type as Host) && (standalone || !props.config.role);
  const expanded = opened?.key === key;
  const show = (preset?: Tables) => {
    setOpened({key, preset});
    panel.current?.scrollIntoView({block:"start"});
  };
  const experimental = standalone || type === "semantic" || type === "mimic" || type === "paradox";
  return <>
    {allowed && workflowId ? <div className="scroll-mt-2 space-y-2" ref={panel} hidden={hidden}>
      {!standalone && <button type="button" className="btn-secondary" aria-expanded={expanded}
        onClick={() => expanded ? setOpened(null) : show()}>
        <Network size={15}/>{expanded ? tr("Cerrar Nexo","Close Nexo") : tr("Explorar con Nexo","Explore with Nexo")}
      </button>}
      {(standalone || expanded) && <Suspense fallback={<p role="status">{tr("Cargando Nexo…","Loading Nexo…")}</p>}>
        <NexoNodeConfig key={key} {...props} nodeKey={nodeKey} preset={expanded ? opened.preset : undefined}
          scope={{context:type as Host, workflow_id:workflowId, ...(experimental && {revision:revision as number})}} />
      </Suspense>}
    </div> : standalone && <p role="alert" className="text-xs text-ink-secondary">
      {tr("Revisa el permiso de esta versión en la consola de desarrollo.","Check revision access in the development console.")}
    </p>}
    <Launch.Provider value={allowed && !standalone && !expanded ? show : null}>{children}</Launch.Provider>
  </>;
}
