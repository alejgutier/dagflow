import { useId } from "react";
import { useTr } from "../../../../lib/i18n";
import { canSelect, type Report, type Scenario, type Stress } from "../../../../lib/paradox";
import { alert, card, heading } from "./ParadoxInputs";

const success = "font-medium text-teal-700 dark:text-teal-300";
const num = (n:number | null, digits = 4) => n == null ? "—" : String(Number(n.toFixed(digits)));
const delta = (n:number | null) => n === null ? "—" : (n > 0 ? "+" : "") + num(n);

function Measurements({label, points}: {
  label:string; points: (Scenario["history"][number] | Stress["probes"][number])[];
}) {
  const tr = useTr();
  const probes = points.length > 0 && "level" in points[0];
  return <div className="overflow-x-auto">
    <table className="w-full whitespace-nowrap text-right tabular-nums" aria-label={label}>
      <thead><tr>
        <th className="text-left">{probes ? tr("Nivel","Level") : tr("Corte","Cutoff")}</th>
        <th>{tr("Filas","Rows")}</th><th>{tr("Nulos","Nulls")}</th><th>AUC</th><th>Bytes</th>
        {probes && <th>{tr("Pasa","Pass")}</th>}
      </tr></thead>
      <tbody>{points.map(p => <tr key={"level" in p ? p.level : p.cutoff} className="border-t border-line">
        <th className="py-1 text-left font-normal">{"level" in p ? p.level : p.cutoff}</th>
        <td>{p.rows}</td><td>{num(p.null_pct, 2)}%</td><td>{num(p.auc)}</td><td>{p.bytes}</td>
        {"passed" in p && <td className={p.passed ? success : alert}>{p.passed ? tr("Sí","Yes") : tr("No","No")}</td>}
      </tr>)}</tbody>
    </table>
  </div>;
}

function Reasons({items}: {items:string[]}) {
  return items.length ? <ul className={alert}>
    {items.map((item, i) => <li key={i}>{item}</li>)}
  </ul> : null;
}

export function StressReport({tests, selected}: {tests:Stress[]; selected:string}) {
  const tr = useTr();
  const kinds:Record<string,string> = {
    nulls:tr("Nulos añadidos","Added nulls"), delay:tr("Retraso adicional","Extra delay"),
    volume:tr("Volumen proyectado","Projected volume"), drift:tr("Inversión de valores","Reordered values"),
  };
  if (!tests.length) return null;
  return <section className={card}>
    <h4 className={heading}>{tr("Límites observados","Observed limits")} · {selected}</h4>
    <p>{tr("Se altera una condición a la vez en el último corte. Abre cada prueba para ver los niveles simulados.",
      "One condition changes at a time on the latest cutoff. Open each test to see the simulated levels.")}</p>
    {tests.map(t => {
      const unit = t.unit === "días" ? tr(" días"," days") : t.unit;
      const label = kinds[t.kind] ?? t.kind;
      return <details key={t.kind} className="space-y-1 border-t border-line pt-2">
        <summary className="cursor-pointer">
          <span className={heading}>{label}</span>
          <span className={t.first_failure === null ? success : alert}>
            {t.first_failure === null ? tr(" · Sin fallo observado"," · No failure observed")
              : tr(" · Primer fallo en "," · First failure at ") + t.first_failure + unit}
          </span>
          {t.previous_pass !== null && <span>{tr(" · Pasa en "," · Passes at ")}{t.previous_pass}{unit}</span>}
          <span aria-hidden className="mt-1 flex h-1.5 gap-0.5">
            {t.probes.map(p => <span key={p.level} className={"flex-1 rounded-sm " + (p.passed ? "bg-teal-600" : "bg-rose-500")} />)}
          </span>
        </summary>
        <p>{t.note}</p>
        <Reasons items={t.reasons} />
        <Measurements label={label} points={t.probes} />
      </details>;
    })}
  </section>;
}

type Pick = {selected:string; choose?:(id:string) => void};
function ResultRow({row, recommended, group, selected, choose, guided}: Pick & {
  row:Scenario; recommended:boolean; group:string; guided:boolean;
}) {
  const tr = useTr();
  const {variant:v, delta:d, coverage} = row;
  const active = selected === v.id;
  const allowed = canSelect(row);
  const rules = {keep:tr("Conservar nulos","Keep nulls"), median:tr("Mediana","Median"),
    zero:tr("Rellenar con cero","Fill with zero"), drop:tr("Quitar nulos","Drop nulls")};
  const settings = [
    v.days ? tr(`${v.days} días`,`${v.days} days`) : tr("Todo el historial","All history"), rules[v.impute],
    v.lag || !guided ? tr(`Retraso +${v.lag} días`,`Delay +${v.lag} days`) : "",
  ].filter(Boolean).join(" · ");
  const metrics = [
    [tr("Filas","Rows"),row.rows], [tr("Nulos","Nulls"),num(row.null_pct,2)+"%"],
    ["AUC",num(row.auc)], [tr("Estabilidad","Stability"),row.history.length > 1 ? num(row.stability) : "—"],
  ];
  return <article className={"min-w-0 space-y-1 rounded-md border p-2 " +
    (active ? "border-teal-600 bg-teal-500/5" : "border-line bg-bg-base")}>
    <div className="flex flex-wrap items-center gap-x-2">
      <label className={"flex items-center gap-1.5 " + heading}>
        {choose && <input type="radio" name={group} disabled={!allowed} checked={active}
          aria-label={tr(`Elegir ${v.id}`,`Choose ${v.id}`)} onChange={() => choose(v.id)} />}
        {v.id === "original" ? tr("Original","Original") : guided ? settings : v.id}
      </label>
      {active && <span className={success}>{tr("Elegido","Selected")}</span>}
      {recommended && <span className={success}>{tr("Recomendado","Recommended")}</span>}
      {row.pareto && !guided && <span>{tr("Frontera de Pareto","Pareto frontier")}</span>}
      {!allowed && <span className={alert}>{tr("No viable","Infeasible")}</span>}
    </div>
    {(!guided || v.id === "original" || v.exclude) && <p className="break-words">
      {(!guided || v.id === "original") && settings}
      {v.exclude && <span>{tr(" · Excluye "," · Exclude ")}{v.exclude.column} = «{v.exclude.value}»</span>}
    </p>}
    <dl className="grid grid-cols-4 gap-1 tabular-nums">
      {metrics.map(([name,value]) => <div key={name}><dt>{name}</dt><dd className={heading}>{value}</dd></div>)}
    </dl>
    {guided && d && v.id !== "original" && <p className="tabular-nums">
      {tr("Frente al original","Compared to original")} · {delta(d.rows)} {tr("filas","rows")} · {delta(d.null_pct)} {tr("pp de nulos","pp missing")}
    </p>}
    {coverage && <div className="border-t border-line pt-1 tabular-nums">
      {coverage.composition_only && <p className="rounded bg-amber-500/10 px-1.5 py-1 font-semibold text-amber-800 dark:text-amber-200">
        {tr("El AUC mejora solo por excluir filas.", "AUC improves solely because rows were excluded.")}
      </p>}
      <p><strong>{tr("AUC en pares comunes", "AUC on shared pairs")} {num(coverage.common_auc)}</strong>
        {tr(` · ${coverage.common_pairs} de ${coverage.original_pairs} pares originales`,
          ` · ${coverage.common_pairs} of ${coverage.original_pairs} original pairs`)}</p>
      <p>{tr(`Retirados ${coverage.removed_pairs} · Añadidos por imputación ${coverage.added_pairs}`,
        `Removed ${coverage.removed_pairs} · Added by imputation ${coverage.added_pairs}`)}</p>
    </div>}
    <Reasons items={row.reasons} />
    <details className="space-y-1">
      <summary className="cursor-pointer">{tr("Ver cortes y coste","View cutoffs and cost")} · {row.bytes} B · {row.ms} ms</summary>
      {!guided && d && v.id !== "original" && <p className="tabular-nums">{tr("Frente al original","Compared to original")} · {delta(d.rows)}
        {tr(" filas · "," rows · ")}{delta(d.null_pct)} pp · AUC {delta(d.auc)} · {delta(d.bytes)} B</p>}
      {row.observed_rows !== undefined && <p>{tr("Valores observados","Observed values")} {row.observed_rows}
        {row.auc !== null && row.auc_rows !== undefined && <span>{tr(" · Pares AUC "," · AUC pairs ")}{row.auc_rows}</span>}</p>}
      <Measurements label={v.id} points={row.history} />
    </details>
  </article>;
}

export function Comparison({report, selected, choose, guided=false}: Pick & {report:Report; guided?:boolean}) {
  const tr = useTr();
  const group = useId();
  const quality = report.quality;
  const count = report.scenarios.filter(canSelect).length;
  return <section className={card}>
    <h4 className={heading}>{tr("Comparación al corte","Comparison at cutoff")} · {report.cutoffs.at(-1)}</h4>
    <p role="status">{tr(`${count} de ${report.scenarios.length} escenarios viables en todos los cortes.`,
      `${count} of ${report.scenarios.length} scenarios pass every cutoff.`)}
      {!guided && report.recommended && <strong className={success}>{tr(" Recomendado"," Recommended")} · {report.recommended}</strong>}</p>
    {quality && <p>{tr(`${quality.input_rows} filas de entrada · ${quality.future_rows} futuras · ${quality.late_rows} tardías`,
      `${quality.input_rows} input rows · ${quality.future_rows} future · ${quality.late_rows} late`)}</p>}
    <details>
      <summary className="cursor-pointer">{tr("Cómo se comparan los escenarios","How scenarios are compared")}</summary>
      <ul className="mt-1 list-disc space-y-1 pl-4">
        <li>{tr("La estabilidad es 1 menos la mayor variación de nulos, filas relativas o AUC. Requiere varios cortes.",
          "Stability is 1 minus the largest change in null rate, relative rows or AUC. It needs multiple cutoffs.")}</li>
        <li>{tr("En la frontera de Pareto, mejorar un criterio exige sacrificar otro entre las alternativas viables.",
          "On the Pareto frontier, improving one criterion requires sacrificing another among feasible alternatives.")}</li>
        {report.notes.map((note, i) => <li key={i}>{note}</li>)}
      </ul>
    </details>
    {choose && count > 0 && <p>{guided ? tr("Elige el escenario que quieres usar.","Choose the scenario you want to use.") :
      tr("Elige un escenario para fijar la versión.", "Select a scenario to pin a version.")}</p>}
    <div role="group" aria-label={tr("Escenarios","Scenarios")} tabIndex={0}
      className="max-h-[28rem] space-y-2 overflow-y-auto overscroll-contain pr-1">
      {report.scenarios.map(row => <ResultRow key={row.variant.id} row={row} group={group} selected={selected}
        choose={choose} guided={guided} recommended={row.variant.id === report.recommended} />)}
    </div>
  </section>;
}
