import {useState} from "react";
import {useMutation} from "@tanstack/react-query";
import {ArrowDown, Network} from "lucide-react";
import {Link} from "react-router-dom";
import {friendlyErrorMessage} from "../../../../lib/errors";
import {formatDate} from "../../../../lib/format";
import {useLanguage, useTr} from "../../../../lib/i18n";
import {nexo, ref, type Graph, type GraphNode, type GraphPath, type RequestScope, type Tables} from "../../../../lib/nexo";
import {accent, alert, card, heading} from "./NexoInputs";
import {Messages, pct} from "./NexoReport";

type Load = (draft:Tables) => void;
type Nodes = Map<string,GraphNode>;

export function graphTables(path:GraphPath, nodes:Nodes): Tables | undefined {
  if (path.identity) return;
  const chain = path.nodes.map(id => nodes.get(id));
  const last = chain.length-1;
  if (last < 1 || last >= 10 || path.links.length !== last || chain.some(n => !n)) return;
  return {
    sources:chain.map(node => ref(node!.source)),
    dates:chain.map((_,i) => path.dates[i] || null),
    keys:chain.map((_,i) => i === 0 ? path.links[0].left_on : i === last ? path.links[last-1].right_on : []),
  };
}

const fold = (text:string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").trim();
export function matchingPaths(paths:GraphPath[], nodes:Nodes, search:string) {
  const query = fold(search);
  if (!query) return paths;
  return paths.filter(path => [
    ...path.nodes.flatMap(id => [nodes.get(id)?.label, nodes.get(id)?.workflow]),
    ...path.links.flatMap(link => [...link.left_on,...link.right_on]),
    ...path.dates, ...path.impacts.map(flow => flow.name), path.repair,
  ].some(term => term && fold(term).includes(query)));
}

function LearnedPath({path,scope,nodes,load,focus}: {
  path:GraphPath; scope:RequestScope; nodes:Nodes; load:Load; focus:(label:string)=>void;
}) {
  const tr = useTr();
  const {language} = useLanguage();
  const check = useMutation({gcTime:0,mutationFn:nexo.graphCheck});
  const draft = graphTables(path,nodes);
  const data = check.data;
  const decision = (state:string) => state === "confirmed" ? tr("Confirmada","Confirmed") : tr("Descartada","Rejected");
  return <article className="space-y-2 break-words rounded border border-line bg-bg-base p-2">
    <header className="flex flex-wrap items-center justify-between gap-1">
      <span className={heading}>{decision(path.decision)} · {pct(path.coverage)}</span>
      <time dateTime={path.updated_at}>{formatDate(path.updated_at,language)}</time>
    </header>
    {path.schema_changed && <p className={alert}>{tr("Cambió el esquema. Vuelve a comprobar la relación.",
      "The schema changed. Check this relationship again.")}</p>}
    {path.identity && <p className={accent}>{tr("Identidad probabilística","Probabilistic identity")}</p>}
    {path.repair && <p className="font-medium text-amber-800 dark:text-amber-300">
      {tr("Con corrección","With correction")} · {path.repair}
    </p>}
    <ol className="space-y-1">
      {path.nodes.map((id,i) => {
        const node = nodes.get(id), link = path.links[i-1];
        return <li key={i} className="space-y-1">
          {link && <div className="flex items-center gap-2 pl-2">
            <ArrowDown size={14} className="shrink-0" aria-hidden/>
            <code className="break-all">{link.left_on.join(" + ")} → {link.right_on.join(" + ")}</code>
          </div>}
          {node && <button type="button" className="w-full rounded bg-sky-500/10 px-2 py-1 text-left hover:bg-sky-500/20"
            title={tr("Filtrar por esta tabla","Filter by this table")} onClick={() => focus(node.label)}>
            <b className={accent}>{node.label}</b> · {node.workflow}{path.dates[i] && " · "+path.dates[i]}
          </button>}
        </li>;
      })}
    </ol>
    <p>{tr("Versiones","Versions")} {path.plans} · {tr("Flujos afectados","Affected workflows")} {path.impacts.length}</p>
    {!!path.impacts.length && <ul className="space-y-1">
      {path.impacts.map(flow => <li key={flow.id}>
        <Link className={accent+" underline"} target="_blank" rel="noopener" to={`/workflows/${flow.id}`}>{flow.name}</Link>
        {flow.indirect && tr(" · Dependencia indirecta"," · Indirect dependency")}
      </li>)}
    </ul>}
    {!!path.history?.length && <details>
      <summary className="cursor-pointer">{tr("Historial de cobertura","Coverage history")} · {path.history.length}</summary>
      <ul className="space-y-1 pt-1 tabular-nums">
        {path.history.map((h,i) => <li key={i} className="border-t border-line pt-1">
          {formatDate(h.updated_at,language)} · {decision(h.decision)} · {pct(h.coverage)} · {tr(`${h.matched} coincidencias`,`${h.matched} matched`)}
        </li>)}
      </ul>
    </details>}
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="btn-secondary" disabled={check.isPending}
        onClick={() => check.mutate({...scope,path_id:path.id})}>
        {check.isPending ? tr("Comprobando…","Checking…") : tr("Comprobar relación","Check relationship")}
      </button>
      {draft && scope.context !== "etl_join" && <button type="button" className="btn-secondary" disabled={check.isPending}
        onClick={() => load(draft)}>{tr("Analizar con estas fuentes","Analyze with these sources")}</button>}
    </div>
    {check.error && <p role="alert" className={alert}>{friendlyErrorMessage(check.error,
      tr("No se pudo comprobar la relación.","Could not check the relationship."))}</p>}
    {data && <div className="space-y-1" role="status">
      <p className={data.status === "blocked" ? alert : accent}>
        {data.status === "blocked" ? tr("Relación bloqueada","Relationship blocked") : data.status === "changed"
          ? tr("Cambios en las fuentes actuales","Changes in current sources") : tr("Relación vigente","Relationship is current")}
      </p>
      <p>{tr("Cobertura anterior y actual","Previous and current coverage")} · {pct(data.previous_coverage)} → {data.current_coverage == null ? "—" : pct(data.current_coverage)}</p>
      <Messages items={data.reasons}/>
    </div>}
  </article>;
}

export function GraphExplorer({scope,graph,load}: {scope:RequestScope; graph:Graph; load:Load}) {
  const tr = useTr();
  const [search,setSearch] = useState("");
  const [filter,setFilter] = useState("");
  const nodes = new Map(graph.nodes.map(node => [node.id,node]));
  const paths = matchingPaths(graph.paths,nodes,search).filter(path => filter === "changed" ?
    path.schema_changed : !filter || path.decision === filter);
  const affected = new Set(paths.flatMap(path => path.impacts.map(f => f.id)));
  return <>
    <Messages items={graph.notes}/>
    {!graph.paths.length ? <p role="status">{tr("Confirma o descarta una relación para verla en el grafo.",
      "Confirm or reject a relationship to see it in the graph.")}</p> : <>
      <label className="block">
        <span className="label">{tr("Buscar en el grafo","Search the graph")}</span>
        <input type="search" className="input w-full" value={search} onChange={e => setSearch(e.target.value)}
          placeholder={tr("Tabla, llave, fecha o flujo","Table, key, date or workflow")}/>
      </label>
      <select className="input w-full" aria-label={tr("Filtrar relaciones","Filter relationships")} value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="">{tr("Todas las relaciones","All relationships")}</option>
        <option value="confirmed">{tr("Confirmadas","Confirmed")}</option>
        <option value="rejected">{tr("Descartadas","Rejected")}</option>
        <option value="changed">{tr("Con cambios de esquema","Schema changes")}</option>
      </select>
      <p role="status">{tr("Relaciones","Relationships")} {paths.length} · {tr("Flujos afectados","Affected workflows")} {affected.size}</p>
      <div className="max-h-[30rem] space-y-2 overflow-y-auto overscroll-contain pr-1">
        {paths.map(path => <LearnedPath key={path.id} path={path} nodes={nodes} scope={scope} load={load} focus={setSearch}/>)}
      </div>
    </>}
  </>;
}

export function NexoGraph({scope,load}: {scope:RequestScope; load:Load}) {
  const tr = useTr();
  const graph = useMutation({gcTime:0,mutationFn:nexo.graph});
  const open = !graph.isIdle;
  return <div className={open ? card : ""}>
    <button type="button" className="btn-secondary" aria-expanded={open} onClick={() => open ? graph.reset() : graph.mutate(scope)}>
      <Network size={14} aria-hidden/>{open ? tr("Cerrar grafo","Close graph") : tr("Explorar mi grafo","Explore my graph")}
    </button>
    {graph.isPending && <p role="status">{tr("Consultando relaciones…","Loading relationships…")}</p>}
    {graph.error && <p role="alert" className={alert}>{friendlyErrorMessage(graph.error,
      tr("No se pudo abrir tu grafo.","Could not open your graph."))}</p>}
    {graph.data && <GraphExplorer scope={scope} graph={graph.data} load={next => {graph.reset(); load(next);}}/>}
  </div>;
}
