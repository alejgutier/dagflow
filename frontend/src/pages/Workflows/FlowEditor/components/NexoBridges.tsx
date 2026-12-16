import { useTr } from "../../../../lib/i18n";
import { sourceKey, validationError, type Bridges, type Source, type Tables } from "../../../../lib/nexo";
import { accent, alert, card, heading } from "./NexoInputs";
import { Messages } from "./NexoReport";

export function BridgeSuggestions({result, draft, items, evaluate}: {
  result: Bridges; draft: Tables; items: Source[]; evaluate: (next:Tables) => void;
}) {
  const tr = useTr();
  return <section className={card}>
    <h4 className={heading}>{tr("Puentes de mi memoria","Bridges from my memory")}</h4>
    {!result.paths.length && <p role="status">{tr("No se encontraron puentes para estas dos fuentes.",
      "No bridges found for these two sources.")}</p>}
    <Messages items={result.notes}/>
    {!!result.paths.length && <p>{tr(
      "Al probar un puente, Nexo añade las fuentes intermedias al borrador y vuelve a medir la ruta. Podrás regresar a las dos fuentes originales.",
      "Testing a bridge adds intermediate sources to the draft and measures the path again. You can return to the two original sources.")}</p>}
    {result.paths.map(({labels,links,sources,keys,dates},i) => {
      const next = {sources,keys,dates};
      const matches = sources.length > 2 && sourceKey(sources[0]) === sourceKey(draft.sources[0]) &&
        sourceKey(sources[sources.length-1]) === sourceKey(draft.sources[1]);
      const issue = matches ? validationError(next,items,tr) :
        tr("Cambió el origen o el destino. Repite la búsqueda.","The base or destination changed. Search again.");
      return <article key={i} className="space-y-1.5 border-t border-line pt-2">
        <p className={"break-words "+accent}>{labels.join(" → ")}</p>
        {links.map((link,j) => <p key={j} className="break-all font-mono">
          {link.left_on.map(k => "t"+(j+1)+"."+k).join(" + ")} → {link.right_on.map(k => "t"+(j+2)+"."+k).join(" + ")}
        </p>)}
        {dates.some(Boolean) && <p>{tr("Fechas por fuente","Source dates")} · {dates.map(
          d => d || tr("Estática","Static")).join(" → ")}</p>}
        {issue && <p className={alert}>{issue} {tr("Actualiza las fuentes antes de volver a intentarlo.",
          "Refresh the sources and try again.")}</p>}
        <button type="button" className="btn-secondary" disabled={!!issue} onClick={() => evaluate(next)}>
          {tr(`Probar puente ${i+1}`,`Test bridge ${i+1}`)}
        </button>
      </article>;
    })}
  </section>;
}
