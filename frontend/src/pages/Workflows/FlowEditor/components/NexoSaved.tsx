import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { Link } from "react-router-dom";

import { DEVELOPMENT_CONSOLE_KEY } from "../../../../lib/api";
import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import { nexo, nexoKey, sourceKey, type Host, type Plan, type Ref, type Source } from "../../../../lib/nexo";
import { accent, alert, card, heading } from "./NexoInputs";
import { IdentityEvidence } from "./NexoIdentityEvidence";
import { Evidence, Messages } from "./NexoReport";

const coverage = (n:number|null) => n == null ? "—" : Number((n*100).toFixed(2))+"%";

function CheckStatus({plan, edit}: {plan:Plan; edit:(sources:Ref[]) => void}) {
  const tr = useTr();
  const check = useMutation({gcTime:0,mutationFn:nexo.check});
  const data = check.data;
  return <section className={card}>
    <h4 className={heading}>{tr("Vigencia de la relación","Relationship status")}</h4>
    <p>{plan.connected_node_key ? tr("Compara el contenido aprobado con las tablas conectadas. Si cambia, revisa la propuesta antes de ejecutar.",
      "Compare approved data with the connected tables. If it changes, review the proposal before running.") :
      tr("Compara con las publicaciones más recientes. Si un origen reemplazó su caché, revisa las fuentes y fija otra versión antes de ejecutar.",
        "Compare with the latest publications. If a producer replaced its cache, review the sources and pin a new version before running.")}</p>
    <button type="button" className="btn-secondary" disabled={check.isPending} onClick={() => check.mutate(plan.id)}>
      {check.isPending ? tr("Comprobando…","Checking…") : tr("Comprobar vigencia","Check status")}
    </button>
    {check.error && <p role="alert" className={alert}>{friendlyErrorMessage(check.error,
      tr("No se pudo verificar la ruta.","The path could not be checked."))}</p>}
    {data && <>
      <p role="status" className={data.status === "blocked" ? alert : accent}>
        {data.status === "same" ? tr("Relación vigente","Relationship is current") : data.status === "changed"
          ? tr("Cambios detectados","Changes found") : tr("Ruta bloqueada","Path blocked")}
      </p>
      <p className="tabular-nums">{tr("Cobertura","Coverage")} {coverage(data.previous_coverage)} → {coverage(data.current_coverage)}
        {" · "}{tr("Filas","Rows")} {data.previous_rows} → {data.current_rows ?? "—"}</p>
      <Messages items={data.reasons} />
      {data.status !== "same" && data.sources.length === plan.sources.length && <button type="button" className="btn-secondary"
        onClick={() => edit(data.sources)}>{tr("Revisar con fuentes recientes","Review latest sources")}</button>}
    </>}
  </section>;
}

type Props = {plan:Plan; items:Source[]; role?:string; host:Host; edit:(refs:Ref[]) => void; refresh:() => void};
export function NexoSaved({plan, items, role, host, edit, refresh}: Props) {
  const tr = useTr();
  const client = useQueryClient();
  const workflow = useMutation({gcTime:0,mutationFn:nexo.workflow,mutationKey:[...nexoKey,"write"],
    onSuccess:() => {
      void client.invalidateQueries({queryKey:DEVELOPMENT_CONSOLE_KEY});
      void client.invalidateQueries({queryKey:["workflows"]});
    },
  });
  const link = workflow.data ?? plan.workflow;
  return <>
    <section className={card}>
      <h4 className={heading}>{plan.name} · v{plan.version}</h4>
      {plan.intent && <p className="break-words"><b>{tr("Objetivo de la relación","Relationship goal")}</b> · {plan.intent}</p>}
      <div className="space-y-1.5">
        {[0,...plan.route.steps.map(edge => edge.right)].map(i => {
          const source = plan.sources[i];
          const sourceName = items.find(s => sourceKey(s) === sourceKey(source))?.node;
          return <p className="break-words" key={i}><b className={accent}>t{i+1}</b> · {sourceName ||
            (source.execution_id ? source.node_key : tr("Archivo privado","Private file"))}
            {!!source.execution_id && " · #"+source.execution_id}
            {plan.dates[i] && " · "+plan.dates[i]}</p>;
        })}
      </div>
      {role ? <p>{role === "integracion"
        ? tr("Este paso reproduce la integración fijada. Puedes editar los pasos ETL posteriores.",
          "This step replays the pinned integration. You can edit downstream ETL steps.")
        : tr(`Este nodo publica la entrada ${role} de la versión fijada. La integración se completa en los pasos ETL posteriores.`,
          `This node publishes input ${role} of the pinned version. Downstream ETL steps complete the integration.`)}</p>
        : plan.connected_node_key ? <p>{tr("Aplicada a las tablas de este flujo.","Applied to the tables in this workflow.")}</p>
        : <button type="button" className="btn-secondary" onClick={() => edit(plan.sources)}>
          {tr("Preparar otra versión","Prepare another version")}
        </button>}
    </section>
    {!role && <>
      {!plan.connected_node_key && <section className={card}>
        <h4 className={heading}>{tr("Flujo de integración","Integration workflow")}</h4>
        {host === "nexo" ? <p>{tr("Guarda el nodo para usar esta versión aquí. También puedes crear un flujo independiente.",
          "Save the node to use this version here. You can also create a separate workflow.")}</p>
          : <p>{tr("La integración se guarda por separado. Abre el flujo privado y ejecútalo para obtener una publicación.",
            "The integration is saved separately. Open and run the private workflow to publish its output.")}</p>}
        {link ? <>
          <p className="break-words" role="status">{link.name}</p>
          <Link className="btn-primary" to={`/workflows/${link.workflow_id}`} target="_blank" rel="noopener">
            {tr("Abrir flujo privado","Open private workflow")} <ExternalLink size={14}/></Link>
          {(host === "mimic" || host === "paradox") && <button type="button" className="btn-secondary ml-1.5"
            onClick={refresh}>{tr("Actualizar publicaciones","Refresh publications")}</button>}
          {host === "semantic" && <p>{tr("Después de ejecutar la integración, vuelve a consultar las fuentes en Semantic.",
            "After running the integration, search sources in Semantic again.")}</p>}
        </> : <button type="button" className="btn-primary" disabled={workflow.isPending} onClick={() => workflow.mutate(plan)}>
          {workflow.isPending ? tr("Creando…","Creating…") : tr("Crear flujo privado","Create private workflow")}
        </button>}
        {workflow.error && <p role="alert" className={alert}>{friendlyErrorMessage(workflow.error,
          tr("No se pudo crear el flujo privado.","Could not create private workflow."))}</p>}
      </section>}
      <CheckStatus plan={plan} edit={edit}/>
    </>}
    {plan.identity || plan.resolution ? <IdentityEvidence data={plan}/> : <Evidence data={plan}/>}
  </>;
}
