import{j as e,c as Os}from"./vendor-query-u0IFKnLZ.js";import{u as ce,T as p,ak as Et,z as Is,f as Ds}from"./index-lMhkmtYz.js";import{r as R}from"./vendor-react-BhRs3kRR.js";import{M as As}from"./Modal-DdnlZIjm.js";import{P as xt,N as us}from"./PreviewDataTable-DKv2z1DH.js";import{T as ze,o as Ie,t as as,Z as $s,aC as xs,G as Hs,g as gs,A as bs,Y as Qe,bJ as zs,bK as Vs,u as ns}from"./vendor-icons-C1-Xo8lj.js";import{P as T,Q as Gs,R as Us}from"./executionState--tU5BrHm.js";import"./nodeTypes-wTcnsUn-.js";import"./nodeReuse-C70VfX4q.js";import"./vendor-flow-D80vnAJQ.js";import"./status-B4srUb8j.js";const Ne={ok:{label:"Cumple",color:"bg-emerald-500"},warning:{label:"Advertencia",color:"bg-amber-500"},failed:{label:"Incumple",color:"bg-rose-500"},unavailable:{label:"Sin comparaci\xF3n",color:"bg-slate-400"},error:{label:"Error de consulta",color:"bg-red-700"},observed:{label:"Informativo",color:"bg-sky-500"}},rt=["ok","warning","failed","unavailable","error","observed"],kt=["error","failed","unavailable","warning"],K=t=>t==null?"\u2014":t.toLocaleString("es-CO",{maximumFractionDigits:2}),ot=t=>t.failed+t.warning+t.unavailable+t.error,hs=(t,a)=>a>0?Math.min(100,Math.max(0,100*t/a)):0;function rs(t,a){const s={Tabla:t.table,Control:t.control,Resultado:Ne[t.status].label};return a?.column&&a.column!=="\u2014"&&(s.Variable=a.column),a?.current_period&&(s["Per\xEDodo actual"]=a.current_period),s}function os(t,a){return t==="error"?a("Revisa conexi\xF3n, permisos o consulta de origen y vuelve a ejecutar; este control no se pudo evaluar.","Check the connection, permissions or source query and rerun; this check could not be assessed."):t==="failed"?a("Revisa el valor y el umbral; corrige el dato de origen o valida la regla antes de repetir la ejecuci\xF3n.","Review the value and threshold; fix the source data or validate the rule before rerunning."):t==="unavailable"?a("Completa el corte de referencia y vuelve a ejecutar para poder comparar.","Provide the reference period and rerun to enable comparison."):a("Revisa la variaci\xF3n con el responsable de la tabla y corrige el origen o la regla si corresponde.","Review the change with the table owner and fix the source or rule if appropriate.")}function it(t){return t&&/^\d{6}$/.test(t)&&Number(t.slice(4))>=1&&Number(t.slice(4))<=12?new Intl.DateTimeFormat("es-CO",{month:"short",year:"numeric",timeZone:"UTC"}).format(new Date(`${t.slice(0,4)}-${t.slice(4)}-01T12:00:00Z`)):t||"\u2014"}function jt({counts:t,keys:a,total:s,height:n="h-2"}){return e.jsx("div",{className:`flex overflow-hidden rounded-full bg-bg-hover ${n}`,"aria-hidden":"true",children:s>0&&a.map(r=>t[r]>0&&e.jsx("span",{className:Ne[r].color,style:{width:`${hs(t[r],s)}%`}},r))})}function Ws({report:t,onInspect:a}){const s=ce(),[n,r]=R.useState(""),[o,c]=R.useState(""),[d,u]=R.useState(!1),[b,x]=R.useState(!1),[M,C]=R.useState(!1),{summary:k}=t,L=k.pass_rate==null?null:Math.max(0,Math.min(100,k.pass_rate)),h=[...t.tables].filter(l=>!n||l.table===n).sort((l,j)=>ot(j.counts)-ot(l.counts)),i=[...t.controls??[]].filter(l=>l.issues>0).sort((l,j)=>j.issues-l.issues||l.control.localeCompare(j.control)),S=new Map;t.findings.forEach(l=>{const j=`${l.status}\0${l.control}\0${l.table}`;S.has(j)||S.set(j,{status:l.status,control:l.control,table:l.table,count:0,column_count:0,examples:[]});const g=S.get(j);g.count+=1,g.examples.push(l),g.column_count=new Set(g.examples.map(Z=>Z.column)).size});const v=t.hotspots??[...S.values()],P=Array.isArray(t.hotspots),f=v.filter(l=>(!n||l.table===n)&&(!o||l.status===o)),N=n||t.tables[0]?.table,I=(t.periods??[]).filter(l=>l.table===N).sort((l,j)=>l.period.localeCompare(j.period)),E=k.issue_count>0,w=kt.find(l=>k.counts[l]>0),A=k.table_count===0?s("Sin tablas evaluadas","No tables assessed"):k.assessed===0&&k.issue_count===0?s("Sin controles con umbral evaluables","No assessable threshold checks"):k.tables_with_issues===0?s("Sin incidencias en las tablas evaluadas","No issues in assessed tables"):`${K(k.tables_with_issues)} ${k.tables_with_issues===1?s("tabla requiere revisi\xF3n","table needs review"):s("tablas requieren revisi\xF3n","tables need review")}`;return e.jsxs("section",{className:"mx-auto max-w-[1220px] space-y-3","aria-label":s("Informe de calidad de datos","Data quality report"),children:[e.jsxs("header",{className:`rounded-xl border px-4 py-3 ${E?"border-amber-500/35 bg-amber-500/5":"border-emerald-500/30 bg-emerald-500/5"}`,children:[e.jsxs("div",{className:"flex flex-wrap items-start justify-between gap-3",children:[e.jsxs("div",{className:"flex items-start gap-3",children:[E?e.jsx(ze,{className:"mt-0.5 h-5 w-5 shrink-0 text-amber-500"}):e.jsx(Ie,{className:"mt-0.5 h-5 w-5 shrink-0 text-emerald-500"}),e.jsxs("div",{children:[e.jsx("p",{className:"text-[10px] font-bold uppercase tracking-widest text-ink-muted",children:s("Resultado de calidad","Quality result")}),e.jsx("h2",{className:"mt-0.5 text-lg font-bold text-ink-primary",children:A}),e.jsxs("p",{className:"text-xs text-ink-secondary",children:[K(k.issue_count)," ",s("hallazgos de","findings out of")," ",K(k.total)," ",s("controles ejecutados","checks run")]})]})]}),e.jsxs("time",{className:"text-[11px] text-ink-muted",dateTime:t.generated_at,children:[new Date(t.generated_at).toLocaleString("es-CO",{timeZone:"America/Bogota",dateStyle:"short",timeStyle:"short"}),s(" \xB7 Bogot\xE1"," \xB7 Bogota")]})]}),e.jsx("div",{className:"mt-3 flex flex-wrap gap-1.5 pl-8",children:kt.filter(l=>k.counts[l]>0).map(l=>e.jsxs("button",{type:"button","aria-pressed":o===l,onClick:()=>{c(o===l?"":l),C(!1)},className:`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-[11px] text-ink-secondary hover:border-brand-500/50 ${o===l?"border-brand-500/60 bg-brand-500/10":"border-line bg-bg-panel"}`,children:[e.jsx("span",{className:`h-2 w-2 rounded-full ${Ne[l].color}`}),e.jsx("strong",{className:"tabular-nums text-ink-primary",children:K(k.counts[l])})," ",Ne[l].label]},l))})]}),e.jsxs("section",{className:"rounded-xl border border-line bg-bg-panel p-3","aria-label":s("Prioridades de gesti\xF3n","Management priorities"),children:[e.jsxs("div",{className:"flex flex-wrap items-start justify-between gap-2",children:[e.jsxs("div",{children:[e.jsx("h3",{className:"text-sm font-semibold text-ink-primary",children:s("Qu\xE9 atender primero","What to address first")}),e.jsx("p",{className:"mt-0.5 text-xs text-ink-secondary",children:w?os(w,s):s("Los controles evaluados no requieren correcci\xF3n. Revisa la cobertura antes de cerrar el an\xE1lisis.","Assessed checks need no correction. Review coverage before closing the analysis.")})]}),a&&e.jsxs("button",{type:"button",className:"btn-secondary h-8 shrink-0 px-2.5 text-xs",onClick:()=>a({}),children:[s("Ver todos los resultados","View all results"),e.jsx(as,{className:"h-3.5 w-3.5"})]})]}),e.jsxs("div",{className:"mt-3 flex flex-wrap items-center justify-between gap-2",children:[e.jsx("p",{className:"min-w-[180px] flex-1 text-[11px] text-ink-muted",children:P?s("Agrupado por tabla, control y resultado; cifras de toda la ejecuci\xF3n.","Grouped by table, check and result; full-run counts."):s("Agrupado por tabla, control y resultado; cifras de la muestra. Actualiza el informe para ver el total.","Grouped by table, check and result; sample counts. Refresh the report for full counts.")}),e.jsxs("div",{className:"flex shrink-0 flex-wrap gap-2 sm:flex-nowrap",children:[e.jsxs("select",{className:"input h-8 max-w-[220px] text-xs","aria-label":s("Filtrar tabla prioritaria","Filter priority table"),value:n,onChange:l=>{r(l.target.value),C(!1)},children:[e.jsx("option",{value:"",children:s("Todas las tablas","All tables")}),t.tables.map(l=>e.jsx("option",{value:l.table,children:l.table},l.table))]}),e.jsxs("select",{className:"input h-8 max-w-[180px] text-xs","aria-label":s("Filtrar resultado prioritario","Filter priority result"),value:o,onChange:l=>{c(l.target.value),C(!1)},children:[e.jsx("option",{value:"",children:s("Todas las prioridades","All priorities")}),kt.map(l=>e.jsx("option",{value:l,children:Ne[l].label},l))]})]})]}),e.jsxs("div",{className:`mt-2 space-y-2 ${M?"max-h-[540px] overflow-y-auto pr-1":""}`,children:[(M?f:f.slice(0,4)).map(l=>e.jsxs("article",{className:"rounded-lg border border-line bg-bg-hover/35 px-3 py-2.5",children:[e.jsxs("div",{className:"flex flex-wrap items-center gap-x-3 gap-y-1",children:[e.jsx("span",{className:`h-2.5 w-2.5 shrink-0 rounded-full ${Ne[l.status].color}`}),e.jsxs("span",{className:"min-w-0 flex-1 text-xs font-semibold text-ink-primary",children:[e.jsx("span",{className:"break-all",children:l.control}),e.jsx("span",{className:"ml-2 font-normal text-ink-muted",children:l.table})]}),e.jsxs("span",{className:"rounded-full bg-bg-panel px-2 py-0.5 text-[11px] font-semibold tabular-nums text-ink-secondary",children:[K(l.count)," ",l.count===1?s("evaluaci\xF3n","assessment"):s("evaluaciones","assessments")]}),e.jsx("span",{className:"text-[11px] font-semibold text-ink-secondary",children:Ne[l.status].label})]}),e.jsxs("div",{className:"mt-1.5 flex flex-wrap items-center gap-3 pl-5",children:[e.jsxs("span",{className:"text-[11px] text-ink-muted",children:[K(l.column_count)," ",l.column_count===1?s("variable con hallazgo","variable with a finding"):s("variables con hallazgos","variables with findings")]}),a&&e.jsxs("button",{type:"button",className:"inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline dark:text-brand-300",onClick:()=>a(rs(l)),children:[s("Investigar resultados","Investigate results"),e.jsx(as,{className:"h-3 w-3"})]}),l.examples.length>0&&e.jsxs("details",{className:"group w-full text-xs text-ink-secondary",children:[e.jsxs("summary",{className:"inline-flex cursor-pointer items-center gap-1 font-medium text-ink-primary",children:[s("Ver evidencia","View evidence"),e.jsx($s,{className:"h-3.5 w-3.5 transition-transform group-open:rotate-180"})]}),e.jsx("p",{className:"mt-1 text-[11px]",children:os(l.status,s)}),e.jsx("div",{className:"mt-2 space-y-1 border-t border-line pt-2",children:l.examples.map((j,g)=>e.jsxs("div",{className:"rounded-md bg-bg-panel/70 px-2 py-1.5",children:[e.jsxs("div",{className:"flex flex-wrap justify-between gap-x-3",children:[e.jsx("strong",{className:"break-all text-ink-primary",children:j.column&&j.column!=="\u2014"?j.column:s("Toda la tabla","Whole table")}),e.jsxs("span",{className:"tabular-nums",children:[K(j.reference_value)," \u2192 ",K(j.current_value),t.range_mode?` \xB7 ${it(j.current_period??null)}`:""]})]}),e.jsx("p",{className:"mt-0.5",children:j.explanation}),a&&e.jsx("button",{type:"button",className:"mt-1 text-[11px] font-semibold text-brand-600 hover:underline dark:text-brand-300",onClick:()=>a(rs(l,j)),children:s("Ver este caso en Resultados","View this case in Results")})]},`${j.column}-${j.current_period}-${g}`))}),l.count>l.examples.length&&e.jsx("p",{className:"mt-1 text-[11px] text-ink-muted",children:s(`Se muestran ${l.examples.length} ejemplos; investiga las ${K(l.count)} evaluaciones en Resultados.`,`${l.examples.length} examples shown; inspect all ${K(l.count)} assessments in Results.`)})]})]})]},`${l.status}-${l.control}-${l.table}`)),!f.length&&e.jsx("p",{className:"rounded-lg border border-dashed border-line p-3 text-xs text-ink-secondary",children:E?s("No hay casos con estos filtros.","No cases match these filters."):s("No se detectaron incidencias.","No issues detected.")})]}),f.length>4&&e.jsx("button",{type:"button",className:"mt-2 text-xs font-semibold text-brand-600 dark:text-brand-300",onClick:()=>C(!M),children:M?s("Mostrar menos","Show less"):`${s("Ver","View")} ${f.length} ${s("grupos prioritarios","priority groups")}`}),(t.hotspots_total??0)>v.length&&e.jsx("p",{className:"mt-2 text-[11px] text-ink-muted",children:s(`Se muestran ${v.length} de ${t.hotspots_total} grupos priorizados. \xABResultados\xBB permite investigar todos los controles.`,`Showing ${v.length} of ${t.hotspots_total} prioritized groups. Results contains all checks.`)})]}),e.jsxs("div",{className:"grid gap-3 lg:grid-cols-[minmax(0,1.5fr)_minmax(280px,1fr)]",children:[e.jsxs("section",{className:"rounded-xl border border-line bg-bg-panel p-4","aria-label":s("Controles con umbral","Threshold checks"),children:[e.jsxs("div",{className:"flex flex-wrap items-end justify-between gap-2",children:[e.jsxs("div",{children:[e.jsx("h3",{className:"text-sm font-semibold text-ink-primary",children:s("Controles con umbral","Threshold checks")}),e.jsxs("p",{className:"text-xs text-ink-muted",children:[K(k.assessed)," ",s("evaluables","assessable")]})]}),e.jsxs("div",{className:"text-right",children:[e.jsx("strong",{className:"text-xl tabular-nums text-ink-primary",children:L==null?s("No evaluable","Not assessable"):`${K(L)} %`}),e.jsx("p",{className:"text-[11px] text-ink-muted",children:s("cumplen","pass")})]})]}),e.jsx("div",{className:"mt-3",children:e.jsx(jt,{counts:k.counts,keys:["ok","warning","failed"],total:k.assessed,height:"h-3"})}),e.jsx("div",{className:"mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-secondary",children:["ok","warning","failed"].map(l=>e.jsxs("span",{className:"inline-flex items-center gap-1.5",children:[e.jsx("span",{className:`h-2 w-2 rounded-full ${Ne[l].color}`}),K(k.counts[l])," ",Ne[l].label]},l))}),e.jsxs("p",{className:"mt-2 text-[11px] text-ink-muted",children:[K(k.counts.ok)," ",s("de","of")," ",K(k.assessed)," ",s("controles con umbral cumplen","threshold checks pass")]})]}),e.jsxs("section",{className:"rounded-xl border border-line bg-bg-panel p-4","aria-label":s("Cobertura","Coverage"),children:[e.jsx("h3",{className:"text-sm font-semibold text-ink-primary",children:s("Cobertura","Coverage")}),e.jsx("p",{className:"text-xs text-ink-muted",children:s("Resultados fuera del porcentaje de cumplimiento","Results outside the compliance percentage")}),e.jsxs("div",{className:"mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs",children:[e.jsxs("div",{children:[e.jsx("strong",{className:"block text-lg tabular-nums text-ink-primary",children:K(k.total)}),e.jsx("span",{className:"text-ink-secondary",children:s("Controles totales","Total checks")})]}),e.jsxs("div",{children:[e.jsx("strong",{className:"block text-lg tabular-nums text-sky-500",children:K(k.counts.observed)}),e.jsx("span",{className:"text-ink-secondary",children:s("Informativos","Informational")})]}),e.jsxs("div",{children:[e.jsx("strong",{className:"block text-lg tabular-nums text-slate-400",children:K(k.counts.unavailable)}),e.jsx("span",{className:"text-ink-secondary",children:s("Sin comparaci\xF3n","Unavailable")})]}),e.jsxs("div",{children:[e.jsx("strong",{className:"block text-lg tabular-nums text-red-500",children:K(k.counts.error)}),e.jsx("span",{className:"text-ink-secondary",children:s("Errores de consulta","Query errors")})]})]})]})]}),e.jsxs("details",{className:"rounded-xl border border-line bg-bg-panel p-3","aria-label":s("Focos de revisi\xF3n","Review focus"),children:[e.jsxs("summary",{className:"cursor-pointer text-sm font-semibold text-ink-primary",children:[s("D\xF3nde se concentran los hallazgos","Where findings are concentrated")," ",e.jsx("span",{className:"ml-1 text-xs font-normal text-ink-muted",children:s("\xB7 ver desglose por tabla y control","\xB7 view breakdown by table and check")})]}),e.jsxs("div",{className:"mt-3",children:[e.jsxs("div",{children:[e.jsxs("div",{className:"mb-2 flex flex-wrap items-center justify-between gap-2",children:[e.jsxs("h4",{className:"flex items-center gap-2 text-xs font-semibold text-ink-secondary",children:[e.jsx(xs,{className:"h-3.5 w-3.5"}),s("Tablas","Tables")]}),e.jsxs("select",{className:"input h-8 max-w-full text-xs sm:max-w-[220px]","aria-label":s("Tabla del informe","Report table"),value:n,onChange:l=>{r(l.target.value),u(!1),C(!1)},children:[e.jsx("option",{value:"",children:s("Todas las tablas","All tables")}),t.tables.map(l=>e.jsx("option",{value:l.table,children:l.table},l.table))]})]}),e.jsxs("div",{className:"space-y-1.5",children:[(d?h:h.slice(0,3)).map(l=>{const j=rt.reduce((g,Z)=>g+l.counts[Z],0);return e.jsxs("button",{type:"button",className:"w-full rounded-lg border border-line bg-bg-hover/40 px-3 py-2 text-left hover:bg-bg-hover",onClick:()=>{r(n===l.table?"":l.table),C(!1)},children:[e.jsxs("div",{className:"flex items-center justify-between gap-2",children:[e.jsx("strong",{className:"min-w-0 truncate text-xs text-ink-primary",title:l.table,children:l.table}),e.jsxs("span",{className:"shrink-0 text-xs font-bold tabular-nums text-amber-500",children:[K(ot(l.counts))," ",s("por revisar","to review")]})]}),e.jsx("div",{className:"mt-1.5",children:e.jsx(jt,{counts:l.counts,keys:rt,total:j})}),e.jsxs("div",{className:"mt-1.5 flex flex-wrap justify-between gap-x-3 text-[11px] text-ink-muted",children:[e.jsxs("span",{children:[it(l.reference_period)," \u2192 ",it(l.current_period)]}),e.jsxs("span",{children:[s("Registros: referencia \u2192 actual","Records: reference \u2192 current")," \xB7 ",K(l.reference_rows)," \u2192 ",K(l.current_rows)]})]})]},l.table)}),!h.length&&e.jsx("p",{className:"rounded-lg border border-dashed border-line p-3 text-xs text-ink-muted",children:s("No hay tablas para mostrar","No tables to show")})]}),h.length>3&&e.jsx("button",{type:"button",className:"mt-2 text-xs font-semibold text-brand-600 dark:text-brand-300",onClick:()=>u(!d),children:d?s("Mostrar menos","Show less"):`${s("Ver las","View all")} ${h.length} ${s("tablas","tables")}`})]}),e.jsxs("div",{className:"mt-3 border-t border-line pt-3",children:[e.jsxs("div",{className:"mb-2 flex flex-wrap items-baseline justify-between gap-1",children:[e.jsx("h4",{className:"text-xs font-semibold text-ink-secondary",children:s("Controles","Checks")}),e.jsx("p",{className:"text-[11px] text-ink-muted",children:s("Conteos de toda la ejecuci\xF3n, no solo de la muestra","Counts from the full run, not only the sample")})]}),i.length?e.jsx("div",{className:"grid gap-2 sm:grid-cols-2 xl:grid-cols-4",children:(b?i:i.slice(0,4)).map(l=>e.jsxs("div",{className:"rounded-lg border border-line bg-bg-hover/40 px-3 py-2",children:[e.jsxs("div",{className:"flex justify-between gap-2 text-xs",children:[e.jsx("span",{className:"min-w-0 truncate font-medium text-ink-primary",title:l.control,children:l.control}),e.jsxs("span",{className:"shrink-0 tabular-nums text-ink-secondary",children:[K(l.issues)," / ",K(l.total)]})]}),e.jsx("div",{className:"mt-1.5 h-1.5 overflow-hidden rounded-full bg-bg-hover",children:e.jsx("div",{className:"h-full rounded-full bg-amber-500",style:{width:`${hs(l.issues,l.total)}%`}})})]},l.control))}):e.jsx("p",{className:"rounded-lg border border-dashed border-line p-3 text-xs text-ink-muted",children:E?s("El resumen por control no est\xE1 disponible; revisa los casos prioritarios.","Check summary unavailable; review priority cases."):s("Ning\xFAn control requiere revisi\xF3n.","No checks need review.")}),i.length>4&&e.jsx("button",{type:"button",className:"mt-2 text-xs font-semibold text-brand-600 dark:text-brand-300",onClick:()=>x(!b),children:b?s("Mostrar menos","Show less"):`${s("Ver","View")} ${i.length} ${s("controles","checks")}`})]})]})]}),t.range_mode&&e.jsxs("section",{className:"rounded-xl border border-line bg-bg-panel p-3","aria-label":s("Evoluci\xF3n por per\xEDodo","Evolution over time"),children:[e.jsxs("div",{className:"mb-2 flex items-center justify-between gap-2",children:[e.jsx("h3",{className:"text-sm font-semibold text-ink-primary",children:s("Evoluci\xF3n por per\xEDodo","Evolution over time")}),e.jsx("span",{className:"max-w-[50%] truncate text-[11px] text-ink-muted",title:N,children:N})]}),e.jsx("div",{className:"flex gap-2 overflow-x-auto pb-1",children:I.map(l=>{const j=rt.reduce((g,Z)=>g+l.counts[Z],0);return e.jsxs("div",{className:"min-w-[125px] flex-1 rounded-lg border border-line bg-bg-hover/40 p-2",children:[e.jsx("p",{className:"text-xs font-semibold text-ink-primary",children:it(l.period)}),e.jsx("p",{className:"text-[11px] text-ink-muted",children:l.rows==null?s("Sin datos evaluados","No assessed data"):`${K(l.rows)} ${s("registros","records")}`}),e.jsx("div",{className:"mt-2",children:e.jsx(jt,{counts:l.counts,keys:rt,total:j,height:"h-2.5"})}),e.jsxs("p",{className:"mt-1 text-[11px] tabular-nums text-ink-secondary",children:[K(ot(l.counts))," ",s("por revisar","to review")]})]},l.period)})}),e.jsxs("details",{className:"mt-1 text-[11px] text-ink-muted",children:[e.jsx("summary",{className:"cursor-pointer",children:s("C\xF3mo leer la evoluci\xF3n","How to read the trend")}),e.jsx("p",{className:"mt-1",children:s("Cada barra resume el resultado de los controles de un corte; no representa el volumen de registros. El primero es l\xEDnea base. Si falta un per\xEDodo, el siguiente no se compara con un corte m\xE1s antiguo.","Each bar summarizes check results for one period, not row volume. The first is a baseline. After a missing period, comparison does not use an older period.")})]})]}),e.jsxs("details",{className:"rounded-lg border border-line px-3 py-2 text-xs text-ink-secondary",children:[e.jsx("summary",{className:"cursor-pointer font-semibold",children:s("C\xF3mo interpretar este informe","How to read this report")}),e.jsx("p",{className:"mt-2 leading-5",children:s("El porcentaje usa solo controles con umbral evaluables: cumplen, advertencia e incumple. Informativos, errores y controles sin comparaci\xF3n se muestran aparte y no equivalen a datos correctos. Los registros se cuentan una vez por tabla. Nulidad usa todos los registros; otros porcentajes usan valores no nulos. Este nodo resume controles agregados: para identificar filas individuales del origen hay que consultar la tabla fuente.","The percentage uses only assessable threshold checks: pass, warning and failed. Informational, error and unavailable results appear separately and do not mean correct data. Records are counted once per table. Null rate uses all records; other rates use non-null values. This node summarizes aggregate checks: inspect the source table to identify individual source rows.")})]})]})}function W(t){return typeof t=="object"&&t!==null&&!Array.isArray(t)}function X(t,a){const s=B(a);if(s!==null){const n=t.toLowerCase();return n.includes("rate")||n.includes("ratio")||n==="auc"||n==="gini"||n==="ks"||n==="precision"||n==="recall"||n==="f1_score"||n==="accuracy"?s.toFixed(4):Math.abs(s)>=1e3?s.toLocaleString("es-CO",{maximumFractionDigits:Number.isInteger(s)?0:2}):s.toFixed(Number.isInteger(s)?0:2)}return typeof a=="boolean"?a?"S\xED":"No":a==null||a===""?"NULL":String(a)}function qs(t,a,s){return Object.entries(t).map(([n,r])=>({[a]:n,[s]:r}))}function Se(t){return Array.isArray(t)?t.filter(W):[]}function Ks(t){const a=new Set;return t.forEach(s=>Object.keys(s).forEach(n=>a.add(n))),Array.from(a)}function Nt(t){return{columns:"Columnas",profile_columns:"Perfil por columna",missing_by_column:"Faltantes por columna",quality_trend:"Tendencia de calidad",period_trend:"Tendencia PSI",differences:"Diferencias por campo",differences_by_column:"Diferencias por columna",missing_records:"Registros faltantes",metrics_by_period:"M\xE9tricas por per\xEDodo",metrics_by_segment:"M\xE9tricas por segmento",metrics_by_segment_breakdown:"Desagregaci\xF3n por segmento",metrics_by_segment_cascade:"Cascada por segmento",metrics_by_period_segment:"M\xE9tricas por per\xEDodo y segmento",metrics_by_period_segment_breakdown:"Desagregaci\xF3n por per\xEDodo y segmento",metrics_by_period_segment_cascade:"Cascada por per\xEDodo y segmento"}[t]??t.replace(/_/g," ")}function Ys(t){if(!W(t))return[];const a=[],s=n=>{if(!Array.isArray(t[n])||!t[n].some(W))return;const r=Se(t[n]);r.length&&a.push({key:n,title:Nt(n),rows:r})};if(s("profile_columns"),s("missing_by_column"),s("quality_trend"),s("columns"),s("differences"),W(t.differences_by_column)){const n=qs(t.differences_by_column,"column","differences");n.length&&a.push({key:"differences_by_column",title:Nt("differences_by_column"),rows:n})}if(W(t.missing_records)){const n=Object.entries(t.missing_records).flatMap(([r,o])=>Array.isArray(o)?o.map(c=>({side:r,key:c})):[]);n.length&&a.push({key:"missing_records",title:Nt("missing_records"),rows:n})}return s("metrics_by_period"),s("metrics_by_segment_cascade"),s("metrics_by_segment_breakdown"),s("metrics_by_segment"),s("metrics_by_period_segment_cascade"),s("metrics_by_period_segment_breakdown"),s("metrics_by_period_segment"),a}function fs(t){return W(t.summary)&&(W(t.confusion_matrix)||Array.isArray(t.metrics_by_period)||Array.isArray(t.metrics_by_segment)||Array.isArray(t.metrics_by_period_segment))}function vs(t){return T(t)||"__empty_segment__"}function Qs(t){return T(t)||"Sin segmento"}function Zs(t){return Object.fromEntries(Object.entries(t).filter(([,a])=>!W(a)&&!Array.isArray(a)))}function Ce(t){const a=W(t.confusion_matrix)?t.confusion_matrix:{};return{...Zs(t),tp:a.tp,fp:a.fp,tn:a.tn,fn:a.fn}}function re(t){return Be(t)||"__empty_period__"}function Be(t){for(const a of Ve){const s=T(t[a]).trim();if(s)return s}return""}function ct(t){return!!Be(t)}function Js(t){const a=["group","period","periodo","fecha","date","rows","auc","gini","ks","precision","recall","f1_score","accuracy","positive_rate","negative_rate","engine","tp","fp","tn","fn"],s=new Set(t.flatMap(n=>Object.keys(n)));return[...a.filter(n=>s.has(n)&&!Ct.has(n)),...Array.from(s).filter(n=>!a.includes(n)&&!Ct.has(n)).sort((n,r)=>n.localeCompare(r))]}function B(t){if(typeof t=="number"&&Number.isFinite(t))return t;if(typeof t=="string"&&t.trim()){const a=Number(t);if(Number.isFinite(a))return a}return null}function Ye(t,a=1){const s=B(t);return s===null?"0%":`${Math.max(0,Math.min(100,s/a*100))}%`}function Xs(t,a){const s=B(a),n=t.toLowerCase();return s===null?"border-line bg-bg-hover/25":n==="auc"||n==="precision"||n==="recall"||n==="f1_score"||n==="accuracy"?s>=.8?"border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10":s>=.65?"border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10":"border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10":n==="gini"?s>=.6?"border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10":s>=.35?"border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10":"border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10":n==="ks"?s>=.45?"border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10":s>=.25?"border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10":"border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10":"border-line bg-bg-hover/25"}function ea(t){const a=B(t.auc),s=B(t.ks),n=a!==null,r=s!==null;return(n||r)&&(!n||a>=.8)&&(!r||s>=.35)?{label:"Modelo solido",detail:"Separaci\xF3n y capacidad de ranking en buen nivel.",className:"border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300",Icon:Ie}:n&&a>=.65||r&&s>=.25?{label:"Revisar calibracion",detail:"Hay se\xF1al \xFAtil, pero conviene revisar cortes, segmentos y estabilidad.",className:"border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300",Icon:ze}:{label:"Requiere atencion",detail:"Las metricas principales estan bajas para uso operativo.",className:"border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300",Icon:ze}}const Te={rows:"Registros",auc:"AUC",gini:"Gini",ks:"KS",precision:"Precisi\xF3n",recall:"Recall",f1_score:"F1",accuracy:"Accuracy",positive_rate:"Tasa positiva",negative_rate:"Tasa negativa",engine:"Motor"},St={auc:"Capacidad de separar buenos y malos.",gini:"Transformaci\xF3n del AUC para ranking.",ks:"M\xE1xima separaci\xF3n entre distribuciones.",precision:"Acierto entre casos predichos positivos.",recall:"Cobertura de positivos reales.",f1_score:"Balance entre precisi\xF3n y recall.",accuracy:"Acierto total del corte configurado.",positive_rate:"Proporcion marcada como positiva.",negative_rate:"Proporcion marcada como negativa."},Ze=["auc","gini","ks"],Lt=["rows","engine","precision","recall","f1_score","accuracy","positive_rate","negative_rate"],Me="__dagflow_segment_scope",mt="General",Ve=["period","periodo","fecha","date"],Ft=["tp","fp","tn","fn"],Ct=new Set(["group","confusion_matrix","decile","lift","gain"]);function Pe(t,a,s={}){const n=T(t.period_column).trim();return Se(a).map(r=>{const o=Be(r),c=n?T(r[n]).trim():"",d=s.fallbackToGroup?T(r.group).trim():"",u=o||c||d;return u?{...r,period:u}:r})}function ta(t){const a=W(t.confusion_matrix)?t.confusion_matrix:{},s=[t.rows,a.tp,a.fp,a.tn,a.fn].map(B);return s.some(n=>n===null)?"":s.map(n=>Math.round(n??0)).join(":")}function sa(t){if(!t.length)return"";const a=t.reduce((s,n)=>{const r=W(n.confusion_matrix)?n.confusion_matrix:{},o=[n.rows,r.tp,r.fp,r.tn,r.fn].map(B);return o.some(c=>c===null)?null:s?.map((c,d)=>c+(o[d]??0))??null},[0,0,0,0,0]);return a?a.map(s=>Math.round(s)).join(":"):""}function is(t,a,s,n,r){const o=Pe(t,a);if(!o.some(d=>!ct(d))||!s.length)return o;const c=new Map;return s.forEach(d=>{const u=Be(d);u&&c.set(u,[...c.get(u)??[],d])}),o.map(d=>{if(ct(d))return d;const u=ta(d);if(!u)return d;const x=(r==="cascade"?n.slice(0,_e(d)||n.length):[T(d.segment_column).trim()].filter(Boolean)).filter(C=>Object.prototype.hasOwnProperty.call(d,C));if(!x.length)return d;const M=Array.from(c.entries()).flatMap(([C,k])=>{const L=k.filter(h=>x.every(i=>le(h[i])===le(d[i])));return sa(L)===u?[C]:[]});return M.length===1?{...d,period:M[0]}:d})}function ws(t){const a=Pe(t,t.metrics_by_period,{fallbackToGroup:!0}),s=Pe(t,t.metrics_by_period_segment),n=ks(t,[...Se(t.metrics_by_segment),...Se(t.metrics_by_segment_cascade),...Se(t.metrics_by_segment_breakdown),...s]),r=is(t,t.metrics_by_period_segment_cascade,s,n,"cascade"),o=is(t,t.metrics_by_period_segment_breakdown,s,n,"breakdown");return{...t,metrics_by_period:a,metrics_by_period_segment:s,metrics_by_period_segment_cascade:r,metrics_by_period_segment_breakdown:o}}function ys(t){return[...t].sort((a,s)=>Be(a).localeCompare(Be(s),void 0,{numeric:!0,sensitivity:"base"}))}function aa(t,a){return Object.prototype.hasOwnProperty.call(t,a)&&t[a]!==null&&t[a]!==void 0&&t[a]!==""}function ls(t,a){return a.filter(s=>aa(t,s))}function ks(t,a){const s=Array.isArray(t.segment_columns)?t.segment_columns.map(o=>T(o).trim()).filter(Boolean):[];if(s.length)return Array.from(new Set(s));const n=new Set([...Ve,...Ze,...Lt,...Ft,"group","confusion_matrix","decile","bad_rate","lift","gain"]),r=a.flatMap(o=>Object.keys(o).filter(c=>!n.has(c)));return Array.from(new Set(r)).sort((o,c)=>o.localeCompare(c))}function Tt(t,a){return a.filter(s=>Object.prototype.hasOwnProperty.call(t,s)).map(s=>({column:s,value:T(t[s])||"NULL"}))}function pt(t,a){const s=Tt(t,a);return s.length?s.map(n=>`${n.column}: ${n.value}`).join(" \xB7 "):Qs(t.group)}function pe(t,a){return vs(t.group??pt(t,a))}function le(t){return vs(t)}function Oe(t){return T(t)||"NULL"}function Rt(t,a){return Object.fromEntries(a.map(s=>[s,le(t[s])]))}function ge(t,a,s){return s.every(n=>!a[n]||le(t[n])===a[n])}function js(t,a,s){return!a.length||!a.every(n=>s[n])?null:t.find(n=>ge(n,s,a))??null}function ds(t,a,s,n,r){const o=n.filter(d=>r[d]);if(!o.length)return null;if(o.length===1){const d=o[0];return s.find(u=>T(u.segment_column)===d&&le(u.segment_value)===r[d])??null}if(o.length===n.length)return js(t,n,r);const c=n.slice(0,o.length);return c.every((d,u)=>o[u]===d)?a.find(d=>_e(d)===o.length&&ge(d,r,c))??null:null}function na(t,a,s){const n=a.filter(o=>s[o]),r=t.find(o=>ge(o,s,n));return r?Rt(r,a):s}function ra(t,a,s,n){const r=a.slice(0,s),o=a[s],c=new Map;return t.filter(d=>ge(d,n,r)).forEach(d=>{const u=le(d[o]),b=c.get(u);c.set(u,{key:u,label:Oe(d[o]),count:(b?.count??0)+1})}),Array.from(c.values()).sort((d,u)=>d.label.localeCompare(u.label,void 0,{numeric:!0,sensitivity:"base"}))}function oa(t,a){return t.filter(s=>T(s.segment_column)===a).sort((s,n)=>Oe(s.segment_value).localeCompare(Oe(n.segment_value),void 0,{numeric:!0,sensitivity:"base"}))}function _e(t){const a=Number(t.segment_level);return Number.isFinite(a)&&a>0?Math.floor(a):0}function cs(t,a){const s=_e(t);return Object.fromEntries(a.slice(0,s).map(n=>[n,le(t[n])]))}function ms(t,a){let s=0;for(const n of a){if(!t[n])break;s+=1}return s}function ia(t,a,s,n){const r=n.slice(0,Math.max(0,a-1));return t.filter(o=>_e(o)===a).filter(o=>ge(o,s,r)).sort((o,c)=>Oe(o.segment_value).localeCompare(Oe(c.segment_value),void 0,{numeric:!0,sensitivity:"base"}))}function la(t,a){return t.map(s=>({...s,...Ve.some(n=>T(s[n]).trim())?{}:{period:mt},[Me]:pt(s,a)}))}function da(t,a){const s=new Set(t.flatMap(c=>Object.keys(c))),n=new Set([...Ct,...a]),r=t.some(c=>T(c[Me]).trim()),o=[...Ve,...r?[Me]:[],"segment_level","segment_column","segment_value","parent_group","rows",...Ze,"precision","recall","f1_score","accuracy","positive_rate","negative_rate","engine",...Ft];return[...o.filter(c=>s.has(c)&&!n.has(c)),...Array.from(s).filter(c=>!o.includes(c)&&!n.has(c)).sort((c,d)=>c.localeCompare(d))]}function _t(t){return t===Me?"Segmento":t==="segment_level"?"Nivel":t==="segment_column"?"Campo":t==="segment_value"?"Valor":t==="parent_group"?"Padre":Ve.includes(t)?"Per\xEDodo":Te[t]??t.replace(/_/g," ")}function ps({metricKey:t,value:a,prominent:s=!1}){const n=t.toLowerCase(),r=B(a)!==null&&n!=="rows"&&n!=="engine";return e.jsxs("div",{className:`rounded-xl border px-3 py-2.5 ${Xs(t,a)} ${s?"md:px-4 md:py-3":""}`,"data-backtesting-metric":n,children:[e.jsxs("div",{className:"flex items-start justify-between gap-3",children:[e.jsxs("div",{className:"min-w-0",children:[e.jsx("div",{className:"truncate text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:Te[n]??t.replace(/_/g," ")}),e.jsx("div",{className:`${s?"text-2xl":"text-lg"} mt-1 truncate font-mono font-semibold text-ink-primary`,children:X(t,a)})]}),s&&e.jsx(bs,{className:"mt-0.5 h-4 w-4 shrink-0 text-ink-muted"})]}),St[n]&&e.jsx("div",{className:"mt-1 line-clamp-2 text-[11px] leading-snug text-ink-muted",children:St[n]}),r&&e.jsx("div",{className:"mt-2 h-1.5 overflow-hidden rounded-full bg-bg-input",children:e.jsx("div",{className:"h-full rounded-full bg-current opacity-70",style:{width:Ye(a,1)}})})]})}function ca({confusion:t,scopeLabel:a}){const s=B(t.tp)??0,n=B(t.fp)??0,r=B(t.fn)??0,o=B(t.tn)??0,c=s+n+r+o,d=x=>Math.max(0,Math.min(100,c>0?x/c*100:0)),u=x=>`${x.toFixed(1).replace(".",",")}%`,b=[{key:"tp",label:"TP",value:s,detail:"Real 1 / Pred 1",className:"border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10"},{key:"fn",label:"FN",value:r,detail:"Real 1 / Pred 0",className:"border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10"},{key:"fp",label:"FP",value:n,detail:"Real 0 / Pred 1",className:"border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10"},{key:"tn",label:"TN",value:o,detail:"Real 0 / Pred 0",className:"border-slate-300 bg-slate-50 dark:border-slate-500/30 dark:bg-slate-500/10"}];return e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"flex items-center justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(p,{es:"Matriz de confusi\xF3n",en:"confusion matrix"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:a})]}),e.jsxs("span",{className:"rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary",children:[c.toLocaleString()," ",e.jsx(p,{es:"casos",en:"cases"})]})]}),e.jsxs("div",{className:"mt-4 grid grid-cols-[74px_1fr_1fr] gap-2 text-xs",children:[e.jsx("div",{}),e.jsx("div",{className:"rounded-lg border border-line bg-bg-hover/30 px-2 py-1.5 text-center font-semibold text-ink-secondary",children:e.jsx(p,{es:"Pred. 1",en:"Pred. 1"})}),e.jsx("div",{className:"rounded-lg border border-line bg-bg-hover/30 px-2 py-1.5 text-center font-semibold text-ink-secondary",children:e.jsx(p,{es:"Pred. 0",en:"Pred. 0"})}),e.jsx("div",{className:"flex items-center justify-center rounded-lg border border-line bg-bg-hover/30 px-2 py-2 font-semibold text-ink-secondary",children:e.jsx(p,{es:"Real 1",en:"Actual 1"})}),b.slice(0,2).map(x=>e.jsxs("div",{className:`rounded-xl border px-3 py-2.5 ${x.className}`,"data-confusion-cell":x.key,"data-confusion-percentage":d(x.value).toFixed(1),children:[e.jsxs("div",{className:"flex items-center justify-between gap-2",children:[e.jsx("span",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:x.label}),e.jsx("span",{className:"text-[10px] text-ink-muted",children:x.detail})]}),e.jsxs("div",{className:"mt-1 flex flex-wrap items-end justify-between gap-x-3 gap-y-1",children:[e.jsx("div",{className:"font-mono text-2xl font-semibold text-ink-primary",children:x.value.toLocaleString()}),e.jsxs("div",{className:"rounded-md border border-current/10 bg-white/45 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-secondary dark:bg-black/10",children:[u(d(x.value))," ",e.jsx(p,{es:"del total",en:"of the total"})]})]}),e.jsx("div",{className:"mt-2 h-1 overflow-hidden rounded-full bg-white/65 dark:bg-black/15","aria-hidden":"true",children:e.jsx("div",{className:"h-full rounded-full bg-current opacity-45",style:{width:`${d(x.value)}%`}})})]},x.key)),e.jsx("div",{className:"flex items-center justify-center rounded-lg border border-line bg-bg-hover/30 px-2 py-2 font-semibold text-ink-secondary",children:e.jsx(p,{es:"Real 0",en:"Actual 0"})}),b.slice(2).map(x=>e.jsxs("div",{className:`rounded-xl border px-3 py-2.5 ${x.className}`,"data-confusion-cell":x.key,"data-confusion-percentage":d(x.value).toFixed(1),children:[e.jsxs("div",{className:"flex items-center justify-between gap-2",children:[e.jsx("span",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:x.label}),e.jsx("span",{className:"text-[10px] text-ink-muted",children:x.detail})]}),e.jsxs("div",{className:"mt-1 flex flex-wrap items-end justify-between gap-x-3 gap-y-1",children:[e.jsx("div",{className:"font-mono text-2xl font-semibold text-ink-primary",children:x.value.toLocaleString()}),e.jsxs("div",{className:"rounded-md border border-current/10 bg-white/45 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-secondary dark:bg-black/10",children:[u(d(x.value))," ",e.jsx(p,{es:"del total",en:"of the total"})]})]}),e.jsx("div",{className:"mt-2 h-1 overflow-hidden rounded-full bg-white/65 dark:bg-black/15","aria-hidden":"true",children:e.jsx("div",{className:"h-full rounded-full bg-current opacity-45",style:{width:`${d(x.value)}%`}})})]},x.key))]})]})}function ma({row:t,segmentColumns:a}){const s=ce(),n=Tt(t,a);return n.length?e.jsx("div",{className:"flex min-w-[280px] max-w-[460px] flex-wrap gap-1.5",children:n.map(r=>e.jsxs("span",{className:"inline-grid max-w-[220px] grid-cols-[auto_minmax(0,1fr)] items-center gap-1.5 rounded-md border border-brand-300/50 bg-brand-500/10 px-2 py-1 text-[11px] dark:border-brand-500/30",title:`${r.column}: ${r.value}`,children:[e.jsx("span",{className:"max-w-[86px] truncate text-[9px] font-bold uppercase tracking-wider text-brand-600 dark:text-brand-300",children:r.column}),e.jsx("span",{className:"min-w-0 truncate font-mono font-semibold text-ink-primary",children:r.value})]},`${r.column}-${r.value}`))}):e.jsx("span",{className:"block min-w-[180px] max-w-[320px] truncate font-mono text-[11px] font-semibold text-ink-primary",children:T(t[Me])||s("Sin segmento","No segment")})}function pa({column:t,value:a}){const s=t.toLowerCase(),n=B(a),r=n!==null&&s!=="rows"&&s!=="engine"&&!Ft.includes(s)&&(Ze.includes(s)||gt.includes(s)||s.includes("rate"));if(Ve.includes(s)){const o=T(a)||mt,c=o===mt;return e.jsx("span",{className:"inline-flex max-w-[180px] items-center rounded-md border px-2 py-1 font-mono text-[11px] font-semibold "+(c?"border-brand-300/60 bg-brand-500/10 text-brand-700 dark:border-brand-500/35 dark:text-brand-300":"border-line bg-bg-input text-ink-primary"),children:e.jsx("span",{className:"truncate",children:o})})}return e.jsxs("div",{className:"min-w-[104px]",children:[e.jsx("div",{className:"truncate font-mono text-[11px] font-semibold text-ink-primary",title:T(a),children:n!==null?X(t,n):T(a)||"NULL"}),r&&e.jsx("div",{className:"mt-1 h-1.5 overflow-hidden rounded-full bg-bg-input",children:e.jsx("div",{className:"h-full rounded-full bg-brand-500",style:{width:Ye(n,1)}})})]})}function We({title:t,subtitle:a,rows:s,segmentColumns:n,sort:r,onSort:o,maxHeightClass:c="max-h-96"}){const d=ce(),[u,b]=R.useState(""),[x,M]=R.useState({}),C=R.useMemo(()=>la(s,n),[s,n]),k=R.useMemo(()=>da(C,n),[n,C]);R.useEffect(()=>{M(v=>{const P=new Set(k),f=Object.fromEntries(Object.entries(v).filter(([N])=>P.has(N)));return Object.keys(f).length===Object.keys(v).length?v:f})},[k]);const L=R.useMemo(()=>Gs(C,k,u,x),[x,k,u,C]),h=R.useMemo(()=>Us(L,r),[L,r]),i=R.useMemo(()=>(u.trim()?1:0)+Object.values(x).filter(v=>v.trim()).length,[x,u]),S=R.useCallback(()=>{b(""),M({})},[]);return e.jsxs("div",{className:"flex min-h-0 min-w-0 flex-col rounded-xl border border-line bg-bg-panel",children:[e.jsxs("div",{className:"flex flex-col gap-3 border-b border-line px-4 py-3 lg:flex-row lg:items-center lg:justify-between",children:[e.jsxs("div",{className:"min-w-0",children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:t}),a&&e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:a})]}),e.jsxs("div",{className:"flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2",children:[e.jsxs("label",{className:"relative min-w-[220px] flex-1 lg:max-w-sm",children:[e.jsx(gs,{className:"pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"}),e.jsx("input",{value:u,onChange:v=>b(v.target.value),className:"input h-8 pl-8 text-xs",placeholder:d("Buscar en el comparativo...","Search in the comparison..."),"aria-label":d("Filtrar comparativo de backtesting","Filter backtesting comparison")})]}),i>0&&e.jsx("button",{type:"button",className:"btn-secondary h-8 px-2 text-xs",onClick:S,children:e.jsx(p,{es:"Limpiar filtros",en:"Clear filters"})}),e.jsxs("span",{className:"shrink-0 rounded-md border border-line bg-bg-input px-2 py-1 text-[10px] font-semibold text-ink-secondary",children:[h.length," ",e.jsx(p,{es:"de",en:"of"})," ",C.length," ",e.jsx(p,{es:"visibles",en:"visible"})]})]})]}),k.length===0?e.jsx("div",{className:"px-4 py-10 text-center text-sm text-ink-muted",children:e.jsx(p,{es:"No hay columnas para mostrar.",en:"There are no columns to display."})}):e.jsx("div",{className:`${c} min-w-0 overflow-auto [scrollbar-gutter:stable]`,children:e.jsxs("table",{className:"w-max min-w-full border-separate border-spacing-0 text-left text-xs",children:[e.jsxs("thead",{className:"sticky top-0 z-10 bg-bg-panel",children:[e.jsxs("tr",{children:[e.jsx("th",{className:"sticky left-0 z-20 border-b border-r border-line bg-bg-panel px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:"#"}),k.map(v=>e.jsx("th",{className:"whitespace-nowrap border-b border-line px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsxs("button",{type:"button",className:"flex min-w-[118px] items-center justify-between gap-2 text-left",onClick:()=>o(r?.column===v?{column:v,direction:r.direction==="asc"?"desc":"asc"}:{column:v,direction:"asc"}),children:[e.jsx("span",{className:"truncate",children:_t(v)}),r?.column===v&&r.direction==="desc"?e.jsx(zs,{className:"h-3.5 w-3.5"}):e.jsx(Vs,{className:"h-3.5 w-3.5 text-ink-muted/70"})]})},v))]}),e.jsxs("tr",{children:[e.jsx("th",{className:"sticky left-0 z-20 border-b border-r border-line/60 bg-bg-base/35 px-3 py-2 font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-muted/50",children:e.jsx(p,{es:"Filtros",en:"Filters"})}),k.map(v=>e.jsx("th",{className:"border-b border-line/60 bg-bg-base/35 px-3 py-2",children:e.jsx("input",{value:x[v]??"",onChange:P=>M(f=>({...f,[v]:P.target.value})),className:"h-7 min-w-[118px] rounded-md border border-line/70 bg-bg-input/45 px-2 font-mono text-[11px] text-ink-secondary/80 outline-none transition-colors placeholder:text-ink-muted/45 focus:border-brand-300/70 focus:bg-bg-input focus:text-ink-primary",placeholder:`Filtrar ${_t(v)}`,"aria-label":`Filtrar ${_t(v)}`})},`${v}-filter`))]})]}),e.jsx("tbody",{children:h.length===0?e.jsx("tr",{children:e.jsx("td",{colSpan:k.length+1,className:"px-4 py-10 text-center text-sm text-ink-muted",children:e.jsx(p,{es:"No hay filas que cumplan los filtros actuales.",en:"There are no rows that match the current filters."})})}):h.map((v,P)=>e.jsxs("tr",{className:"odd:bg-bg-hover/20",children:[e.jsx("td",{className:"sticky left-0 border-b border-r border-line/70 bg-bg-panel px-3 py-3 font-mono text-[11px] text-ink-muted",children:P+1}),k.map(f=>e.jsx("td",{className:"border-b border-line/45 px-3 py-2.5 align-middle "+(f===Me?"min-w-[300px]":"max-w-[280px] whitespace-nowrap"),title:f===Me?T(v[f]):T(v[f]),children:f===Me?e.jsx(ma,{row:v,segmentColumns:n}):e.jsx(pa,{column:f,value:v[f]})},`${P}-${f}`))]},P))})]})})]})}const gt=["auc","gini","ks","precision","recall","f1_score","accuracy"];function qe({title:t,eyebrow:a,count:s,children:n}){return e.jsxs("section",{className:"rounded-xl border border-line bg-bg-panel/80 p-2.5","data-filter-column":t,children:[e.jsxs("div",{className:"flex items-start justify-between gap-2 px-1",children:[e.jsxs("div",{className:"min-w-0",children:[e.jsx("div",{className:"text-[9px] font-bold uppercase tracking-[0.16em] text-ink-muted",children:a}),e.jsx("div",{className:"mt-0.5 truncate font-mono text-[11px] font-semibold text-ink-primary",title:t,children:t})]}),e.jsx("span",{className:"rounded-md border border-line bg-bg-input px-1.5 py-0.5 font-mono text-[9px] font-semibold text-ink-muted",children:s})]}),e.jsx("div",{className:"mt-2 max-h-52 space-y-1 overflow-y-auto pr-1 [scrollbar-gutter:stable]",children:n})]})}function Ke({label:t,detail:a,count:s,active:n,compatible:r=!0,onClick:o,optionKey:c}){return e.jsxs("button",{type:"button","aria-pressed":n,"data-filter-option":c,"data-filter-compatible":r?"true":"false",className:"group flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition "+(n?"border-brand-500 bg-brand-500 text-white shadow-sm":r?"border-transparent bg-transparent text-ink-secondary hover:border-brand-300/70 hover:bg-brand-500/10 hover:text-ink-primary":"border-transparent bg-transparent text-ink-muted opacity-45 hover:border-line hover:bg-bg-hover/60 hover:opacity-80"),title:a?`${t} \xB7 ${a}`:t,onClick:o,children:[e.jsxs("span",{className:"min-w-0",children:[e.jsx("span",{className:"block truncate text-xs font-semibold",children:t}),a&&e.jsx("span",{className:`mt-0.5 block truncate text-[9px] ${n?"text-white/75":"text-ink-muted"}`,children:a})]}),e.jsxs("span",{className:"inline-flex shrink-0 items-center gap-1",children:[typeof s=="number"&&Number.isFinite(s)&&e.jsx("span",{className:`font-mono text-[9px] ${n?"text-white/75":"text-ink-muted"}`,children:s.toLocaleString()}),n&&e.jsx(Ie,{className:"h-3.5 w-3.5"})]})]})}function Re(t){return JSON.stringify(t).replace(/</g,"\\u003c").replace(/>/g,"\\u003e").replace(/&/g,"\\u0026").replace(/\u2028/g,"\\u2028").replace(/\u2029/g,"\\u2029")}function ua(t){return t.replace(/[&<>"']/g,a=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[a]??a)}function xa(t){return t.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,72)||"modelo"}function ga(){const t=new Date;return[t.getFullYear(),String(t.getMonth()+1).padStart(2,"0"),String(t.getDate()).padStart(2,"0")].join("-")}function Pt(t,a){const s=new Blob([t],{type:"text/html;charset=utf-8"}),n=URL.createObjectURL(s),r=document.createElement("a");r.href=n,r.download=`${a}-${ga()}.html`,document.body.appendChild(r),r.click(),r.remove(),window.setTimeout(()=>URL.revokeObjectURL(n),0)}function ba(t,a={}){const s=new Date().toLocaleString("es-CO",{timeZone:Et,dateStyle:"medium",timeStyle:"short"}),n=a.reportName?.trim()||"Reporte de backtesting",r=ua(n),o=Re(ws(t));return`<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Dagflow \xB7 ${r}</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #f5f7fb;
      --panel: #ffffff;
      --panel-soft: #f8fafc;
      --ink: #172033;
      --muted: #75839a;
      --line: #d8e1ee;
      --brand: #a8662d;
      --brand-strong: #7c451d;
      --green: #31b06d;
      --green-soft: #edfdf4;
      --amber: #d39a24;
      --amber-soft: #fff8df;
      --red: #d94a5d;
      --red-soft: #fff0f2;
      --shadow: 0 22px 70px rgba(24, 34, 52, .12);
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    * { box-sizing: border-box; }
    body { margin: 0; background: radial-gradient(circle at top left, #fff7ec 0, transparent 380px), var(--bg); color: var(--ink); }
    button, select { font: inherit; }
    .page { width: min(1480px, calc(100% - 36px)); margin: 24px auto 42px; }
    .hero { border: 1px solid var(--line); border-radius: 24px; background: linear-gradient(135deg, #ffffff 0%, #f7fafc 60%, #fff7ed 100%); box-shadow: var(--shadow); padding: 24px; }
    .heroTop { display: flex; gap: 18px; align-items: flex-start; justify-content: space-between; }
    .eyebrow { color: var(--brand); font-size: 12px; font-weight: 800; letter-spacing: .16em; text-transform: uppercase; }
    h1 { margin: 6px 0 0; font-size: clamp(28px, 4vw, 44px); line-height: 1.02; letter-spacing: -.02em; }
    .subtitle { margin: 10px 0 0; color: var(--muted); max-width: 780px; font-size: 15px; line-height: 1.55; }
    .stamp { min-width: 210px; border: 1px solid var(--line); border-radius: 16px; background: rgba(255, 255, 255, .7); padding: 12px; color: var(--muted); font-size: 12px; }
    .stamp strong { display: block; color: var(--ink); font-size: 14px; margin-top: 3px; }
    .dashboardGrid { display: grid; grid-template-columns: minmax(0, 1fr) 274px; gap: 16px; align-items: start; margin-top: 16px; }
    .dashboardMain { min-width: 0; display: grid; gap: 16px; }
    .filterSidebar { position: sticky; top: 16px; max-height: calc(100vh - 32px); overflow-y: auto; border: 1px solid var(--line); border-radius: 22px; background: rgba(255, 255, 255, .96); box-shadow: 0 14px 38px rgba(24, 34, 52, .08); padding: 16px; }
    .filterSidebarTitle { color: var(--brand); font-size: 11px; font-weight: 850; letter-spacing: .14em; text-transform: uppercase; }
    .filterSidebarHint { margin: 5px 0 14px; color: var(--muted); font-size: 11px; line-height: 1.45; }
    .compatibilityToggle { width: 100%; margin-bottom: 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel-soft); color: var(--ink); padding: 10px 11px; display: flex; align-items: center; justify-content: space-between; gap: 12px; text-align: left; cursor: pointer; }
    .compatibilityToggle.active { border-color: var(--brand); background: #fff7ed; }
    .compatibilityToggle strong { display: block; font-size: 12px; }
    .compatibilityToggle small { display: block; margin-top: 3px; color: var(--muted); font-size: 10px; line-height: 1.35; }
    .switchTrack { position: relative; width: 36px; height: 20px; flex: 0 0 auto; border: 1px solid var(--line); border-radius: 999px; background: var(--panel); transition: .18s ease; }
    .switchTrack::after { content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 999px; background: #94a3b8; transition: .18s ease; }
    .compatibilityToggle.active .switchTrack { border-color: var(--brand); background: var(--brand); }
    .compatibilityToggle.active .switchTrack::after { transform: translateX(16px); background: #fff; }
    .toolbar { display: grid; gap: 10px; align-items: stretch; }
    .control { min-height: 46px; border: 1px solid var(--line); border-radius: 14px; background: var(--panel); padding: 8px 12px; display: flex; align-items: center; gap: 10px; }
    .control.stacked { align-items: stretch; flex-direction: column; }
    .control label { color: var(--muted); font-size: 11px; font-weight: 800; letter-spacing: .12em; text-transform: uppercase; white-space: nowrap; }
    select { width: 100%; border: 0; outline: 0; background: transparent; color: var(--ink); font-weight: 750; }
    .segmentControls { display: grid; gap: 8px; align-items: stretch; }
    .segmentReset { border: 1px solid var(--line); background: var(--panel-soft); color: var(--muted); border-radius: 10px; padding: 9px 11px; font-size: 12px; font-weight: 850; cursor: pointer; }
    .segmentReset.active { border-color: var(--brand); background: var(--brand); color: #fff; }
    .segmentPick { border: 1px solid var(--line); border-radius: 10px; background: var(--panel-soft); padding: 7px 9px; }
    .segmentPick span { display: block; margin-bottom: 4px; color: var(--muted); font-size: 9px; font-weight: 850; letter-spacing: .12em; text-transform: uppercase; }
    .metricTabs { display: flex; flex-wrap: wrap; gap: 8px; }
    .metricTabs button, .action { border: 1px solid var(--line); background: var(--panel); color: var(--ink); border-radius: 12px; padding: 10px 13px; font-size: 12px; font-weight: 800; cursor: pointer; transition: .18s ease; }
    .metricTabs button.active, .action.primary { border-color: var(--brand); background: var(--brand); color: white; box-shadow: 0 10px 22px rgba(168, 102, 45, .22); }
    .grid { display: grid; gap: 16px; }
    .mainGrid { grid-template-columns: minmax(0, .86fr) minmax(0, 1.14fr); align-items: start; }
    .kpiGrid { grid-template-columns: repeat(3, 1fr); margin-top: 18px; }
    .opsGrid { grid-template-columns: repeat(2, 1fr); }
    .panel { border: 1px solid var(--line); border-radius: 22px; background: rgba(255, 255, 255, .92); box-shadow: 0 14px 38px rgba(24, 34, 52, .08); overflow: hidden; }
    .panelHeader { padding: 18px 18px 0; display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
    .panelHeaderActions { display: flex; max-width: 620px; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
    .panelTitle { font-size: 15px; font-weight: 850; }
    .panelHint { margin-top: 4px; color: var(--muted); font-size: 12px; }
    .panelBody { min-width: 0; padding: 16px; }
    .badge { display: inline-flex; align-items: center; gap: 8px; border: 1px solid var(--line); border-radius: 999px; background: var(--panel-soft); padding: 7px 10px; color: var(--muted); font-size: 12px; font-weight: 800; }
    .verdict { margin-top: 16px; width: fit-content; border-radius: 14px; border: 1px solid; padding: 10px 12px; font-size: 13px; font-weight: 750; }
    .verdict.good { border-color: #8ee2b4; background: var(--green-soft); color: #157347; }
    .verdict.warn { border-color: #efcd69; background: var(--amber-soft); color: #8a5b00; }
    .verdict.bad { border-color: #f3a4ae; background: var(--red-soft); color: #a3293b; }
    .card { border: 1px solid var(--line); border-radius: 18px; background: var(--panel-soft); padding: 15px; min-height: 112px; }
    .card.good { border-color: #8ee2b4; background: var(--green-soft); }
    .card.warn { border-color: #efcd69; background: var(--amber-soft); }
    .card.bad { border-color: #f3a4ae; background: var(--red-soft); }
    .label { color: var(--muted); font-size: 11px; font-weight: 850; letter-spacing: .12em; text-transform: uppercase; }
    .value { max-width: 100%; margin-top: 8px; overflow-wrap: anywhere; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: clamp(21px, 2vw, 28px); font-weight: 850; letter-spacing: -.035em; font-variant-numeric: tabular-nums; }
    .hint { color: var(--muted); font-size: 12px; margin-top: 8px; line-height: 1.35; }
    .bar { margin-top: 12px; height: 7px; border-radius: 999px; background: #e8eef6; overflow: hidden; }
    .bar > i { display: block; height: 100%; border-radius: inherit; background: currentColor; opacity: .72; }
    .matrix { display: grid; grid-template-columns: 82px 1fr 1fr; gap: 10px; }
    .axis, .matrixCell { border: 1px solid var(--line); border-radius: 14px; background: var(--panel-soft); padding: 12px; }
    .axis { display: grid; place-items: center; color: var(--muted); font-weight: 800; font-size: 12px; text-align: center; }
    .matrixCell { min-width: 0; }
    .matrixCell .value { font-size: clamp(18px, 1.65vw, 25px); line-height: 1.06; }
    .matrixValueRow { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 6px 12px; }
    .matrixShare { border: 1px solid rgba(117, 131, 154, .2); border-radius: 7px; background: rgba(255, 255, 255, .62); padding: 3px 6px; color: var(--muted); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 10px; font-weight: 800; }
    .matrixShareTrack { height: 4px; margin-top: 9px; overflow: hidden; border-radius: 999px; background: rgba(148, 163, 184, .2); }
    .matrixShareTrack i { display: block; height: 100%; border-radius: inherit; background: currentColor; opacity: .55; }
    .chartWrap { min-width: 0; overflow-x: auto; border: 1px solid var(--line); border-radius: 18px; background: linear-gradient(180deg, #f9fbff, #ffffff); padding: 12px; }
    svg { display: block; }
    .chartWrap svg, .compositionChartWrap svg { width: 100%; max-width: 100%; height: auto; }
    .trendStats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-top: 12px; }
    .populationGrid { display: grid; grid-template-columns: 1fr; gap: 16px; margin-top: 16px; }
    .compositionLegend { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 10px 16px; color: var(--muted); font-size: 11px; font-weight: 800; }
    .compositionLegend span { display: inline-flex; align-items: center; gap: 6px; }
    .compositionLegend i { width: 10px; height: 10px; border-radius: 3px; }
    .compositionLegend .positive { background: var(--brand); }
    .compositionLegend .negative { background: #94a3b8; }
    .compositionBody { padding: 18px 0 0; }
    .compositionChartWrap { min-width: 0; overflow-x: auto; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); background: var(--panel-soft); padding: 10px 12px 4px; }
    .compositionSummary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .compositionStat { min-width: 0; padding: 14px 18px; border-left: 1px solid var(--line); }
    .compositionStat:first-child { border-left: 0; }
    .compositionStat .value { margin-top: 5px; font-size: 17px; }
    .compositionPair { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-top: 5px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; font-weight: 850; }
    .positiveText { color: var(--brand-strong); }
    .deltaUp { color: #158257; }
    .deltaDown { color: var(--red); }
    table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 12px; }
    th, td { border-bottom: 1px solid #e5ecf5; padding: 11px 12px; text-align: left; vertical-align: middle; }
    th { position: sticky; top: 0; background: #f8fafc; color: var(--muted); font-size: 10px; font-weight: 850; letter-spacing: .12em; text-transform: uppercase; z-index: 1; }
    tbody tr:nth-child(odd) td { background: rgba(248, 250, 252, .55); }
    .segmentCell { min-width: 280px; max-width: 460px; display: flex; flex-wrap: wrap; gap: 6px; }
    .segmentChip { max-width: 220px; display: inline-grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 6px; border: 1px solid rgba(168, 102, 45, .28); border-radius: 8px; background: #fff7ed; padding: 5px 8px; }
    .segmentKey { max-width: 90px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--brand-strong); font-size: 9px; font-weight: 850; letter-spacing: .1em; text-transform: uppercase; }
    .segmentValue { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; font-weight: 800; }
    .periodPill { display: inline-flex; max-width: 180px; border: 1px solid var(--line); border-radius: 8px; background: #f8fafc; padding: 5px 8px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-weight: 800; }
    .periodPill.general { border-color: rgba(168, 102, 45, .34); background: #fff7ed; color: var(--brand-strong); }
    .periodPill span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .metricCell { min-width: 104px; }
    .metricValue { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; font-weight: 800; }
    .cellBar { margin-top: 5px; height: 6px; border-radius: 999px; background: #ecf1f7; overflow: hidden; }
    .cellBar i { display: block; height: 100%; border-radius: inherit; background: var(--brand); }
    .tableWrap { max-height: 420px; overflow: auto; }
    .miniBar { display: grid; grid-template-columns: minmax(110px, 1fr) 70px; align-items: center; gap: 10px; }
    .miniTrack { height: 8px; border-radius: 999px; background: #ecf1f7; overflow: hidden; }
    .miniTrack i { display: block; height: 100%; border-radius: inherit; }
    .empty { border: 1px dashed var(--line); border-radius: 16px; padding: 28px; color: var(--muted); text-align: center; }
    @media (max-width: 1100px) { .dashboardGrid { grid-template-columns: minmax(0, 1fr) 248px; } .mainGrid { grid-template-columns: 1fr; } }
    @media (max-width: 920px) { .page { width: min(100% - 24px, 760px); margin-top: 12px; } .dashboardGrid, .toolbar, .kpiGrid, .populationGrid, .trendStats { grid-template-columns: 1fr; } .filterSidebar { position: static; max-height: none; grid-row: 1; } .heroTop { flex-direction: column; } .opsGrid { grid-template-columns: repeat(2, minmax(0, 1fr)); } .compositionSummary { grid-template-columns: 1fr 1fr; } .compositionStat:nth-child(3) { border-left: 0; border-top: 1px solid var(--line); } .compositionStat:nth-child(4) { border-top: 1px solid var(--line); } }
    @media (max-width: 560px) { .hero, .panelHeader, .panelBody { padding-left: 13px; padding-right: 13px; } .kpiGrid, .opsGrid, .compositionSummary { grid-template-columns: 1fr; } .matrix { grid-template-columns: 58px minmax(0, 1fr) minmax(0, 1fr); gap: 6px; } .axis, .matrixCell { padding: 8px; } .matrixCell .value { font-size: 16px; } .matrixShare { padding: 2px 4px; font-size: 8px; } .compositionStat { border-top: 1px solid var(--line); border-left: 0; } .compositionStat:first-child { border-top: 0; } }
    @page { size: Letter landscape; margin: 0.38in; }
    @media print {
      html, body {
        width: 100%;
        min-width: 0;
        background: #fff !important;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      body { font-size: 11px; }
      .page { width: 100%; max-width: none; margin: 0; }
      .hero, .panel {
        border-radius: 12px;
        background: #fff;
        box-shadow: none;
      }
      .hero {
        padding: 17px;
        break-inside: avoid-page;
        page-break-inside: avoid;
      }
      .heroTop { flex-direction: row; gap: 15px; }
      .eyebrow { font-size: 10px; }
      h1 { margin-top: 4px; font-size: 30px; }
      .subtitle { margin-top: 6px; max-width: 720px; font-size: 10px; line-height: 1.4; }
      .stamp { min-width: 178px; border-radius: 11px; padding: 10px; font-size: 9px; }
      .stamp strong { font-size: 11px; }
      .verdict { margin-top: 9px; border-radius: 9px; padding: 8px 10px; font-size: 10px; }
      .dashboardGrid { display: block; margin-top: 10px; }
      .dashboardMain { display: block; }
      .filterSidebar, .action, .metricTabs { display: none !important; }
      .grid { gap: 9px; }
      .kpiGrid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 9px; margin-top: 11px; }
      .mainGrid {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 9px;
        margin: 0;
        break-inside: avoid-page;
        page-break-inside: avoid;
      }
      .mainGrid > .panel {
        break-inside: avoid-page;
        page-break-inside: avoid;
      }
      .panelHeader { gap: 9px; padding: 12px 12px 0; }
      .panelTitle { font-size: 13px; }
      .panelHint { margin-top: 3px; font-size: 9px; }
      .panelBody { padding: 11px; }
      .badge { padding: 5px 7px; font-size: 9px; }
      .opsGrid { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
      .card {
        min-height: 0;
        border-radius: 10px;
        padding: 10px;
        break-inside: avoid-page;
        page-break-inside: avoid;
      }
      .label { font-size: 8px; }
      .value {
        margin-top: 4px;
        overflow-wrap: normal;
        word-break: normal;
        font-size: 17px;
        line-height: 1.05;
      }
      .hint { margin-top: 5px; font-size: 8px; line-height: 1.3; }
      .bar { height: 4px; margin-top: 6px; }
      .matrix { grid-template-columns: 58px minmax(0, 1fr) minmax(0, 1fr); gap: 6px; }
      .axis, .matrixCell { border-radius: 9px; padding: 9px; }
      .axis { font-size: 9px; }
      .matrixCell .value { font-size: 16px; }
      .matrixValueRow { gap: 4px 8px; }
      .matrixShare { padding: 2px 5px; font-size: 8px; }
      .matrixShareTrack { height: 3px; margin-top: 5px; }
      #trendPanel {
        margin-top: 0 !important;
        break-before: page;
        page-break-before: always;
        break-inside: avoid-page;
        page-break-inside: avoid;
      }
      .chartWrap, .compositionChartWrap {
        overflow: hidden;
        border-radius: 11px;
        padding: 8px;
      }
      .chartWrap svg, .compositionChartWrap svg {
        min-width: 0 !important;
        max-height: 92mm;
      }
      .trendStats {
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 8px;
        margin-top: 8px;
      }
      .trendStats .card { min-height: 0; }
      .populationGrid { display: block; margin-top: 0; }
      .populationGrid > .panel {
        margin: 0;
        break-inside: avoid-page;
        page-break-inside: avoid;
      }
      .populationGrid > .panel:first-child { margin-top: 9px; }
      .populationGrid > #compositionPanel {
        margin-top: 0;
        break-before: page;
        page-break-before: always;
      }
      .compositionBody { padding-top: 8px; }
      .compositionSummary { grid-template-columns: repeat(4, minmax(0, 1fr)); }
      .compositionStat { padding: 8px 10px; }
      .compositionStat .value { font-size: 12px; }
      .compositionPair { font-size: 9px; }
      #comparisonPanel {
        margin-top: 0 !important;
        overflow: visible;
        break-before: page;
        page-break-before: always;
        break-inside: auto;
        page-break-inside: auto;
      }
      #comparisonPanel .panelHeader {
        break-after: avoid-page;
        page-break-after: avoid;
      }
      .tableWrap { max-height: none; overflow: visible; }
      table { font-size: 8px; }
      thead { display: table-header-group; }
      th {
        position: static;
        font-size: 7px;
      }
      th, td { padding: 5px 6px; }
      tr {
        break-inside: avoid-page;
        page-break-inside: avoid;
      }
      .segmentCell { min-width: 0; max-width: none; gap: 3px; }
      .segmentChip { max-width: 130px; gap: 3px; padding: 3px 4px; }
      .segmentKey, .segmentValue { font-size: 7px; }
      .periodPill { max-width: 115px; padding: 3px 5px; font-size: 8px; }
      .metricCell { min-width: 62px; }
      .metricValue { font-size: 8px; }
      .cellBar { height: 3px; margin-top: 3px; }
    }
  </style>
</head>
<body>
  <main class="page">
    <section class="hero">
      <div class="heroTop">
        <div>
          <div class="eyebrow">Dagflow \xB7 Model Backtesting</div>
          <h1>${r}</h1>
          <p class="subtitle">Reporte interactivo exportado desde Dagflow. Permite revisar m\xE9tricas generales, segmentos, tendencia por per\xEDodo y matriz de confusi\xF3n sin depender de la aplicaci\xF3n.</p>
          <div id="verdict" class="verdict"></div>
        </div>
        <div class="stamp">
          Generado
          <strong>${s}</strong>
          <div style="margin-top:8px">Fuente: cache del flujo</div>
          <button class="action primary" style="width:100%;margin-top:12px" type="button" onclick="window.print()">Imprimir / PDF</button>
        </div>
      </div>
      <div class="grid kpiGrid" id="kpis"></div>
    </section>

    <div class="dashboardGrid">
    <div class="dashboardMain">
    <section class="grid mainGrid">
      <div class="panel" id="matrixPanel">
        <div class="panelHeader">
          <div>
            <div class="panelTitle">Indicadores operativos</div>
            <div class="panelHint">M\xE9tricas accionables del corte seleccionado.</div>
          </div>
          <span class="badge" id="scopeBadge">General</span>
        </div>
        <div class="panelBody grid opsGrid" id="operationalMetrics"></div>
      </div>
      <div class="panel">
        <div class="panelHeader">
          <div>
            <div class="panelTitle">Matriz de confusi\xF3n</div>
            <div class="panelHint" id="matrixScope">General</div>
          </div>
          <span class="badge" id="matrixTotal">0 casos</span>
        </div>
        <div class="panelBody"><div class="matrix" id="matrix"></div></div>
      </div>
    </section>

    <section class="panel" id="trendPanel" style="margin-top:16px">
      <div class="panelHeader">
        <div>
          <div class="panelTitle">Tendencia por per\xEDodo</div>
          <div class="panelHint" id="trendHint">Evoluci\xF3n de AUC.</div>
        </div>
        <div class="panelHeaderActions metricTabs" id="metricTabs"></div>
      </div>
      <div class="panelBody">
        <div class="chartWrap" id="trendChart"></div>
        <div class="trendStats" id="trendStats"></div>
      </div>
    </section>

    <section class="populationGrid" id="populationPanel">
      <div class="panel">
        <div class="panelHeader"><div><div class="panelTitle">Registros por per\xEDodo</div><div class="panelHint">Cobertura de la poblaci\xF3n analizada en cada fecha.</div></div></div>
        <div class="panelBody"><div class="chartWrap" id="volumeChart"></div><div class="trendStats" id="volumeStats"></div></div>
      </div>
      <div class="panel" id="compositionPanel">
        <div class="panelHeader">
          <div><div class="panelTitle">Composici\xF3n del target</div><div class="panelHint">Evoluci\xF3n porcentual de clases y estabilidad de la poblaci\xF3n.</div></div>
          <div class="compositionLegend"><span><i class="positive"></i>Positivos</span><span><i class="negative"></i>Negativos</span><span class="badge" id="compositionAverage">Promedio positivo 0.0%</span></div>
        </div>
        <div class="panelBody compositionBody"><div class="compositionChartWrap" id="compositionChart"></div><div class="compositionSummary" id="compositionStats"></div></div>
      </div>
    </section>

    <section class="panel" id="comparisonPanel" style="margin-top:16px">
      <div class="panelHeader">
        <div>
          <div class="panelTitle" id="comparisonTitle">Comparativo</div>
          <div class="panelHint">Cruce entre per\xEDodo, segmento y m\xE9tricas disponibles.</div>
        </div>
      </div>
      <div class="tableWrap"><table id="comparisonTable"></table></div>
    </section>
    </div>
    <aside class="filterSidebar" aria-label="Filtros del dashboard">
      <div class="filterSidebarTitle">Filtros del dashboard</div>
      <div class="filterSidebarHint" id="filterSidebarHint">Todas las dimensiones permanecen visibles. La selecci\xF3n activa se resalta sin ocultar las dem\xE1s posibilidades.</div>
      <button type="button" id="compatibleOnlyToggle" class="compatibilityToggle" role="switch" aria-checked="false">
        <span><strong>Solo coincidentes</strong><small>Oculta opciones fuera del corte activo.</small></span>
        <span class="switchTrack" aria-hidden="true"></span>
      </button>
      <div class="toolbar">
        <div class="control stacked">
          <label for="periodSelect">Per\xEDodo</label>
          <select id="periodSelect"></select>
        </div>
        <div class="control stacked">
          <label>Segmentos</label>
          <div id="segmentControls" class="segmentControls"></div>
        </div>
      </div>
    </aside>
    </div>
  </main>

  <script>
    const REPORT = ${o};
    const METRIC_LABELS = ${Re(Te)};
    const METRIC_HINTS = ${Re(St)};
    const TREND_METRICS = ${Re(gt)};
    const PRIMARY_METRICS = ${Re(Ze)};
    const SECONDARY_METRICS = ${Re(Lt)};
    const state = { segment: "__all__", segmentFilters: {}, period: "__all__", metric: "auc", compatibleOnly: false };
    const rawText = (value) => value == null || value === "" ? "" : String(value);
    const clean = (value) => value == null || value === "" ? "NULL" : String(value);
    const html = (value) => clean(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
    const isObj = (value) => value && typeof value === "object" && !Array.isArray(value);
    const rows = (value) => Array.isArray(value) ? value.filter(isObj) : [];
    const SEGMENT_TABLE_COLUMN = "__dagflow_segment_scope";
    const GENERAL_PERIOD_LABEL = "General";
    const CONFIGURED_PERIOD_COLUMN = rawText(REPORT.period_column).trim();
    const PERIOD_COLUMNS = Array.from(new Set([CONFIGURED_PERIOD_COLUMN, "period", "periodo", "fecha", "date"].filter(Boolean)));
    const CONFUSION_COLUMNS = ["tp", "fp", "tn", "fn"];
    const LEGACY_DECILE_COLUMNS = new Set(["decile", "lift", "gain"]);
    const SEGMENT_COLUMNS = Array.isArray(REPORT.segment_columns) ? REPORT.segment_columns.map((column) => clean(column).trim()).filter(Boolean) : [];
    const numeric = (value) => {
      if (typeof value === "number" && Number.isFinite(value)) return value;
      if (typeof value === "string" && value.trim()) {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
      }
      return null;
    };
    const metricValue = (key, value) => {
      const number = numeric(value);
      if (number === null) return clean(value);
      if (key.includes("rate")) return (number * 100).toFixed(2) + "%";
      if (key === "rows" || key === "tp" || key === "fp" || key === "tn" || key === "fn") return Math.round(number).toLocaleString("es-CO");
      if (Math.abs(number) >= 1000) {
        return number.toLocaleString("es-CO", { maximumFractionDigits: Number.isInteger(number) ? 0 : 2 });
      }
      return Number.isInteger(number) ? String(number) : number.toFixed(4).replace(/0+$/, "").replace(/\\.$/, "");
    };
    const progress = (value, scale = 1) => {
      const number = numeric(value);
      return Math.max(0, Math.min(100, ((number ?? 0) / scale) * 100));
    };
    const optionKey = (value) => clean(value) || "__empty_segment__";
    const optionLabel = (value) => clean(value) || "Sin segmento";
    const segmentParts = (row) => SEGMENT_COLUMNS
      .filter((column) => Object.prototype.hasOwnProperty.call(row || {}, column))
      .map((column) => ({ column, value: clean(row[column]) }));
    const segmentLabel = (row) => {
      const parts = segmentParts(row);
      if (parts.length) return parts.map((part) => part.column + ": " + part.value).join(" \xB7 ");
      return optionLabel(row?.group);
    };
    const segmentKey = (row) => optionKey(row?.group ?? segmentLabel(row));
    const periodValue = (row) => {
      if (!isObj(row)) return rawText(row).trim();
      for (const column of PERIOD_COLUMNS) {
        const value = rawText(row?.[column]).trim();
        if (value) return value;
      }
      return "";
    };
    const normalizePeriodRows = (tableRows, fallbackToGroup = false) => rows(tableRows).map((row) => {
      const period = periodValue(row) || (fallbackToGroup ? rawText(row.group).trim() : "");
      return period ? { ...row, period } : row;
    });
    const hasPeriodValue = (row) => Boolean(periodValue(row));
    const withSegmentScope = (tableRows) => tableRows.map((row) => ({
      ...row,
      ...(hasPeriodValue(row) ? {} : { period: GENERAL_PERIOD_LABEL }),
      [SEGMENT_TABLE_COLUMN]: segmentLabel(row),
    }));
    const columnLabel = (column) => column === SEGMENT_TABLE_COLUMN ? "Segmento" : column === "segment_level" ? "Nivel" : column === "segment_column" ? "Campo" : column === "segment_value" ? "Valor" : column === "parent_group" ? "Padre" : PERIOD_COLUMNS.includes(column) ? "Per\xEDodo" : (METRIC_LABELS[column] || column.replace(/_/g, " "));
    const renderSegmentCell = (row) => {
      const parts = segmentParts(row);
      if (!parts.length) return '<span class="metricValue">' + html(row[SEGMENT_TABLE_COLUMN] || "Sin segmento") + '</span>';
      return '<div class="segmentCell">' + parts.map((part) =>
        '<span class="segmentChip" title="' + html(part.column + ": " + part.value) + '"><span class="segmentKey">' + html(part.column) + '</span><span class="segmentValue">' + html(part.value) + '</span></span>'
      ).join("") + '</div>';
    };
    const renderValueCell = (column, raw) => {
      const lower = column.toLowerCase();
      if (PERIOD_COLUMNS.includes(lower)) {
        const label = clean(raw) || GENERAL_PERIOD_LABEL;
        return '<span class="periodPill ' + (label === GENERAL_PERIOD_LABEL ? "general" : "") + '"><span>' + html(label) + '</span></span>';
      }
      const number = numeric(raw);
      const label = number === null ? clean(raw) : metricValue(column, number);
      const showBar = number !== null && lower !== "rows" && lower !== "engine" && !CONFUSION_COLUMNS.includes(lower) && (PRIMARY_METRICS.includes(lower) || TREND_METRICS.includes(lower) || lower.includes("rate"));
      return '<div class="metricCell"><div class="metricValue">' + html(label) + '</div>' + (showBar ? '<div class="cellBar"><i style="width:' + progress(number, 1) + '%"></i></div>' : "") + '</div>';
    };
    const withoutNested = (row) => Object.fromEntries(
      Object.entries(row || {}).filter(([key, value]) => !LEGACY_DECILE_COLUMNS.has(key) && !isObj(value) && !Array.isArray(value))
    );
    const hasMetric = (row, key) => Object.prototype.hasOwnProperty.call(row || {}, key) && row[key] !== null && row[key] !== undefined && row[key] !== "";
    const flatten = (row) => {
      const confusion = isObj(row.confusion_matrix) ? row.confusion_matrix : {};
      return { ...withoutNested(row), tp: confusion.tp, fp: confusion.fp, tn: confusion.tn, fn: confusion.fn };
    };
    const segmentRows = rows(REPORT.metrics_by_segment).filter((row) => Object.prototype.hasOwnProperty.call(row, "group") || segmentParts(row).length);
    const segmentCascadeRows = rows(REPORT.metrics_by_segment_cascade);
    const periodSegmentCascadeRowsRaw = normalizePeriodRows(REPORT.metrics_by_period_segment_cascade);
    const segmentBreakdownRows = rows(REPORT.metrics_by_segment_breakdown);
    const periodSegmentBreakdownRowsRaw = normalizePeriodRows(REPORT.metrics_by_period_segment_breakdown);
    const hasSegmentCascade = segmentCascadeRows.length > 0;
    const hasSegmentFacets = segmentBreakdownRows.length > 0;
    const primarySegmentRows = hasSegmentFacets ? segmentBreakdownRows : hasSegmentCascade ? segmentCascadeRows : segmentRows;
    const hasSegmentBreakdown = hasSegmentFacets;
    const hasSegmentHierarchy = !hasSegmentCascade && !hasSegmentFacets && SEGMENT_COLUMNS.length > 1 && segmentRows.some((row) => SEGMENT_COLUMNS.every((column) => Object.prototype.hasOwnProperty.call(row, column)));
    const segmentValueKey = (value) => optionKey(value);
    const segmentValueLabel = (value) => clean(value) || "NULL";
    const breakdownRowsForColumn = (column) => segmentBreakdownRows
      .filter((row) => clean(row.segment_column) === column)
      .sort((left, right) => segmentValueLabel(left.segment_value).localeCompare(segmentValueLabel(right.segment_value), undefined, { numeric: true, sensitivity: "base" }));
    const segmentLevel = (row) => {
      const level = Number(row?.segment_level);
      return Number.isFinite(level) && level > 0 ? Math.floor(level) : 0;
    };
    const segmentFiltersFromCascadeRow = (row) => Object.fromEntries(
      SEGMENT_COLUMNS.slice(0, segmentLevel(row)).map((column) => [column, segmentValueKey(row[column])])
    );
    const selectedCascadeDepth = () => {
      let depth = 0;
      for (const column of SEGMENT_COLUMNS) {
        if (!state.segmentFilters[column]) break;
        depth += 1;
      }
      return depth;
    };
    const cascadeRowsForLevel = (level, respectSelection = true) => {
      const parentColumns = SEGMENT_COLUMNS.slice(0, Math.max(0, level - 1));
      return segmentCascadeRows
        .filter((row) => segmentLevel(row) === level)
        .filter((row) => !respectSelection || matchesSegmentFilters(row, state.segmentFilters, parentColumns))
        .sort((left, right) => segmentValueLabel(left.segment_value).localeCompare(segmentValueLabel(right.segment_value), undefined, { numeric: true, sensitivity: "base" }));
    };
    const segmentFiltersFromRow = (row) => Object.fromEntries(SEGMENT_COLUMNS.map((column) => [column, segmentValueKey(row[column])]));
    const matchesSegmentFilters = (row, filters, columns) => columns.every((column) => !filters[column] || segmentValueKey(row[column]) === filters[column]);
    const completeSegmentFilters = (filters) => {
      const activeColumns = SEGMENT_COLUMNS.filter((column) => filters[column]);
      const row = segmentRows.find((item) => matchesSegmentFilters(item, filters, activeColumns));
      return row ? segmentFiltersFromRow(row) : filters;
    };
    const segmentRowFromFilters = (filters) => {
      if (!SEGMENT_COLUMNS.length || !SEGMENT_COLUMNS.every((column) => filters[column])) return null;
      return segmentRows.find((row) => matchesSegmentFilters(row, filters, SEGMENT_COLUMNS)) || null;
    };
    const segmentRowForIndependentFilters = (filters) => {
      const activeColumns = SEGMENT_COLUMNS.filter((column) => filters[column]);
      if (!activeColumns.length) return null;
      if (activeColumns.length === 1) {
        const column = activeColumns[0];
        return segmentBreakdownRows.find((row) =>
          clean(row.segment_column) === column &&
          segmentValueKey(row.segment_value) === filters[column]
        ) || null;
      }
      if (activeColumns.length === SEGMENT_COLUMNS.length) return segmentRowFromFilters(filters);
      const prefixColumns = SEGMENT_COLUMNS.slice(0, activeColumns.length);
      if (prefixColumns.every((column, index) => activeColumns[index] === column)) {
        return segmentCascadeRows.find((row) =>
          segmentLevel(row) === activeColumns.length &&
          matchesSegmentFilters(row, filters, prefixColumns)
        ) || null;
      }
      return null;
    };
    const facetOptionState = (column, row) => {
      const key = segmentValueKey(row.segment_value);
      const candidateFilters = { ...state.segmentFilters, [column]: key };
      const matchingRows = segmentRows.filter((segmentRow) => matchesSegmentFilters(segmentRow, candidateFilters, SEGMENT_COLUMNS));
      const otherActiveColumns = SEGMENT_COLUMNS.filter((candidateColumn) => candidateColumn !== column && state.segmentFilters[candidateColumn]);
      return {
        active: state.segmentFilters[column] === key,
        compatible: state.segmentFilters[column] === key || !segmentRows.length || matchingRows.length > 0,
        count: otherActiveColumns.length
          ? matchingRows.reduce((total, segmentRow) => total + (numeric(segmentRow.rows) || 0), 0)
          : numeric(row.rows),
        combinations: otherActiveColumns.length ? matchingRows.length : 0,
      };
    };
    const applyIndependentSegmentFilters = (filters) => {
      const row = segmentRowForIndependentFilters(filters);
      state.segmentFilters = filters;
      state.segment = Object.keys(filters).length ? (row ? segmentKey(row) : "__unavailable__") : "__all__";
      render();
    };
    const chooseSegmentFacet = (column, valueKey) => {
      const filters = { ...state.segmentFilters };
      if (filters[column] === valueKey) delete filters[column];
      else filters[column] = valueKey;
      applyIndependentSegmentFilters(filters);
    };
    const segmentDimensionOptions = (columnIndex, respectSelection = true) => {
      const previousColumns = SEGMENT_COLUMNS.slice(0, columnIndex);
      const column = SEGMENT_COLUMNS[columnIndex];
      const optionMap = new Map();
      segmentRows
        .filter((row) => !respectSelection || matchesSegmentFilters(row, state.segmentFilters, previousColumns))
        .forEach((row) => {
          const key = segmentValueKey(row[column]);
          const current = optionMap.get(key);
          optionMap.set(key, { key, label: segmentValueLabel(row[column]), count: (current?.count || 0) + 1 });
        });
      return Array.from(optionMap.values()).sort((left, right) => left.label.localeCompare(right.label, undefined, { numeric: true, sensitivity: "base" }));
    };
    const segmentDimensionOptionCompatible = (column, key) => segmentRows.some((row) =>
      segmentValueKey(row[column]) === key &&
      SEGMENT_COLUMNS.every((candidateColumn) =>
        candidateColumn === column ||
        !state.segmentFilters[candidateColumn] ||
        segmentValueKey(row[candidateColumn]) === state.segmentFilters[candidateColumn]
      )
    );
    const chooseSegmentDimension = (columnIndex, valueKey) => {
      const column = SEGMENT_COLUMNS[columnIndex];
      const preferred = { ...state.segmentFilters, [column]: valueKey };
      const preferredRow = segmentRows.find((row) => matchesSegmentFilters(row, preferred, SEGMENT_COLUMNS));
      const prefix = Object.fromEntries(
        SEGMENT_COLUMNS.slice(0, columnIndex)
          .filter((previousColumn) => state.segmentFilters[previousColumn])
          .map((previousColumn) => [previousColumn, state.segmentFilters[previousColumn]])
      );
      const prefixCandidate = { ...prefix, [column]: valueKey };
      const prefixRow = segmentRows.find((row) => matchesSegmentFilters(row, prefixCandidate, SEGMENT_COLUMNS));
      const compatible = preferredRow ? preferred : prefixRow ? prefixCandidate : { [column]: valueKey };
      const completed = completeSegmentFilters({ ...compatible, [column]: valueKey });
      const row = segmentRowFromFilters(completed);
      state.segmentFilters = completed;
      state.segment = row ? segmentKey(row) : "__all__";
      render();
    };
    const chooseCascadeRow = (row) => {
      state.segment = segmentKey(row);
      state.segmentFilters = segmentFiltersFromCascadeRow(row);
      render();
    };
    const segmentOptions = Array.from(new Map(primarySegmentRows.map((row) => [segmentKey(row), { key: segmentKey(row), label: segmentLabel(row) }])).values());
    const periodRowsRaw = normalizePeriodRows(REPORT.metrics_by_period, true);
    const periodSegmentRowsRaw = normalizePeriodRows(REPORT.metrics_by_period_segment);
    const periodRows = periodRowsRaw.map(flatten);
    const periodSegmentRows = periodSegmentRowsRaw.map(flatten);
    const periodSegmentCascadeRows = periodSegmentCascadeRowsRaw.map(flatten);
    const periodSegmentBreakdownRows = periodSegmentBreakdownRowsRaw.map(flatten);
    const periodOptions = Array.from(new Map([...periodRowsRaw, ...periodSegmentRowsRaw, ...periodSegmentCascadeRowsRaw, ...periodSegmentBreakdownRowsRaw].filter(hasPeriodValue).map((row) => [periodKey(row), { key: periodKey(row), label: periodLabel(row) }])).values())
      .sort((left, right) => left.label.localeCompare(right.label, undefined, { numeric: true, sensitivity: "base" }));
    function selectedSegmentRow() {
      if (hasSegmentFacets) return segmentRowForIndependentFilters(state.segmentFilters);
      return state.segment === "__all__" ? null : primarySegmentRows.find((row) => segmentKey(row) === state.segment) || null;
    }
    function selectedSegmentIsCascade() {
      const segment = selectedSegmentRow();
      return !!(segment && segmentLevel(segment));
    }
    function selectedSegmentIsBreakdown() {
      const segment = selectedSegmentRow();
      return !!(segment && rawText(segment.segment_column).trim());
    }
    function periodRowMatchesCurrentSegment(row) {
      const activeColumns = SEGMENT_COLUMNS.filter((column) => state.segmentFilters[column]);
      if (activeColumns.length) {
        return matchesSegmentFilters(row, state.segmentFilters, activeColumns);
      }
      return state.segment === "__all__" || segmentKey(row) === state.segment;
    }
    function periodOptionsForCurrentScope() {
      const segment = selectedSegmentRow();
      const sourceRows = segment
        ? selectedSegmentIsCascade()
          ? periodSegmentCascadeRowsRaw
          : selectedSegmentIsBreakdown()
            ? periodSegmentBreakdownRowsRaw
            : periodSegmentRowsRaw
        : periodRowsRaw;
      const availableKeys = new Set(
        sourceRows
          .filter((row) => !segment || periodRowMatchesCurrentSegment(row))
          .filter(hasPeriodValue)
          .map(periodKey)
      );
      return periodOptions.filter((option) => availableKeys.has(option.key));
    }
    function selectedPeriodRow() {
      if (state.period === "__all__") return null;
      const segment = selectedSegmentRow();
      if (segment) {
        const sourceRows = selectedSegmentIsCascade()
          ? periodSegmentCascadeRowsRaw
          : selectedSegmentIsBreakdown()
            ? periodSegmentBreakdownRowsRaw
            : periodSegmentRowsRaw;
        return sourceRows.find((row) => periodRowMatchesCurrentSegment(row) && periodKey(row) === state.period) || null;
      }
      return periodRowsRaw.find((row) => periodKey(row) === state.period) || null;
    }
    function currentSummary() {
      if (state.period !== "__all__") return selectedPeriodRow() || {};
      return selectedSegmentRow() || (isObj(REPORT.summary) ? REPORT.summary : {});
    }
    function currentConfusion() {
      const period = selectedPeriodRow();
      if (state.period !== "__all__") return period && isObj(period.confusion_matrix) ? period.confusion_matrix : {};
      if (period && isObj(period.confusion_matrix)) return period.confusion_matrix;
      const segment = selectedSegmentRow();
      if (segment && isObj(segment.confusion_matrix)) return segment.confusion_matrix;
      return isObj(REPORT.confusion_matrix) ? REPORT.confusion_matrix : {};
    }
    function currentTrendRows() {
      if (!Object.keys(state.segmentFilters).length && state.segment === "__all__") return periodRows;
      const segment = selectedSegmentRow();
      if (!segment) return [];
      const sourceRows = selectedSegmentIsCascade()
        ? periodSegmentCascadeRows
        : selectedSegmentIsBreakdown()
          ? periodSegmentBreakdownRows
          : periodSegmentRows;
      const scoped = sourceRows.filter(periodRowMatchesCurrentSegment);
      return scoped.length ? scoped : periodRows;
    }
    function scopeLabel() {
      const segment = selectedSegmentRow();
      const scopeSegmentLabel = segment ? "Segmento \xB7 " + segmentLabel(segment) : "General";
      if (state.period === "__all__") return scopeSegmentLabel;
      const period = periodOptions.find((option) => option.key === state.period)?.label || state.period;
      return scopeSegmentLabel + " \xB7 " + period;
    }
    function trendScopeLabel() {
      const segment = selectedSegmentRow();
      return segment ? "Segmento \xB7 " + segmentLabel(segment) : "General";
    }
    function tone(key, value) {
      const number = numeric(value);
      const lower = key.toLowerCase();
      if (number === null) return "";
      const strong = ["auc", "precision", "recall", "f1_score", "accuracy"].includes(lower);
      if (strong) return number >= .8 ? "good" : number >= .65 ? "warn" : "bad";
      if (lower === "gini") return number >= .6 ? "good" : number >= .35 ? "warn" : "bad";
      if (lower === "ks") return number >= .45 ? "good" : number >= .25 ? "warn" : "bad";
      return "";
    }
    function renderMetricCard(key, value, prominent = false) {
      const bar = numeric(value) !== null && key !== "rows" && key !== "engine"
        ? '<div class="bar"><i style="width:' + progress(value, 1) + '%"></i></div>'
        : "";
      return '<div class="card ' + tone(key, value) + '"><div class="label">' + html(METRIC_LABELS[key] || key.replace(/_/g, " ")) + '</div><div class="value">' + html(metricValue(key, value)) + '</div>' + (METRIC_HINTS[key] ? '<div class="hint">' + html(METRIC_HINTS[key]) + '</div>' : "") + bar + '</div>';
    }
    function renderVerdict(summary) {
      const auc = numeric(summary.auc);
      const ks = numeric(summary.ks);
      const hasAuc = auc !== null;
      const hasKs = ks !== null;
      const hasSignalMetric = hasAuc || hasKs;
      const cls = hasSignalMetric && (!hasAuc || auc >= .8) && (!hasKs || ks >= .35)
        ? "good"
        : (hasAuc && auc >= .65) || (hasKs && ks >= .25)
          ? "warn"
          : "bad";
      const text = cls === "good" ? "Modelo s\xF3lido \xB7 Separaci\xF3n y ranking en buen nivel." : cls === "warn" ? "Revisar calibraci\xF3n \xB7 Hay se\xF1al \xFAtil, pero conviene revisar cortes y estabilidad." : "Requiere atenci\xF3n \xB7 Las m\xE9tricas principales est\xE1n bajas para uso operativo.";
      document.getElementById("verdict").className = "verdict " + cls;
      document.getElementById("verdict").textContent = text;
    }
    function renderSegmentSelect() {
      const target = document.getElementById("segmentControls");
      if (!target) return;
      if (!segmentOptions.length) {
        target.innerHTML = '<div class="empty" style="padding:12px">Sin segmentos.</div>';
        return;
      }
      if (!hasSegmentFacets && hasSegmentCascade) {
        target.innerHTML =
          '<button type="button" class="segmentReset ' + (state.segment === "__all__" ? "active" : "") + '" id="segmentReset">Todo</button>' +
          SEGMENT_COLUMNS.map((column, index) => {
            const selectedValue = state.segmentFilters[column] || "";
            const pathColumns = SEGMENT_COLUMNS.slice(0, index + 1);
            const options = cascadeRowsForLevel(index + 1, false).filter((row) =>
              !state.compatibleOnly || matchesSegmentFilters(row, state.segmentFilters, pathColumns)
            );
            return '<div class="segmentPick"><span>Segmento ' + (index + 1) + ' \xB7 ' + html(column) + '</span><select data-cascade-index="' + index + '"><option value="">Elegir</option>' + options.map((row) => {
              const value = segmentValueKey(row.segment_value);
              const parents = segmentParts(row).slice(0, Math.max(0, index)).map((part) => part.value).join(" \u203A ");
              return '<option value="' + html(segmentKey(row)) + '"' + (selectedValue === value && matchesSegmentFilters(row, state.segmentFilters, SEGMENT_COLUMNS.slice(0, index + 1)) ? " selected" : "") + '>' + html(segmentValueLabel(row.segment_value)) + (parents ? ' \xB7 ' + html(parents) : '') + ' \xB7 ' + html(metricValue("rows", row.rows)) + '</option>';
            }).join("") + '</select></div>';
          }).join("");
        document.getElementById("segmentReset")?.addEventListener("click", () => {
          state.segment = "__all__";
          state.segmentFilters = {};
          render();
        });
        target.querySelectorAll("[data-cascade-index]").forEach((select) => {
          select.addEventListener("change", () => {
            const row = segmentCascadeRows.find((item) => segmentKey(item) === select.value);
            if (!row) {
              state.segment = "__all__";
              state.segmentFilters = {};
              render();
              return;
            }
            chooseCascadeRow(row);
          });
        });
        return;
      }
      if (hasSegmentBreakdown) {
        target.innerHTML =
          '<button type="button" class="segmentReset ' + (!Object.keys(state.segmentFilters).length ? "active" : "") + '" id="segmentReset">Todo</button>' +
          SEGMENT_COLUMNS.map((column, index) => {
            const selectedValue = state.segmentFilters[column] || "";
            const options = breakdownRowsForColumn(column).filter((row) =>
              !state.compatibleOnly || facetOptionState(column, row).compatible
            );
            return '<div class="segmentPick"><span>Segmento ' + (index + 1) + ' \xB7 ' + html(column) + '</span><select data-breakdown-column="' + html(column) + '"><option value="">Todos</option>' + options.map((row) => {
              const key = segmentValueKey(row.segment_value);
              const optionState = facetOptionState(column, row);
              const selected = selectedValue === key ? " selected" : "";
              const disabled = !optionState.compatible ? " disabled" : "";
              const detail = optionState.combinations ? " \xB7 " + optionState.combinations + " compatibles" : "";
              return '<option value="' + html(key) + '"' + selected + disabled + '>' + html(segmentValueLabel(row.segment_value)) + ' \xB7 ' + html(metricValue("rows", optionState.count)) + detail + '</option>';
            }).join("") + '</select></div>';
          }).join("");
        document.getElementById("segmentReset")?.addEventListener("click", () => {
          state.segment = "__all__";
          state.segmentFilters = {};
          render();
        });
        target.querySelectorAll("[data-breakdown-column]").forEach((select) => {
          select.addEventListener("change", () => {
            const column = select.getAttribute("data-breakdown-column") || "";
            const filters = { ...state.segmentFilters };
            if (select.value) filters[column] = select.value;
            else delete filters[column];
            applyIndependentSegmentFilters(filters);
          });
        });
        return;
      }
      if (!hasSegmentHierarchy) {
        target.innerHTML = '<select id="segmentSelect"><option value="__all__">General</option>' + segmentOptions.map((option) => '<option value="' + html(option.key) + '">' + html(option.label) + '</option>').join("") + '</select>';
        const select = document.getElementById("segmentSelect");
        select.value = state.segment;
        select.onchange = () => {
          state.segment = select.value;
          state.segmentFilters = {};
          render();
        };
        return;
      }
      target.innerHTML =
        '<button type="button" class="segmentReset ' + (state.segment === "__all__" ? "active" : "") + '" id="segmentReset">General</button>' +
        SEGMENT_COLUMNS.map((column, index) => {
          const selectedValue = state.segmentFilters[column] || "";
          const options = segmentDimensionOptions(index, false).filter((option) =>
            !state.compatibleOnly || segmentDimensionOptionCompatible(column, option.key)
          );
          return '<div class="segmentPick"><span>Segmento ' + (index + 1) + ' \xB7 ' + html(column) + '</span><select data-segment-index="' + index + '"><option value="">Elegir</option>' + options.map((option) => '<option value="' + html(option.key) + '"' + (selectedValue === option.key ? " selected" : "") + '>' + html(option.label) + ' \xB7 ' + option.count + '</option>').join("") + '</select></div>';
        }).join("");
      document.getElementById("segmentReset")?.addEventListener("click", () => {
        state.segment = "__all__";
        state.segmentFilters = {};
        render();
      });
      target.querySelectorAll("[data-segment-index]").forEach((select) => {
        select.addEventListener("change", () => {
          const index = Number(select.getAttribute("data-segment-index") || 0);
          const value = select.value || "";
          if (!value) {
            state.segment = "__all__";
            state.segmentFilters = {};
            render();
            return;
          }
          chooseSegmentDimension(index, value);
        });
      });
    }
    function renderPeriodSelect() {
      const select = document.getElementById("periodSelect");
      const scopedOptions = periodOptionsForCurrentScope();
      if (state.period !== "__all__" && !periodOptions.some((option) => option.key === state.period)) {
        state.period = "__all__";
      }
      const scopedKeys = new Set(scopedOptions.map((option) => option.key));
      const hasSegmentFilters = Object.keys(state.segmentFilters).length > 0 || state.segment !== "__all__";
      const visibleOptions = state.compatibleOnly && hasSegmentFilters ? scopedOptions : periodOptions;
      select.innerHTML = '<option value="__all__">Todos los per\xEDodos</option>' + visibleOptions.map((option) =>
        '<option value="' + html(option.key) + '" data-compatible="' + (scopedKeys.has(option.key) ? "true" : "false") + '">' + html(option.label) + '</option>'
      ).join("");
      select.value = state.period;
      select.onchange = () => { state.period = select.value; render(); };
    }
    function renderCompatibilityToggle() {
      const toggle = document.getElementById("compatibleOnlyToggle");
      if (!toggle) return;
      toggle.classList.toggle("active", state.compatibleOnly);
      toggle.setAttribute("aria-checked", state.compatibleOnly ? "true" : "false");
      toggle.onclick = () => {
        state.compatibleOnly = !state.compatibleOnly;
        render();
      };
      const hint = document.getElementById("filterSidebarHint");
      if (hint) {
        hint.textContent = state.compatibleOnly
          ? "Solo se muestran posibilidades compatibles con el corte activo."
          : "Todas las dimensiones permanecen visibles. La selecci\xF3n activa se resalta sin ocultar las dem\xE1s posibilidades.";
      }
    }
    function renderMetricTabs() {
      const available = TREND_METRICS.filter((metric) => currentTrendRows().some((row) => numeric(row[metric]) !== null));
      if (!available.includes(state.metric)) state.metric = available[0] || "auc";
      document.getElementById("trendPanel").hidden = available.length === 0;
      document.getElementById("metricTabs").innerHTML = available.map((metric) =>
        '<button type="button" class="' + (state.metric === metric ? "active" : "") + '" data-metric="' + html(metric) + '">' + html(METRIC_LABELS[metric] || metric) + '</button>'
      ).join("");
      document.querySelectorAll("[data-metric]").forEach((button) => button.addEventListener("click", () => {
        state.metric = button.getAttribute("data-metric") || "auc";
        render();
      }));
    }
    function renderMatrix(confusion) {
      const hasConfusion = isObj(confusion) && ["tp", "fp", "tn", "fn"].some((key) => hasMetric(confusion, key));
      document.getElementById("matrixPanel").hidden = !hasConfusion;
      if (!hasConfusion) return;
      const tp = numeric(confusion.tp) || 0, fp = numeric(confusion.fp) || 0, fn = numeric(confusion.fn) || 0, tn = numeric(confusion.tn) || 0;
      const total = tp + fp + fn + tn;
      const percentage = (value) => Math.max(0, Math.min(100, total > 0 ? (value / total) * 100 : 0));
      const matrixCell = (key, label, value, detail, className = "") => {
        const share = percentage(value);
        return '<div class="matrixCell ' + className + '" data-confusion-cell="' + key + '" data-confusion-percentage="' + share.toFixed(1) + '">' +
          '<div class="label">' + label + '</div>' +
          '<div class="matrixValueRow"><div class="value">' + value.toLocaleString("es-CO") + '</div><div class="matrixShare">' + share.toFixed(1).replace(".", ",") + '% del total</div></div>' +
          '<div class="matrixShareTrack" aria-hidden="true"><i style="width:' + share + '%"></i></div>' +
          '<div class="hint">' + detail + '</div></div>';
      };
      document.getElementById("matrixTotal").textContent = total.toLocaleString("es-CO") + " casos";
      document.getElementById("matrixScope").textContent = scopeLabel();
      document.getElementById("matrix").innerHTML =
        '<div></div><div class="axis">Pred 1</div><div class="axis">Pred 0</div>' +
        '<div class="axis">Real 1</div>' +
        matrixCell("tp", "TP", tp, "Real 1 / Pred 1", "good") +
        matrixCell("fn", "FN", fn, "Real 1 / Pred 0", "bad") +
        '<div class="axis">Real 0</div>' +
        matrixCell("fp", "FP", fp, "Real 0 / Pred 1", "warn") +
        matrixCell("tn", "TN", tn, "Real 0 / Pred 0");
    }
    function periodLabel(row) { return periodValue(row) || "Sin periodo"; }
    function periodKey(row) { return periodValue(row) || "__empty_period__"; }
    function renderTrend() {
      const metric = state.metric;
      const sorted = currentTrendRows().filter((row) => numeric(row[metric]) !== null).sort((a, b) => periodLabel(a).localeCompare(periodLabel(b), undefined, { numeric: true, sensitivity: "base" }));
      document.getElementById("trendHint").textContent = "Evoluci\xF3n de " + (METRIC_LABELS[metric] || metric) + " para " + trendScopeLabel().toLowerCase() + ".";
      if (!sorted.length) {
        document.getElementById("trendChart").innerHTML = '<div class="empty">No hay per\xEDodos con la m\xE9trica seleccionada.</div>';
        document.getElementById("trendStats").innerHTML = "";
        return;
      }
      const values = sorted.map((row) => numeric(row[metric]) || 0);
      const latest = values[values.length - 1];
      const previous = values.length > 1 ? values[values.length - 2] : null;
      const delta = previous == null ? null : latest - previous;
      const width = Math.max(1080, sorted.length * 104 + 110), height = 310;
      const responsiveMinWidth = sorted.length > 18 ? Math.min(width, sorted.length * 72 + 110) : 0;
      const pad = { left: 66, right: 28, top: 36, bottom: 88 };
      const min = Math.min(...values, 0), max = Math.max(...values, 1), span = Math.max(.0001, max - min);
      const points = sorted.map((row, index) => {
        const x = sorted.length === 1
          ? pad.left + (width - pad.left - pad.right) / 2
          : pad.left + (index / (sorted.length - 1)) * (width - pad.left - pad.right);
        const value = numeric(row[metric]) || 0;
        const y = pad.top + (1 - (value - min) / span) * (height - pad.top - pad.bottom);
        return { x, y, value, label: periodLabel(row), key: periodKey(row) };
      });
      const line = points.map((point, index) => (index ? "L " : "M ") + point.x.toFixed(1) + " " + point.y.toFixed(1)).join(" ");
      const area = points.length > 1
        ? line + " L " + points[points.length - 1].x.toFixed(1) + " " + (height - pad.bottom) + " L " + points[0].x.toFixed(1) + " " + (height - pad.bottom) + " Z"
        : "";
      const selectedBand = points.filter((point) => state.period !== "__all__" && point.key === state.period).map((point) => {
        const x = Math.max(pad.left, point.x - 36);
        const bandWidth = Math.min(72, width - pad.right - x);
        return '<rect x="' + x + '" y="' + pad.top + '" width="' + bandWidth + '" height="' + (height - pad.top - pad.bottom) + '" rx="8" fill="#a8662d" opacity=".09"/>';
      }).join("");
      const ticks = Array.from({ length: 5 }, (_, i) => max - (i / 4) * span);
      document.getElementById("trendChart").innerHTML = '<svg viewBox="0 0 ' + width + ' ' + height + '" width="100%" preserveAspectRatio="xMinYMin meet" style="min-width:' + responsiveMinWidth + 'px" role="img" aria-label="Tendencia por per\xEDodo" data-period-count="' + sorted.length + '" data-series-color="brand-copper">' +
        '<defs><linearGradient id="fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#a8662d" stop-opacity=".22"/><stop offset="100%" stop-color="#a8662d" stop-opacity=".02"/></linearGradient></defs>' +
        ticks.map((value) => { const y = pad.top + (1 - (value - min) / span) * (height - pad.top - pad.bottom); return '<line x1="' + pad.left + '" x2="' + (width - pad.right) + '" y1="' + y + '" y2="' + y + '" stroke="#d8e1ee" stroke-dasharray="4 8"/><text x="' + (pad.left - 12) + '" y="' + (y + 4) + '" text-anchor="end" fill="#75839a" font-size="11" font-weight="800">' + html(metricValue(metric, value)) + '</text>'; }).join("") +
        '<line x1="' + pad.left + '" x2="' + pad.left + '" y1="' + pad.top + '" y2="' + (height - pad.bottom) + '" stroke="#d8e1ee"/><line x1="' + pad.left + '" x2="' + (width - pad.right) + '" y1="' + (height - pad.bottom) + '" y2="' + (height - pad.bottom) + '" stroke="#d8e1ee"/>' +
        selectedBand + (area ? '<path d="' + area + '" fill="url(#fill)"/>' : '') + '<path d="' + line + '" fill="none" stroke="#a8662d" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>' +
        points.map((point) => { const active = state.period !== "__all__" && point.key === state.period; return '<g data-backtesting-period="' + html(point.key) + '" data-selected="' + (active ? 'true' : 'false') + '"><line x1="' + point.x + '" x2="' + point.x + '" y1="' + pad.top + '" y2="' + (height - pad.bottom) + '" stroke="#d8e1ee" stroke-dasharray="2 10"/><circle cx="' + point.x + '" cy="' + point.y + '" r="' + (active ? 7 : 5) + '" fill="' + (active ? '#7c451d' : '#a8662d') + '" stroke="#fff" stroke-width="2"/><text x="' + point.x + '" y="' + Math.max(16, point.y - 12) + '" text-anchor="middle" fill="#172033" font-size="11" font-weight="850">' + html(metricValue(metric, point.value)) + '</text><text x="' + point.x + '" y="' + (height - pad.bottom + 28) + '" transform="rotate(-35 ' + point.x + ' ' + (height - pad.bottom + 28) + ')" text-anchor="end" fill="#75839a" font-size="11" font-weight="800">' + html(point.label) + '</text></g>'; }).join("") +
        '<text x="' + pad.left + '" y="' + (pad.top - 14) + '" fill="#75839a" font-size="10" font-weight="850">VALOR</text><text x="' + (width - pad.right) + '" y="' + (height - 10) + '" text-anchor="end" fill="#75839a" font-size="10" font-weight="850">PER\xCDODO</text></svg>';
      const average = values.reduce((total, value) => total + value, 0) / values.length;
      document.getElementById("trendStats").innerHTML = renderMetricCard("ultimo_periodo", latest) + renderMetricCard("cambio_reciente", delta == null ? "NULL" : delta) + renderMetricCard("promedio_historico", average) + renderMetricCard("rango_observado", Math.max(...values) - Math.min(...values));
    }
    function renderPopulation() {
      const sorted = currentTrendRows().filter((row) => numeric(row.rows) !== null).sort((a, b) => periodLabel(a).localeCompare(periodLabel(b), undefined, { numeric: true, sensitivity: "base" }));
      document.getElementById("populationPanel").hidden = sorted.length === 0;
      if (!sorted.length) return;
      const values = sorted.map((row) => Math.max(0, numeric(row.rows) || 0));
      const max = Math.max(...values, 1), min = Math.min(...values), total = values.reduce((sum, value) => sum + value, 0);
      const average = total / values.length;
      const spread = max - min;
      const domainPadding = spread > 0 ? Math.max(spread * .16, max * .008) : Math.max(max * .04, 1);
      const domainMin = Math.max(0, min - domainPadding), domainMax = Math.max(domainMin + 1, max + domainPadding);
      const domainSpan = domainMax - domainMin;
      const width = Math.max(1080, sorted.length * 96 + 116), height = 280;
      const responsiveMinWidth = sorted.length > 18 ? Math.min(width, sorted.length * 68 + 116) : 0;
      const pad = { left: 76, right: 28, top: 40, bottom: 82 };
      const plotHeight = height - pad.top - pad.bottom, plotWidth = width - pad.left - pad.right;
      const volumePoints = sorted.map((row, index) => {
        const x = sorted.length === 1 ? pad.left + plotWidth / 2 : pad.left + (index / (sorted.length - 1)) * plotWidth;
        const value = values[index], y = pad.top + (1 - (value - domainMin) / domainSpan) * plotHeight;
        return { row, key: periodKey(row), label: periodLabel(row), value, x, y };
      });
      const volumeLine = volumePoints.map((point, index) => (index ? "L " : "M ") + point.x.toFixed(1) + " " + point.y.toFixed(1)).join(" ");
      document.getElementById("volumeChart").innerHTML = '<svg viewBox="0 0 ' + width + ' ' + height + '" width="100%" preserveAspectRatio="xMinYMin meet" style="min-width:' + responsiveMinWidth + 'px" role="img" aria-label="Registros por per\xEDodo" data-period-count="' + sorted.length + '" data-chart-type="line">' +
        [0, .5, 1].map((ratio) => { const value = domainMax - ratio * domainSpan, y = pad.top + ratio * plotHeight; return '<line x1="' + pad.left + '" x2="' + (width - pad.right) + '" y1="' + y + '" y2="' + y + '" stroke="#d8e1ee" stroke-dasharray="4 8"/><text x="' + (pad.left - 10) + '" y="' + (y + 4) + '" text-anchor="end" fill="#75839a" font-size="10" font-weight="800">' + html(metricValue("rows", value)) + '</text>'; }).join("") +
        volumePoints.map((point) => { const active = state.period !== "__all__" && point.key === state.period; return '<g data-backtesting-period="' + html(point.key) + '" data-selected="' + (active ? 'true' : 'false') + '">' + (active ? '<rect x="' + Math.max(pad.left, point.x - 32) + '" y="' + (pad.top - 16) + '" width="64" height="' + (plotHeight + 34) + '" rx="8" fill="#a8662d" opacity=".08"/>' : '') + '<line x1="' + point.x + '" x2="' + point.x + '" y1="' + pad.top + '" y2="' + (height - pad.bottom) + '" stroke="#d8e1ee" stroke-dasharray="2 10"/><text x="' + point.x + '" y="' + Math.max(16, point.y - 11) + '" text-anchor="middle" fill="#172033" font-size="9" font-weight="850">' + html(metricValue("rows", point.value)) + '</text><text x="' + point.x + '" y="' + (height - pad.bottom + 27) + '" transform="rotate(-35 ' + point.x + ' ' + (height - pad.bottom + 27) + ')" text-anchor="end" fill="' + (active ? '#7c451d' : '#75839a') + '" font-size="10" font-weight="800">' + html(point.label) + '</text></g>'; }).join("") +
        '<path d="' + volumeLine + '" fill="none" stroke="#0ea5e9" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>' +
        volumePoints.map((point) => { const active = state.period !== "__all__" && point.key === state.period; return '<circle cx="' + point.x + '" cy="' + point.y + '" r="' + (active ? 6 : 4.5) + '" fill="' + (active ? '#a8662d' : '#0ea5e9') + '" stroke="#fff" stroke-width="2" pointer-events="none"/>'; }).join("") + '</svg>';
      document.getElementById("volumeStats").innerHTML = renderMetricCard("registros_totales", total) + renderMetricCard("promedio_por_periodo", total / values.length);
      const composition = sorted.filter((row) => numeric(row.positive_rate) !== null || numeric(row.negative_rate) !== null);
      document.getElementById("compositionPanel").hidden = composition.length === 0;
      if (!composition.length) {
        document.getElementById("compositionChart").innerHTML = "";
        document.getElementById("compositionStats").innerHTML = "";
        return;
      }
      const compositionPoints = composition.map((row) => {
        const negativeRaw = numeric(row.negative_rate), positiveRaw = numeric(row.positive_rate);
        let positive = Math.max(0, Math.min(1, positiveRaw ?? (negativeRaw == null ? 0 : 1 - negativeRaw)));
        let negative = Math.max(0, Math.min(1, negativeRaw ?? 1 - positive));
        const rateTotal = positive + negative;
        if (rateTotal > 0 && Math.abs(rateTotal - 1) > .0001) { positive /= rateTotal; negative /= rateTotal; }
        return { row, key: periodKey(row), label: periodLabel(row), positive, negative };
      });
      const averagePositive = compositionPoints.reduce((sum, point) => sum + point.positive, 0) / compositionPoints.length;
      const minimumPositive = Math.min(...compositionPoints.map((point) => point.positive));
      const maximumPositive = Math.max(...compositionPoints.map((point) => point.positive));
      const compositionWidth = Math.max(1080, compositionPoints.length * 104 + 116), compositionHeight = 310;
      const compositionMinWidth = compositionPoints.length > 18
        ? Math.min(compositionWidth, compositionPoints.length * 72 + 116)
        : 0;
      const compositionPad = { left: 62, right: 28, top: 58, bottom: 60 };
      const compositionPlotHeight = compositionHeight - compositionPad.top - compositionPad.bottom;
      const compositionPlotWidth = compositionWidth - compositionPad.left - compositionPad.right;
      const compositionSlot = compositionPlotWidth / compositionPoints.length;
      const compositionBarWidth = Math.min(58, compositionSlot * .58);
      const compositionLine = compositionPoints.map((point, index) => {
        const x = compositionPad.left + index * compositionSlot + compositionSlot / 2;
        const y = compositionPad.top + (1 - point.positive) * compositionPlotHeight;
        return (index ? "L " : "M ") + x.toFixed(1) + " " + y.toFixed(1);
      }).join(" ");
      document.getElementById("compositionAverage").textContent = "Promedio positivo " + (averagePositive * 100).toFixed(1) + "%";
      document.getElementById("compositionChart").innerHTML = '<svg viewBox="0 0 ' + compositionWidth + ' ' + compositionHeight + '" width="100%" preserveAspectRatio="xMinYMin meet" style="min-width:' + compositionMinWidth + 'px" role="img" aria-label="Composici\xF3n del target por per\xEDodo" data-period-count="' + compositionPoints.length + '" data-series-color="brand-copper">' +
        [0, .5, 1].map((ratio) => { const y = compositionPad.top + ratio * compositionPlotHeight, label = Math.round((1 - ratio) * 100); return '<line x1="' + compositionPad.left + '" x2="' + (compositionWidth - compositionPad.right) + '" y1="' + y + '" y2="' + y + '" stroke="#d8e1ee" ' + (ratio === .5 ? 'stroke-dasharray="4 7"' : '') + '/><text x="' + (compositionPad.left - 10) + '" y="' + (y + 4) + '" text-anchor="end" fill="#75839a" font-size="10" font-weight="800">' + label + '%</text>'; }).join("") +
        compositionPoints.map((point, index) => {
          const x = compositionPad.left + index * compositionSlot + (compositionSlot - compositionBarWidth) / 2;
          const positiveHeight = point.positive * compositionPlotHeight, negativeHeight = point.negative * compositionPlotHeight;
          const positiveY = compositionPad.top + compositionPlotHeight - positiveHeight;
          const active = state.period !== "__all__" && point.key === state.period;
          const negativeLabelInside = negativeHeight >= 26, positiveLabelInside = positiveHeight >= 26;
          const negativeLabelY = negativeLabelInside ? compositionPad.top + negativeHeight / 2 + 3 : compositionPad.top - 10;
          const positiveLabelY = positiveLabelInside ? positiveY + positiveHeight / 2 + 3 : compositionPad.top + compositionPlotHeight + 15;
          return '<g data-composition-period="' + html(point.key) + '" data-selected="' + (active ? 'true' : 'false') + '">' +
            (active ? '<rect x="' + (x - 12) + '" y="' + (compositionPad.top - 20) + '" width="' + (compositionBarWidth + 24) + '" height="' + (compositionPlotHeight + 46) + '" rx="9" fill="#a8662d" opacity=".08"/>' : '') +
            '<rect x="' + x + '" y="' + compositionPad.top + '" width="' + compositionBarWidth + '" height="' + negativeHeight + '" rx="5" fill="#94a3b8" opacity="' + (active ? 1 : .82) + '"/>' +
            '<rect x="' + x + '" y="' + positiveY + '" width="' + compositionBarWidth + '" height="' + positiveHeight + '" rx="5" fill="' + (active ? '#7c451d' : '#a8662d') + '"/>' +
            '<circle cx="' + (x + compositionBarWidth / 2) + '" cy="' + positiveY + '" r="' + (active ? 5 : 3.5) + '" fill="' + (active ? '#7c451d' : '#a8662d') + '" stroke="#fff" stroke-width="2"/>' +
            '<text x="' + (x + compositionBarWidth / 2) + '" y="' + negativeLabelY + '" text-anchor="middle" fill="' + (negativeLabelInside ? '#fff' : '#172033') + '" font-size="8.5" font-weight="850" data-composition-class="negative">N ' + (point.negative * 100).toFixed(1) + '%</text>' +
            '<text x="' + (x + compositionBarWidth / 2) + '" y="' + positiveLabelY + '" text-anchor="middle" fill="' + (positiveLabelInside ? '#fff' : '#7c451d') + '" font-size="8.5" font-weight="850" data-composition-class="positive">P ' + (point.positive * 100).toFixed(1) + '%</text>' +
            '<text x="' + (x + compositionBarWidth / 2) + '" y="' + (compositionHeight - 24) + '" text-anchor="middle" fill="' + (active ? '#7c451d' : '#75839a') + '" font-size="10" font-weight="800">' + html(point.label) + '</text>' +
            '<title>' + html(point.label + ' \xB7 ' + (point.positive * 100).toFixed(1) + '% positivos \xB7 ' + (point.negative * 100).toFixed(1) + '% negativos') + '</title></g>';
        }).join("") +
        '<path d="' + compositionLine + '" fill="none" stroke="#a8662d" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity=".9" pointer-events="none"/></svg>';
      const selectedCompositionIndex = state.period === "__all__" ? -1 : compositionPoints.findIndex((point) => point.key === state.period);
      const focusedCompositionIndex = selectedCompositionIndex >= 0 ? selectedCompositionIndex : compositionPoints.length - 1;
      const focusedComposition = compositionPoints[focusedCompositionIndex];
      const previousComposition = focusedCompositionIndex > 0 ? compositionPoints[focusedCompositionIndex - 1] : null;
      const focusedDelta = previousComposition ? (focusedComposition.positive - previousComposition.positive) * 100 : null;
      const focusedActive = state.period !== "__all__" && focusedComposition.key === state.period;
      document.getElementById("compositionStats").innerHTML =
        '<div class="compositionStat" data-backtesting-period="' + html(focusedComposition.key) + '" data-selected="' + (focusedActive ? 'true' : 'false') + '"><div class="label">' + (focusedActive ? 'Per\xEDodo seleccionado' : '\xDAltimo per\xEDodo') + '</div><div class="value">' + html(focusedComposition.label) + '</div></div>' +
        '<div class="compositionStat" data-backtesting-period="' + html(focusedComposition.key) + '" data-selected="' + (focusedActive ? 'true' : 'false') + '"><div class="label">Composici\xF3n observada</div><div class="compositionPair"><span class="positiveText">' + (focusedComposition.positive * 100).toFixed(1) + '% positivos</span><span>' + (focusedComposition.negative * 100).toFixed(1) + '% negativos</span></div></div>' +
        '<div class="compositionStat"><div class="label">Cambio vs. anterior</div><div class="value ' + (focusedDelta == null ? '' : focusedDelta >= 0 ? 'deltaUp' : 'deltaDown') + '">' + (focusedDelta == null ? 'Sin referencia' : (focusedDelta >= 0 ? '+' : '') + focusedDelta.toFixed(1) + ' p.p.') + '</div></div>' +
        '<div class="compositionStat"><div class="label">Rango positivo</div><div class="value">' + (minimumPositive * 100).toFixed(1) + '% \u2013 ' + (maximumPositive * 100).toFixed(1) + '%</div></div>';
    }
    function orderedColumns(tableRows) {
      const preferred = ["period", "periodo", "fecha", "date", SEGMENT_TABLE_COLUMN, "segment_level", "segment_column", "segment_value", "parent_group", "rows", "auc", "gini", "ks", "precision", "recall", "f1_score", "accuracy", "positive_rate", "negative_rate", "engine", "tp", "fp", "tn", "fn"];
      const hidden = new Set(["group", "confusion_matrix", ...LEGACY_DECILE_COLUMNS, ...SEGMENT_COLUMNS]);
      const seen = new Set(tableRows.flatMap((row) => Object.keys(row)));
      return preferred.filter((column) => seen.has(column) && !hidden.has(column)).concat(Array.from(seen).filter((column) => !preferred.includes(column) && !hidden.has(column)).sort());
    }
    function renderTable(id, tableRows, columns, barColumns = [], withIndex = false) {
      const target = document.getElementById(id);
      if (!tableRows.length || !columns.length) { target.innerHTML = '<tbody><tr><td><div class="empty">No hay filas para mostrar.</div></td></tr></tbody>'; return; }
      target.innerHTML = '<thead><tr>' + (withIndex ? '<th>#</th>' : '') + columns.map((column) => '<th>' + html(columnLabel(column)) + '</th>').join("") + '</tr></thead><tbody>' +
        tableRows.map((row, rowIndex) => '<tr>' + (withIndex ? '<td>' + (rowIndex + 1) + '</td>' : '') + columns.map((column) => {
          const raw = row[column];
          if (barColumns.includes(column)) {
            return '<td><div class="miniBar"><div class="miniTrack"><i style="width:' + progress(raw, 1) + '%;background:' + (column === "bad_rate" ? "#f07184" : "#31b06d") + '"></i></div><span>' + html(metricValue(column, raw)) + '</span></div></td>';
          }
          if (column === SEGMENT_TABLE_COLUMN) return '<td>' + renderSegmentCell(row) + '</td>';
          return '<td>' + renderValueCell(column, raw) + '</td>';
        }).join("") + '</tr>').join("") + '</tbody>';
    }
    function render() {
      renderCompatibilityToggle();
      renderSegmentSelect();
      renderPeriodSelect();
      renderMetricTabs();
      const summary = currentSummary();
      renderVerdict(summary);
      document.getElementById("scopeBadge").textContent = scopeLabel();
      const primary = PRIMARY_METRICS.filter((key) => hasMetric(summary, key));
      document.getElementById("kpis").innerHTML = primary.length
        ? primary.map((key) => renderMetricCard(key, summary[key], true)).join("")
        : '<div class="empty">No hay m\xE9tricas principales seleccionadas para este reporte.</div>';
      const secondary = SECONDARY_METRICS.filter((key) => hasMetric(summary, key));
      document.getElementById("operationalMetrics").innerHTML = secondary.length
        ? secondary.map((key) => renderMetricCard(key, summary[key])).join("")
        : '<div class="empty">No hay indicadores operativos para este corte.</div>';
      renderMatrix(currentConfusion());
      renderTrend();
      renderPopulation();
      const aggregateSegmentRows = segmentRows.map(flatten);
      const aggregateCascadeRows = segmentCascadeRows.map(flatten);
      const aggregateBreakdownRows = segmentBreakdownRows.map(flatten);
      const selectedSegment = selectedSegmentRow();
      const selectedSegmentCascade = selectedSegmentIsCascade();
      const selectedSegmentBreakdown = !!(!selectedSegmentCascade && selectedSegment && rawText(selectedSegment.segment_column).trim());
      const cascadeRowsForActivePeriod = state.period === "__all__"
        ? aggregateCascadeRows
        : periodSegmentCascadeRows.filter((row) => periodKey(row) === state.period);
      const cascadeDepth = selectedSegmentCascade && selectedSegment ? segmentLevel(selectedSegment) : selectedCascadeDepth();
      const cascadeTableLevel = Math.min(Math.max(cascadeDepth + 1, 1), Math.max(SEGMENT_COLUMNS.length, 1));
      const cascadeParentColumns = SEGMENT_COLUMNS.slice(0, cascadeDepth);
      const selectedCascadeRows = selectedSegmentCascade
        ? cascadeRowsForActivePeriod.filter((row) => segmentKey(row) === state.segment)
        : [];
      const cascadeChildrenRows = hasSegmentCascade
        ? cascadeRowsForActivePeriod.filter((row) =>
          segmentLevel(row) === cascadeTableLevel &&
          matchesSegmentFilters(row, state.segmentFilters, cascadeParentColumns) &&
          segmentKey(row) !== state.segment
        )
        : [];
      const cascadeComparisonRows = [...selectedCascadeRows, ...cascadeChildrenRows];
      const hasActiveFacetFilters = hasSegmentFacets && Object.keys(state.segmentFilters).length > 0;
      const facetSourceRows = state.period === "__all__"
        ? aggregateSegmentRows
        : periodSegmentRows.filter((row) => periodKey(row) === state.period);
      const facetComparisonRows = facetSourceRows.filter((row) =>
        matchesSegmentFilters(row, state.segmentFilters, SEGMENT_COLUMNS)
      );
      const scopedAggregateRows = state.period === "__all__"
        ? state.segment === "__all__"
          ? [...aggregateBreakdownRows, ...aggregateSegmentRows]
           : (selectedSegmentBreakdown ? aggregateBreakdownRows : aggregateSegmentRows).filter((row) => segmentKey(row) === state.segment)
         : [];
      const scopedPeriodSegmentRows = state.segment === "__all__"
        ? [...periodSegmentBreakdownRows, ...periodSegmentRows]
        : (selectedSegmentBreakdown ? periodSegmentBreakdownRows : periodSegmentRows).filter((row) => periodRowMatchesCurrentSegment(row));
      const summaryRow = flatten(isObj(REPORT.summary) ? REPORT.summary : {});
      const comparisonBase = hasSegmentFacets
        ? hasActiveFacetFilters
          ? facetComparisonRows
          : (state.period === "__all__"
            ? aggregateBreakdownRows
            : periodSegmentBreakdownRows.filter((row) => periodKey(row) === state.period))
        : hasSegmentCascade
        ? cascadeComparisonRows
        : (periodSegmentRows.length || periodSegmentBreakdownRows.length)
          ? [...scopedAggregateRows, ...scopedPeriodSegmentRows]
          : periodRows.length
            ? [...(state.period === "__all__" ? [{ ...summaryRow, period: GENERAL_PERIOD_LABEL }] : []), ...periodRows]
            : scopedAggregateRows;
      const comparison = comparisonBase.filter((row) => state.period === "__all__" ? true : periodKey(row) === state.period);
      const comparisonHasSegments = hasSegmentFacets || hasSegmentCascade || periodSegmentRows.length > 0 || periodSegmentBreakdownRows.length > 0 || (!periodRows.length && (segmentRows.length > 0 || segmentBreakdownRows.length > 0));
      const comparisonRows = comparisonHasSegments ? withSegmentScope(comparison) : comparison;
      const columns = orderedColumns(comparisonRows);
      let comparisonTitle = "Comparativo por segmento";
      if (hasSegmentFacets) {
        comparisonTitle = hasActiveFacetFilters
          ? (state.period === "__all__" ? "Combinaciones del corte activo" : "Combinaciones del corte por per\xEDodo")
          : (state.period === "__all__" ? "Desagregaci\xF3n por segmento" : "Desagregaci\xF3n por segmento y per\xEDodo");
      } else if (hasSegmentCascade) {
        comparisonTitle = state.segment === "__all__"
          ? "Cascada de segmentos"
          : "Cascada de segmentos \xB7 " + scopeLabel().replace("Segmento \xB7 ", "");
      } else if (state.segment === "__all__") {
        comparisonTitle = periodSegmentRows.length || periodSegmentBreakdownRows.length
          ? (state.period === "__all__" ? "Desagregaci\xF3n y combinaciones de segmentos" : "Comparativo por per\xEDodo y segmento")
          : periodRows.length
            ? "M\xE9tricas por per\xEDodo"
            : "Comparativo por segmento";
      } else if (periodSegmentRows.length || periodSegmentBreakdownRows.length) {
        comparisonTitle = (state.period === "__all__" ? "Comparativo general y por per\xEDodo \xB7 " : "Comparativo por per\xEDodo \xB7 ") + scopeLabel().replace("Segmento \xB7 ", "");
      }
      document.getElementById("comparisonTitle").textContent = comparisonTitle;
      renderTable("comparisonTable", comparisonRows, columns, [], true);
    }
    render();
  <\/script>
</body>
</html>`}function ha(t,a){const s=a.trim()||"Reporte de backtesting";Pt(ba(t,{reportName:s}),`dagflow-backtesting-${xa(s)}`)}function fa(t){const a=new Date().toLocaleString("es-CO",{timeZone:Et,dateStyle:"medium",timeStyle:"short"}),s=Re(t);return`<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Dagflow \xB7 Reporte PSI</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #f6f8fb;
      --panel: #ffffff;
      --panel-soft: #f8fafc;
      --ink: #172033;
      --muted: #718096;
      --line: #d9e3f1;
      --brand: #2563eb;
      --brand-soft: #eaf1ff;
      --green: #21a76a;
      --green-soft: #eafaf1;
      --amber: #d89318;
      --amber-soft: #fff7df;
      --red: #df4960;
      --red-soft: #fff0f2;
      --shadow: 0 24px 80px rgba(18, 31, 54, .12);
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      color: var(--ink);
      background:
        radial-gradient(circle at 8% 0%, rgba(37, 99, 235, .16), transparent 340px),
        radial-gradient(circle at 86% 10%, rgba(33, 167, 106, .14), transparent 330px),
        var(--bg);
    }
    button, input, select { font: inherit; }
    button { cursor: pointer; }
    .page { width: min(1400px, calc(100% - 40px)); margin: 28px auto 52px; }
    .hero {
      border: 1px solid var(--line);
      border-radius: 28px;
      background: linear-gradient(135deg, rgba(255,255,255,.98), rgba(247,250,252,.92));
      box-shadow: var(--shadow);
      padding: 26px;
      overflow: hidden;
      position: relative;
    }
    .hero:after {
      content: "";
      position: absolute;
      inset: auto -80px -120px auto;
      width: 340px;
      height: 340px;
      border-radius: 999px;
      background: radial-gradient(circle, rgba(37, 99, 235, .14), transparent 62%);
      pointer-events: none;
    }
    .heroTop { position: relative; display: flex; align-items: flex-start; justify-content: space-between; gap: 22px; z-index: 1; }
    .eyebrow { color: var(--brand); font-size: 12px; font-weight: 900; letter-spacing: .18em; text-transform: uppercase; }
    h1 { margin: 8px 0 0; font-size: clamp(30px, 4.4vw, 52px); line-height: 1; letter-spacing: -.035em; }
    .subtitle { margin: 12px 0 0; max-width: 820px; color: var(--muted); font-size: 15px; line-height: 1.58; }
    .stamp { min-width: 230px; border: 1px solid var(--line); border-radius: 18px; background: rgba(255,255,255,.78); padding: 14px; color: var(--muted); font-size: 12px; backdrop-filter: blur(12px); }
    .stamp strong { display: block; margin-top: 4px; color: var(--ink); font-size: 15px; }
    .kpis { position: relative; z-index: 1; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-top: 24px; }
    .card, .panel {
      border: 1px solid var(--line);
      border-radius: 20px;
      background: rgba(255,255,255,.9);
      box-shadow: 0 14px 44px rgba(18, 31, 54, .07);
    }
    .card { padding: 16px; }
    .label { color: var(--muted); font-size: 11px; font-weight: 900; letter-spacing: .14em; text-transform: uppercase; }
    .value { margin-top: 8px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 30px; font-weight: 950; letter-spacing: -.03em; }
    .hint { margin-top: 6px; color: var(--muted); font-size: 12px; line-height: 1.45; }
    .toneStable { border-color: rgba(33, 167, 106, .45); background: linear-gradient(180deg, #fff, var(--green-soft)); }
    .toneWatch { border-color: rgba(216, 147, 24, .45); background: linear-gradient(180deg, #fff, var(--amber-soft)); }
    .toneAlert { border-color: rgba(223, 73, 96, .45); background: linear-gradient(180deg, #fff, var(--red-soft)); }
    .toneBrand { border-color: rgba(37, 99, 235, .35); background: linear-gradient(180deg, #fff, var(--brand-soft)); }
    .grid { display: grid; grid-template-columns: minmax(300px, .42fr) minmax(0, 1fr); gap: 16px; margin-top: 16px; }
    .panel { padding: 18px; }
    .panelHeader { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 16px; }
    h2 { margin: 0; font-size: 18px; letter-spacing: -.01em; }
    .panelHint { margin-top: 4px; color: var(--muted); font-size: 13px; line-height: 1.45; }
    .controls { display: grid; gap: 12px; }
    .control { border: 1px solid var(--line); border-radius: 14px; background: var(--panel-soft); padding: 10px 12px; }
    .control label { display: block; margin-bottom: 6px; color: var(--muted); font-size: 10px; font-weight: 900; letter-spacing: .14em; text-transform: uppercase; }
    select, input { width: 100%; border: 0; outline: 0; background: transparent; color: var(--ink); font-weight: 760; }
    .focusCards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .miniCard { border: 1px solid var(--line); border-radius: 16px; background: var(--panel-soft); padding: 12px; }
    .miniCard strong { display: block; margin-top: 6px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 21px; }
    .pill { display: inline-flex; align-items: center; justify-content: center; gap: 6px; border: 1px solid var(--line); border-radius: 999px; padding: 7px 10px; font-size: 12px; font-weight: 900; white-space: nowrap; }
    .pill.stable { border-color: rgba(33, 167, 106, .45); background: var(--green-soft); color: #147848; }
    .pill.watch { border-color: rgba(216, 147, 24, .45); background: var(--amber-soft); color: #8a5b08; }
    .pill.alert { border-color: rgba(223, 73, 96, .45); background: var(--red-soft); color: #a7293e; }
    .filters { display: flex; flex-wrap: wrap; gap: 8px; }
    .filterBtn { border: 1px solid var(--line); border-radius: 999px; background: var(--panel); color: var(--muted); padding: 8px 11px; font-size: 12px; font-weight: 900; }
    .filterBtn.active { border-color: var(--brand); background: var(--brand); color: white; }
    .chartWrap { min-height: 356px; overflow-x: auto; border: 1px solid var(--line); border-radius: 18px; background: linear-gradient(180deg, #ffffff, #f8fbff); padding: 12px; }
    .heatmap { overflow-x: auto; border: 1px solid var(--line); border-radius: 18px; background: var(--panel); }
    table { width: 100%; border-collapse: separate; border-spacing: 0; }
    th { position: sticky; top: 0; z-index: 1; background: #f4f7fb; color: var(--muted); font-size: 11px; font-weight: 950; letter-spacing: .12em; text-transform: uppercase; }
    th, td { border-bottom: 1px solid var(--line); padding: 10px; text-align: left; }
    tr:last-child td { border-bottom: 0; }
    .rowButton { border: 0; background: transparent; color: var(--ink); font-weight: 900; text-align: left; }
    .rowButton.active { color: var(--brand); }
    .cell { border-radius: 11px; padding: 9px 10px; text-align: center; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 12px; font-weight: 950; }
    .cell.stable { background: var(--green); color: white; }
    .cell.watch { background: #f5be43; color: #5c3a00; }
    .cell.alert { background: var(--red); color: white; }
    .twoCols { display: grid; grid-template-columns: 1.05fr .95fr; gap: 16px; margin-top: 16px; }
    .ranking { display: grid; gap: 10px; }
    .rankItem { border: 1px solid var(--line); border-radius: 16px; background: var(--panel-soft); padding: 12px; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: center; }
    .rankName { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-weight: 950; }
    .spark { width: 120px; height: 38px; }
    .periodCards { display: grid; gap: 10px; }
    .periodCard { border: 1px solid var(--line); border-radius: 16px; background: var(--panel-soft); padding: 12px; }
    .bar { height: 9px; overflow: hidden; border-radius: 999px; background: #e9eef6; }
    .bar i { display: block; height: 100%; border-radius: inherit; }
    .empty { border: 1px dashed var(--line); border-radius: 16px; padding: 28px; color: var(--muted); text-align: center; }
    @media (max-width: 980px) {
      .heroTop, .grid, .twoCols { grid-template-columns: 1fr; display: grid; }
      .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .stamp { min-width: 0; }
    }
    @media (max-width: 640px) {
      .page { width: min(100% - 20px, 1400px); margin-top: 12px; }
      .hero, .panel { padding: 14px; border-radius: 18px; }
      .kpis, .focusCards { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <main class="page">
    <section class="hero">
      <div class="heroTop">
        <div>
          <div class="eyebrow">Dagflow \xB7 Population Stability Index</div>
          <h1>Reporte PSI interactivo</h1>
          <p class="subtitle" id="verdictText">Explora la estabilidad de poblaci\xF3n por variable y periodo. El reporte es autosuficiente: puedes abrir este HTML sin tener Dagflow corriendo.</p>
        </div>
        <div class="stamp">
          Generado
          <strong>${a}</strong>
          <div style="margin-top:10px">Archivo exportado desde Dagflow Local</div>
        </div>
      </div>
      <div class="kpis" id="kpis"></div>
    </section>

    <section class="grid">
      <aside class="panel">
        <div class="panelHeader">
          <div>
            <h2>Diagn\xF3stico por variable</h2>
            <div class="panelHint">Selecciona una variable para leer su tendencia PSI.</div>
          </div>
        </div>
        <div class="controls">
          <div class="control">
            <label for="columnSelect">Variable</label>
            <select id="columnSelect"></select>
          </div>
          <div class="focusCards">
            <div class="miniCard"><div class="label">Estado</div><div id="focusRisk" style="margin-top:8px"></div></div>
            <div class="miniCard"><div class="label">PSI actual</div><strong id="focusLatest">0</strong></div>
            <div class="miniCard"><div class="label">Pico</div><strong id="focusPeak">0</strong><div class="hint" id="focusPeakPeriod"></div></div>
            <div class="miniCard"><div class="label">Cambio</div><strong id="focusDelta">0</strong><div class="hint">vs periodo previo</div></div>
          </div>
        </div>
      </aside>

      <section class="panel">
        <div class="panelHeader">
          <div>
            <h2>Tendencia individual</h2>
            <div class="panelHint" id="chartHint">PSI de la variable contra el periodo anterior.</div>
          </div>
          <div class="filters">
            <span class="pill stable">OK &lt; 0.10</span>
            <span class="pill watch">Revisar 0.10-0.25</span>
            <span class="pill alert">Alerta &gt;= 0.25</span>
          </div>
        </div>
        <div class="chartWrap" id="chart"></div>
      </section>
    </section>

    <section class="panel" style="margin-top:16px">
      <div class="panelHeader">
        <div>
          <h2>Mapa de calor variable-periodo</h2>
          <div class="panelHint">Haz clic en una fila para cambiar la variable del gr\xE1fico superior.</div>
        </div>
        <div class="filters">
          <button class="filterBtn active" data-filter="all">Todas</button>
          <button class="filterBtn" data-filter="alert">Alertas</button>
          <button class="filterBtn" data-filter="watch">Revisar</button>
          <button class="filterBtn" data-filter="stable">Estables</button>
        </div>
      </div>
      <div class="control" style="margin-bottom:12px">
        <label for="searchInput">Buscar variable</label>
        <input id="searchInput" placeholder="Ej. fecha, score, producto..." />
      </div>
      <div class="heatmap" id="heatmap"></div>
    </section>

    <section class="twoCols">
      <section class="panel">
        <div class="panelHeader">
          <div>
            <h2>Variables prioritarias</h2>
            <div class="panelHint">Ranking por mayor PSI hist\xF3rico y estado actual.</div>
          </div>
        </div>
        <div class="ranking" id="ranking"></div>
      </section>

      <section class="panel">
        <div class="panelHeader">
          <div>
            <h2>Periodos con mayor deriva</h2>
            <div class="panelHint">Cortes donde se concentraron los cambios m\xE1s fuertes.</div>
          </div>
        </div>
        <div class="periodCards" id="periods"></div>
      </section>
    </section>
  </main>

  <script>
    const REPORT = ${s};
    const state = { column: "", filter: "all", search: "" };
    const WATCH = 0.10;
    const ALERT = 0.25;
    const clean = (value) => value === null || value === undefined ? "" : String(value);
    const html = (value) => clean(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
    const attr = html;
    const rows = (value) => Array.isArray(value) ? value.filter((row) => row && typeof row === "object") : [];
    const numeric = (value) => {
      if (typeof value === "number" && Number.isFinite(value)) return value;
      if (typeof value === "string" && value.trim()) {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) return parsed;
      }
      return null;
    };
    const psi = (value) => Math.max(0, numeric(value) ?? 0);
    const fmt = (value) => {
      const number = numeric(value);
      if (number === null) return "0.0000";
      if (Math.abs(number) >= 10) return number.toFixed(2);
      if (Math.abs(number) >= 1) return number.toFixed(3);
      return number.toFixed(4);
    };
    const periodLabel = (value) => clean(value) || "Sin periodo";
    const risk = (value) => {
      const number = numeric(value) ?? 0;
      if (number >= ALERT) return "alert";
      if (number >= WATCH) return "watch";
      return "stable";
    };
    const riskLabel = (value) => {
      const kind = typeof value === "string" ? value : risk(value);
      return kind === "alert" ? "Alerta" : kind === "watch" ? "Revisar" : "Estable";
    };
    const riskTone = (value) => risk(value);
    const summary = REPORT && typeof REPORT.summary === "object" ? REPORT.summary : {};
    const columnRows = rows(REPORT.columns).filter((row) => Object.prototype.hasOwnProperty.call(row, "psi"));
    function buildTrends() {
      const grouped = new Map();
      const trendRows = rows(REPORT.period_trend);
      const actual = periodLabel(summary.actual_period);
      const expected = periodLabel(summary.expected_period || summary.reference_period);
      if (trendRows.length) {
        trendRows.forEach((periodRow) => {
          const period = periodLabel(periodRow.period || periodRow.actual_period);
          const reference = periodLabel(periodRow.expected_period || periodRow.reference_period);
          rows(periodRow.columns).forEach((columnRow) => {
            const column = clean(columnRow.column);
            if (!column) return;
            const points = grouped.get(column) || [];
            points.push({ period, reference, value: psi(columnRow.psi) });
            grouped.set(column, points);
          });
        });
      } else {
        columnRows.forEach((row) => {
          const column = clean(row.column);
          if (!column) return;
          grouped.set(column, [{ period: actual, reference: expected, value: psi(row.psi) }]);
        });
      }
      return Array.from(grouped.entries()).map(([column, points]) => {
        const latest = points[points.length - 1] || { period: actual, value: 0 };
        const peak = points.reduce((best, point) => point.value > best.value ? point : best, points[0] || latest);
        const average = points.reduce((total, point) => total + point.value, 0) / Math.max(1, points.length);
        return { column, points, latest: latest.value, latestPeriod: latest.period, peak: peak.value, peakPeriod: peak.period, average };
      }).sort((left, right) => right.peak - left.peak || right.latest - left.latest || left.column.localeCompare(right.column));
    }
    const trends = buildTrends();
    state.column = trends[0] ? trends[0].column : "";
    const maxPsi = numeric(summary.max_psi) ?? (trends[0] ? trends[0].peak : 0);
    const meanPsi = numeric(summary.mean_psi) ?? (trends.length ? trends.reduce((total, item) => total + item.latest, 0) / trends.length : 0);
    const alertColumns = numeric(summary.alert_columns) ?? trends.filter((item) => risk(item.latest) === "alert").length;
    const warningColumns = numeric(summary.warning_columns) ?? trends.filter((item) => risk(item.latest) === "watch").length;
    const stableColumns = Math.max(0, trends.length - alertColumns - warningColumns);
    const worstColumn = clean(summary.worst_column) || (trends[0] ? trends[0].column : "N/A");
    function currentTrend() {
      return trends.find((item) => item.column === state.column) || trends[0] || null;
    }
    function filteredTrends() {
      const search = state.search.trim().toLowerCase();
      return trends.filter((trend) => {
        const matchesFilter = state.filter === "all" || risk(trend.latest) === state.filter;
        const matchesSearch = !search || trend.column.toLowerCase().includes(search);
        return matchesFilter && matchesSearch;
      });
    }
    function kpi(label, value, hint, tone) {
      return '<div class="card tone' + tone + '"><div class="label">' + html(label) + '</div><div class="value">' + html(value) + '</div><div class="hint">' + html(hint) + '</div></div>';
    }
    function renderKpis() {
      document.getElementById("kpis").innerHTML =
        kpi("Variables", trends.length.toLocaleString("es-CO"), "Columnas evaluadas", "Brand") +
        kpi("En alerta", alertColumns.toLocaleString("es-CO"), "PSI >= 0.25", alertColumns ? "Alert" : "Stable") +
        kpi("Por revisar", warningColumns.toLocaleString("es-CO"), "0.10 <= PSI < 0.25", warningColumns ? "Watch" : "Stable") +
        kpi("PSI promedio", fmt(meanPsi), periodLabel(summary.expected_period || summary.reference_period) + " \u2192 " + periodLabel(summary.actual_period), risk(meanPsi) === "alert" ? "Alert" : risk(meanPsi) === "watch" ? "Watch" : "Stable");
      document.getElementById("verdictText").textContent = risk(maxPsi) === "alert"
        ? "Deriva fuerte detectada: " + worstColumn + " supera el umbral de alerta. Revisa cambios de poblaci\xF3n, definici\xF3n o fuente antes de usar este resultado."
        : risk(maxPsi) === "watch"
          ? "Deriva moderada: " + worstColumn + " requiere seguimiento antes de tomar decisiones."
          : "La distribuci\xF3n est\xE1 estable frente a los umbrales principales de PSI.";
    }
    function renderSelector() {
      const select = document.getElementById("columnSelect");
      select.innerHTML = trends.map((trend) => '<option value="' + attr(trend.column) + '">' + html(trend.column) + '</option>').join("");
      select.value = state.column;
      select.onchange = (event) => { state.column = event.target.value; render(); };
    }
    function renderFocus() {
      const trend = currentTrend();
      if (!trend) return;
      const previous = trend.points.length > 1 ? trend.points[trend.points.length - 2].value : null;
      const delta = previous === null ? null : trend.latest - previous;
      document.getElementById("focusRisk").innerHTML = '<span class="pill ' + riskTone(trend.latest) + '">' + riskLabel(trend.latest) + '</span>';
      document.getElementById("focusLatest").textContent = fmt(trend.latest);
      document.getElementById("focusPeak").textContent = fmt(trend.peak);
      document.getElementById("focusPeakPeriod").textContent = trend.peakPeriod;
      document.getElementById("focusDelta").textContent = delta === null ? "N/A" : (delta >= 0 ? "+" : "") + fmt(delta);
      document.getElementById("chartHint").textContent = "Tendencia PSI de " + trend.column + " contra el periodo anterior.";
    }
    function renderChart() {
      const trend = currentTrend();
      const target = document.getElementById("chart");
      if (!trend || !trend.points.length) {
        target.innerHTML = '<div class="empty">No hay tendencia disponible para esta variable.</div>';
        return;
      }
      const points = trend.points;
      const width = Math.max(900, points.length * 150 + 160);
      const height = 320;
      const pad = { left: 76, right: 42, top: 36, bottom: 70 };
      const max = Math.max(.3, trend.peak) * 1.1;
      const xFor = (index) => pad.left + (points.length === 1 ? (width - pad.left - pad.right) / 2 : (index / Math.max(1, points.length - 1)) * (width - pad.left - pad.right));
      const yFor = (value) => pad.top + (1 - Math.min(1, value / max)) * (height - pad.top - pad.bottom);
      const path = points.map((point, index) => (index ? "L " : "M ") + xFor(index).toFixed(1) + " " + yFor(point.value).toFixed(1)).join(" ");
      const thresholdLines = [WATCH, ALERT].filter((value) => value < max).map((threshold) => {
        const y = yFor(threshold);
        const color = threshold >= ALERT ? "#df4960" : "#d89318";
        return '<line x1="' + pad.left + '" x2="' + (width - pad.right) + '" y1="' + y + '" y2="' + y + '" stroke="' + color + '" stroke-dasharray="5 8" opacity=".35"/>';
      }).join("");
      const ticks = [0, max].map((tick) => {
        const y = yFor(tick);
        return '<line x1="' + pad.left + '" x2="' + (width - pad.right) + '" y1="' + y + '" y2="' + y + '" stroke="#d9e3f1" stroke-dasharray="' + (tick === 0 ? "0" : "5 8") + '"/><text x="' + (pad.left - 12) + '" y="' + (y + 4) + '" text-anchor="end" fill="#718096" font-size="11" font-weight="850">' + html(fmt(tick)) + '</text>';
      }).join("");
      target.innerHTML = '<svg viewBox="0 0 ' + width + ' ' + height + '" width="' + width + '" height="' + height + '" role="img" aria-label="Tendencia PSI">' +
        '<rect x="0" y="0" width="' + width + '" height="' + height + '" rx="18" fill="#f8fbff"/>' +
        thresholdLines + ticks +
        '<path d="' + path + '" fill="none" stroke="#2563eb" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>' +
        points.map((point, index) => {
          const x = xFor(index), y = yFor(point.value), tone = riskTone(point.value);
          const fill = tone === "alert" ? "#df4960" : tone === "watch" ? "#d89318" : "#21a76a";
          const labelX = index === 0 ? x + 28 : index === points.length - 1 ? x - 10 : x;
          const anchor = index === 0 ? "start" : index === points.length - 1 ? "end" : "middle";
          return '<line x1="' + x + '" x2="' + x + '" y1="' + pad.top + '" y2="' + (height - pad.bottom) + '" stroke="#d9e3f1" stroke-dasharray="2 10"/>' +
            '<circle cx="' + x + '" cy="' + y + '" r="8" fill="' + fill + '" stroke="#fff" stroke-width="3"/>' +
            '<text x="' + labelX + '" y="' + Math.max(18, y - 14) + '" text-anchor="' + anchor + '" fill="#172033" font-size="12" font-weight="950">' + html(fmt(point.value)) + '</text>' +
            '<text x="' + x + '" y="' + (height - pad.bottom + 26) + '" text-anchor="middle" fill="#526070" font-size="12" font-weight="850">' + html(point.period) + '</text>' +
            '<text x="' + x + '" y="' + (height - pad.bottom + 44) + '" text-anchor="middle" fill="#718096" font-size="10" font-weight="750">vs ' + html(point.reference) + '</text>';
        }).join("") +
        '</svg>';
    }
    function renderHeatmap() {
      const target = document.getElementById("heatmap");
      const visible = filteredTrends();
      const periods = Array.from(new Set(trends.flatMap((trend) => trend.points.map((point) => point.period))));
      if (!visible.length || !periods.length) {
        target.innerHTML = '<div class="empty">No hay variables para los filtros seleccionados.</div>';
        return;
      }
      target.innerHTML = '<table><thead><tr><th>Variable</th>' + periods.map((period) => '<th>' + html(period) + '</th>').join("") + '</tr></thead><tbody>' +
        visible.map((trend) => '<tr><td><button class="rowButton ' + (trend.column === state.column ? "active" : "") + '" data-column="' + attr(trend.column) + '">' + html(trend.column) + '</button><div class="hint">pico ' + html(fmt(trend.peak)) + " \xB7 " + html(riskLabel(trend.latest)) + '</div></td>' +
          periods.map((period) => {
            const point = trend.points.find((item) => item.period === period);
            return '<td>' + (point ? '<div class="cell ' + riskTone(point.value) + '">' + html(fmt(point.value)) + '</div>' : '<div class="cell" style="background:#eef3f9;color:#718096">-</div>') + '</td>';
          }).join("") + '</tr>').join("") + '</tbody></table>';
      target.querySelectorAll("[data-column]").forEach((button) => {
        button.addEventListener("click", () => { state.column = button.getAttribute("data-column") || state.column; render(); });
      });
    }
    function sparkline(points) {
      const width = 120, height = 38, max = Math.max(.3, ...points.map((point) => point.value));
      const xFor = (index) => points.length === 1 ? width / 2 : 5 + (index / Math.max(1, points.length - 1)) * (width - 10);
      const yFor = (value) => 5 + (1 - Math.min(1, value / max)) * (height - 10);
      const path = points.map((point, index) => (index ? "L " : "M ") + xFor(index).toFixed(1) + " " + yFor(point.value).toFixed(1)).join(" ");
      return '<svg class="spark" viewBox="0 0 ' + width + ' ' + height + '"><path d="' + path + '" fill="none" stroke="#2563eb" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
        points.map((point, index) => '<circle cx="' + xFor(index) + '" cy="' + yFor(point.value) + '" r="3.5" fill="' + (riskTone(point.value) === "alert" ? "#df4960" : riskTone(point.value) === "watch" ? "#d89318" : "#21a76a") + '" stroke="#fff" stroke-width="1.5"/>').join("") + '</svg>';
    }
    function renderRanking() {
      const target = document.getElementById("ranking");
      const visible = filteredTrends().slice(0, 12);
      target.innerHTML = visible.length ? visible.map((trend) => '<button class="rankItem" data-column="' + attr(trend.column) + '"><div><div class="rankName">' + html(trend.column) + '</div><div class="hint">actual ' + html(fmt(trend.latest)) + " \xB7 pico " + html(fmt(trend.peak)) + " \xB7 " + html(riskLabel(trend.latest)) + '</div></div><div>' + sparkline(trend.points) + '</div></button>').join("") : '<div class="empty">No hay variables para mostrar.</div>';
      target.querySelectorAll("[data-column]").forEach((button) => {
        button.addEventListener("click", () => { state.column = button.getAttribute("data-column") || state.column; render(); window.scrollTo({ top: 0, behavior: "smooth" }); });
      });
    }
    function renderPeriods() {
      const trendRows = rows(REPORT.period_trend).slice().sort((a, b) => psi(b.max_psi) - psi(a.max_psi)).slice(0, 7);
      const target = document.getElementById("periods");
      if (!trendRows.length) {
        target.innerHTML = '<div class="empty">No hay suficientes periodos para resumir deriva temporal.</div>';
        return;
      }
      target.innerHTML = trendRows.map((row) => {
        const value = psi(row.max_psi);
        const tone = riskTone(value);
        const width = Math.max(3, Math.min(100, (value / Math.max(maxPsi, .25)) * 100));
        return '<div class="periodCard"><div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px"><div><strong>' + html(periodLabel(row.period)) + '</strong><div class="hint">contra ' + html(periodLabel(row.expected_period)) + '</div></div><span class="pill ' + tone + '">' + html(fmt(value)) + '</span></div><div class="bar" style="margin-top:12px"><i style="width:' + width + '%;background:' + (tone === "alert" ? "var(--red)" : tone === "watch" ? "var(--amber)" : "var(--green)") + '"></i></div><div class="hint">Mayor movimiento: <strong>' + html(row.worst_column || "N/A") + '</strong> \xB7 ' + html(clean(row.alert_columns || 0)) + ' alertas</div></div>';
      }).join("");
    }
    function render() {
      renderKpis();
      renderSelector();
      renderFocus();
      renderChart();
      renderHeatmap();
      renderRanking();
      renderPeriods();
    }
    document.querySelectorAll("[data-filter]").forEach((button) => {
      button.addEventListener("click", () => {
        state.filter = button.getAttribute("data-filter") || "all";
        document.querySelectorAll("[data-filter]").forEach((item) => item.classList.toggle("active", item === button));
        render();
      });
    });
    document.getElementById("searchInput").addEventListener("input", (event) => {
      state.search = event.target.value || "";
      render();
    });
    render();
  <\/script>
</body>
</html>`}function va(t){Pt(fa(t),"dagflow-psi")}function wa(t,a){const s=new Date().toLocaleString("es-CO",{timeZone:Et,dateStyle:"medium",timeStyle:"short"}),n=W(t.summary)?t.summary:{},r=a==="quality"?be(t.quality_trend):[],o=a==="quality"&&W(t.psi)?t.psi:null,c=o&&W(o.summary)?o.summary:{},d=T(c.mode)==="not_applicable_without_analysis_date",u=!!(o&&!d),b=B(c.max_psi),x=be(a==="quality"?t.profile_columns:t.columns),M=$(n.rows),C=x.map(G=>{const _=$(G.missing),H=B(G.missing_pct)??(M?_/M:0),F=$(G.n_unique);return{column:T(G.column)||"columna",dtype:T(G.dtype)||"",missing:_,missingPct:H,unique:F,uniqueRatio:M?Math.min(1,F/M):0}}).sort((G,_)=>_.missing-G.missing||G.column.localeCompare(_.column)),k=$(n.columns)||C.length,L=a==="quality"?$(n.missing_cells):C.reduce((G,_)=>G+_.missing,0),h=a==="quality"?C.filter(G=>G.missing>0).length:$(n.columns_with_missing)||C.filter(G=>G.missing>0).length,i=$(n.duplicate_rows),S=M?i/M:0,v=M*Math.max(1,k),P=v?L/v:0,f=C[0]??null,N=Array.isArray(n.subset)?n.subset.map(G=>T(G)).filter(Boolean):[],I={quality:"Reporte de calidad de datos",missing:"Reporte de valores faltantes",duplicates:"Reporte de duplicados"},E={quality:"Dagflow \xB7 Data Quality",missing:"Dagflow \xB7 Missing Values",duplicates:"Dagflow \xB7 Duplicate Analysis"},w={quality:"Perfil ejecutivo para revisar faltantes, duplicados, cardinalidad y columnas que requieren atenci\xF3n antes de continuar el flujo.",missing:"Lectura enfocada en la concentraci\xF3n de nulos por variable, con filtros para priorizar limpieza e imputaci\xF3n.",duplicates:"Diagn\xF3stico del volumen de duplicados y del criterio usado para identificarlos."},A=a==="duplicates"?i===0?"stable":S>=.05?"alert":"watch":L===0&&i===0?"stable":P>=.05||S>=.05?"alert":"watch",l=a==="duplicates"?i===0?"Sin duplicados detectados":S>=.05?"Duplicados relevantes detectados":"Duplicados bajos, revisar criterio":A==="stable"?"Dataset sin alertas visibles":A==="alert"?"Calidad con puntos cr\xEDticos":"Calidad con puntos de revisi\xF3n",j=a==="duplicates"?i===0?"El criterio actual no encontr\xF3 duplicados. Puedes continuar, salvo que necesites una llave de negocio m\xE1s estricta.":"Revisa si los duplicados son esperados. Si no lo son, ajusta la llave o agrega Drop Duplicates antes de continuar.":A==="stable"?"No se detectaron celdas faltantes ni filas duplicadas en este reporte.":"Prioriza las columnas con mayor concentraci\xF3n de faltantes y valida los duplicados antes de usar este dataset en nodos posteriores.",g={kind:a,title:I[a],eyebrow:E[a],subtitle:w[a],generatedAt:s,verdictTone:A,verdictTitle:l,verdictBody:j,rowCount:M,totalColumns:k,missingCells:L,missingRatio:P,columnsWithMissing:h,duplicateRows:i,duplicateRatio:S,worstMissing:f,subset:N,rows:C,qualityTrendRows:r,hasApplicablePsi:u,psiNotApplicable:d,showColumns:a!=="quality"||!o,metrics:(a==="duplicates"?[{label:"Filas",value:M.toLocaleString("es-CO"),hint:"Total analizado",tone:"brand"},{label:"Duplicadas",value:i.toLocaleString("es-CO"),hint:`${de(S)} de filas`,tone:i?A:"stable"},{label:"Llave usada",value:N.length?String(N.length):"Fila completa",hint:N.length?N.join(", "):"Sin subset personalizado",tone:"neutral"}]:[{label:"Filas",value:M.toLocaleString("es-CO"),hint:`${k.toLocaleString("es-CO")} columnas analizadas`,tone:"brand"},{label:"Faltantes",value:L.toLocaleString("es-CO"),hint:`${de(P)} de celdas`,tone:L?"watch":"stable"},{label:"Columnas con nulos",value:`${h}/${k||C.length}`,hint:f?`Mayor: ${f.column}`:"Sin columnas cr\xEDticas",tone:h?"watch":"stable"},{label:"Duplicados",value:i.toLocaleString("es-CO"),hint:`${de(S)} de filas`,tone:i?"alert":"stable"}]).concat(a==="quality"&&u?[{label:"PSI m\xE1ximo",value:ne(b),hint:T(c.worst_column)||"Variable m\xE1s inestable",tone:ae(b)==="alert"?"alert":ae(b)==="watch"?"watch":"stable"},{label:"Variables alerta PSI",value:$(c.alert_columns).toLocaleString("es-CO"),hint:"PSI >= 0.25",tone:$(c.alert_columns)?"alert":"stable"}]:[])},Z=Re(g);return`<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${g.title}</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #f6f8fb;
      --panel: #ffffff;
      --soft: #f8fafc;
      --ink: #172033;
      --muted: #718096;
      --line: #d9e3f1;
      --brand: #a8662d;
      --brand-soft: #fff6ed;
      --green: #1fa96d;
      --green-soft: #ecfdf4;
      --amber: #d5921c;
      --amber-soft: #fff7df;
      --red: #dc4960;
      --red-soft: #fff0f2;
      --blue: #2563eb;
      --shadow: 0 24px 80px rgba(18, 31, 54, .12);
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      color: var(--ink);
      background:
        radial-gradient(circle at 10% 0%, rgba(168, 102, 45, .15), transparent 340px),
        radial-gradient(circle at 88% 8%, rgba(37, 99, 235, .10), transparent 320px),
        var(--bg);
    }
    button, input { font: inherit; }
    button { cursor: pointer; }
    .page { width: min(1380px, calc(100% - 40px)); margin: 28px auto 52px; }
    .hero, .panel, .card {
      border: 1px solid var(--line);
      background: rgba(255,255,255,.92);
      box-shadow: var(--shadow);
    }
    .hero { border-radius: 28px; padding: 26px; }
    .heroTop { display: flex; align-items: flex-start; justify-content: space-between; gap: 20px; }
    .eyebrow { color: var(--brand); font-size: 12px; font-weight: 950; letter-spacing: .18em; text-transform: uppercase; }
    h1 { margin: 8px 0 0; font-size: clamp(30px, 4vw, 52px); line-height: 1; letter-spacing: -.035em; }
    .subtitle { margin: 12px 0 0; max-width: 820px; color: var(--muted); font-size: 15px; line-height: 1.58; }
    .stamp { min-width: 220px; border: 1px solid var(--line); border-radius: 18px; background: rgba(255,255,255,.78); padding: 14px; color: var(--muted); font-size: 12px; }
    .stamp strong { display: block; margin-top: 4px; color: var(--ink); font-size: 15px; }
    .verdict { margin-top: 20px; display: grid; grid-template-columns: 44px 1fr auto; gap: 14px; align-items: center; border: 1px solid; border-radius: 20px; padding: 15px; }
    .verdictIcon { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 14px; background: rgba(255,255,255,.66); font-weight: 950; }
    .verdict.stable { border-color: rgba(31,169,109,.42); background: var(--green-soft); }
    .verdict.watch { border-color: rgba(213,146,28,.42); background: var(--amber-soft); }
    .verdict.alert { border-color: rgba(220,73,96,.42); background: var(--red-soft); }
    .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-top: 18px; }
    .card { border-radius: 18px; box-shadow: 0 14px 44px rgba(18, 31, 54, .07); padding: 16px; }
    .card.stable { border-color: rgba(31,169,109,.38); background: linear-gradient(180deg, #fff, var(--green-soft)); }
    .card.watch { border-color: rgba(213,146,28,.38); background: linear-gradient(180deg, #fff, var(--amber-soft)); }
    .card.alert { border-color: rgba(220,73,96,.38); background: linear-gradient(180deg, #fff, var(--red-soft)); }
    .card.brand { border-color: rgba(168,102,45,.35); background: linear-gradient(180deg, #fff, var(--brand-soft)); }
    .label { color: var(--muted); font-size: 11px; font-weight: 950; letter-spacing: .14em; text-transform: uppercase; }
    .value { margin-top: 8px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 30px; font-weight: 950; letter-spacing: -.03em; }
    .hint { margin-top: 6px; color: var(--muted); font-size: 12px; line-height: 1.45; }
    .panel { margin-top: 16px; border-radius: 22px; box-shadow: 0 16px 52px rgba(18,31,54,.08); overflow: hidden; }
    .panelHeader { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; padding: 18px 18px 0; }
    h2 { margin: 0; font-size: 18px; letter-spacing: -.01em; }
    .panelHint { margin-top: 4px; color: var(--muted); font-size: 13px; }
    .trendIntro { margin: 14px 18px 0; color: var(--muted); font-size: 13px; line-height: 1.55; }
    .chartGrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin: 16px 18px 0; }
    .chartPanel { border: 1px solid var(--line); border-radius: 18px; background: linear-gradient(180deg, #fff, #f8fafc); padding: 14px; }
    .chartTitle { display: flex; align-items: center; justify-content: space-between; gap: 10px; color: var(--ink); font-size: 13px; font-weight: 950; }
    .chartValue { color: var(--muted); font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 12px; font-weight: 900; }
    .chartWrap { margin-top: 10px; width: 100%; overflow: hidden; border-radius: 14px; background: #f4f7fb; }
    .chartSvg { display: block; width: 100%; height: 220px; }
    .axis { stroke: #d9e3f1; stroke-width: 1; }
    .grid { stroke: #e5edf7; stroke-width: 1; stroke-dasharray: 4 7; }
    .line { fill: none; stroke: var(--brand); stroke-width: 4; stroke-linecap: round; stroke-linejoin: round; }
    .lineFill { fill: rgba(168, 102, 45, .12); }
    .point { fill: var(--panel); stroke: var(--brand); stroke-width: 3; }
    .chartLabel { fill: var(--muted); font: 600 11px Inter, ui-sans-serif, system-ui, sans-serif; }
    .note { margin: 16px 18px 0; border: 1px solid rgba(213,146,28,.38); border-radius: 16px; background: var(--amber-soft); padding: 12px 14px; color: #744d08; font-size: 13px; line-height: 1.5; }
    .tools { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .search { min-width: 260px; border: 1px solid var(--line); border-radius: 14px; background: var(--soft); padding: 10px 12px; outline: 0; }
    .filterBtn { border: 1px solid var(--line); border-radius: 999px; background: var(--panel); color: var(--muted); padding: 8px 11px; font-size: 12px; font-weight: 900; }
    .filterBtn.active { border-color: var(--brand); background: var(--brand); color: white; }
    .tableWrap { margin: 16px 18px 18px; max-height: 540px; overflow: auto; border: 1px solid var(--line); border-radius: 18px; background: var(--panel); }
    table { width: 100%; border-collapse: separate; border-spacing: 0; }
    th { position: sticky; top: 0; z-index: 1; background: #f4f7fb; color: var(--muted); font-size: 11px; font-weight: 950; letter-spacing: .12em; text-transform: uppercase; }
    th, td { border-bottom: 1px solid var(--line); padding: 11px 12px; text-align: left; }
    tr:last-child td { border-bottom: 0; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    .barCell { min-width: 220px; }
    .bar { height: 10px; border-radius: 999px; background: #e9eef6; overflow: hidden; }
    .bar i { display: block; height: 100%; border-radius: inherit; }
    .barRow { display: grid; grid-template-columns: minmax(120px, 1fr) 74px; align-items: center; gap: 10px; }
    .pill { display: inline-flex; border: 1px solid var(--line); border-radius: 999px; background: var(--soft); padding: 7px 10px; font-size: 12px; font-weight: 900; }
    .duplicateGrid { display: grid; grid-template-columns: 300px 1fr; gap: 16px; padding: 18px; }
    .donut { position: relative; width: 220px; height: 220px; margin: 0 auto; border-radius: 999px; background: conic-gradient(var(--red) var(--duplicate-angle), #e9eef6 0); display: grid; place-items: center; }
    .donut:after { content: ""; position: absolute; inset: 24px; border-radius: inherit; background: var(--panel); }
    .donutText { position: relative; z-index: 1; text-align: center; }
    .donutText strong { display: block; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 34px; }
    .empty { margin: 18px; border: 1px dashed var(--line); border-radius: 16px; padding: 28px; color: var(--muted); text-align: center; }
    @media (max-width: 900px) {
      .heroTop, .verdict, .duplicateGrid { grid-template-columns: 1fr; display: grid; }
      .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .chartGrid { grid-template-columns: 1fr; }
      .stamp { min-width: 0; }
    }
    @media (max-width: 640px) {
      .page { width: min(100% - 20px, 1380px); margin-top: 12px; }
      .hero { padding: 16px; border-radius: 20px; }
      .kpis { grid-template-columns: 1fr; }
      .tools { width: 100%; }
      .search { min-width: 100%; }
    }
    @media print {
      body { background: white; }
      .page { width: auto; margin: 0; }
      .hero, .panel, .card { box-shadow: none; }
      .tools, .stamp button { display: none; }
      .tableWrap { max-height: none; overflow: visible; }
    }
  </style>
</head>
<body>
  <main class="page">
    <section class="hero">
      <div class="heroTop">
        <div>
          <div class="eyebrow" id="eyebrow"></div>
          <h1 id="title"></h1>
          <p class="subtitle" id="subtitle"></p>
        </div>
        <div class="stamp">
          Generado
          <strong id="generatedAt"></strong>
          <div style="margin-top:10px">Exportado desde Dagflow Local</div>
          <button class="filterBtn active" style="margin-top:12px" type="button" onclick="window.print()">Imprimir / PDF</button>
        </div>
      </div>
      <div id="verdict" class="verdict"></div>
      <div class="kpis" id="kpis"></div>
    </section>

    <section class="panel" id="trendPanel" hidden>
      <div class="panelHeader">
        <div>
          <h2>Resumen por fecha de an\xE1lisis</h2>
          <div class="panelHint" id="trendHint"></div>
        </div>
      </div>
      <p class="trendIntro" id="trendIntro"></p>
      <div class="chartGrid" id="trendCharts"></div>
      <div class="tableWrap"><table id="trendTable"></table></div>
    </section>

    <section class="panel" id="columnsPanel">
      <div class="panelHeader">
        <div>
          <h2 id="columnsTitle">Columnas analizadas</h2>
          <div class="panelHint" id="columnsHint"></div>
        </div>
        <div class="tools">
          <input id="search" class="search" placeholder="Buscar columna..." />
          <button class="filterBtn active" data-filter="all">Todas</button>
          <button class="filterBtn" data-filter="missing">Con faltantes</button>
          <button class="filterBtn" data-filter="high">Cr\xEDticas</button>
          <button class="filterBtn" data-filter="clean">Limpias</button>
        </div>
      </div>
      <div class="tableWrap"><table id="columnsTable"></table></div>
    </section>

    <section class="panel" id="duplicatePanel" hidden>
      <div class="duplicateGrid">
        <div>
          <div class="donut" id="donut"><div class="donutText"><strong id="duplicatePct"></strong><span class="label">duplicado</span></div></div>
        </div>
        <div>
          <h2>Criterio de duplicado</h2>
          <p class="panelHint" id="duplicateHint"></p>
          <div style="margin-top:16px;display:flex;flex-wrap:wrap;gap:8px" id="subset"></div>
          <div class="kpis" style="grid-template-columns:repeat(2,minmax(0,1fr));margin-top:18px" id="duplicateKpis"></div>
        </div>
      </div>
    </section>
  </main>
  <script>
    const MODEL = ${Z};
    const state = { filter: "all", search: "" };
    const html = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
    const fmt = (value) => Number(value || 0).toLocaleString("es-CO");
    const pct = (value) => (Number(value || 0) * 100).toFixed(2) + "%";
    const toneLabel = (tone) => tone === "alert" ? "!" : tone === "watch" ? "!" : "\u2713";
    const barColor = (value) => value >= .2 ? "var(--red)" : value > 0 ? "var(--amber)" : "var(--green)";
    const num = (value) => {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    };
    const periodLabel = (row) => String(row.period ?? row.analysis_date ?? row.fecha ?? row.date ?? row.group ?? "Base completa");
    const metricText = (value, format) => {
      const parsed = num(value) ?? 0;
      if (format === "percent") return pct(parsed);
      if (format === "psi") return parsed.toFixed(3);
      return fmt(parsed);
    };
    function trendMetricRows(metric) {
      return (MODEL.qualityTrendRows || [])
        .map((row) => ({ row, value: num(row[metric]) }))
        .filter((item) => item.value !== null);
    }
    function trendChart(metric, title, format, tone) {
      const items = trendMetricRows(metric);
      if (items.length < 2) return "";
      const values = items.map((item) => item.value);
      const minValue = Math.min(...values, 0);
      const maxValue = Math.max(...values, minValue + 1);
      const span = maxValue - minValue || 1;
      const width = 720;
      const height = 240;
      const left = 48;
      const right = 24;
      const top = 24;
      const bottom = 44;
      const innerWidth = width - left - right;
      const innerHeight = height - top - bottom;
      const color = tone === "alert" ? "var(--red)" : tone === "watch" ? "var(--amber)" : tone === "stable" ? "var(--green)" : "var(--brand)";
      const fillColor = tone === "alert"
        ? "rgba(220, 73, 96, .13)"
        : tone === "watch"
          ? "rgba(213, 146, 28, .13)"
          : tone === "stable"
            ? "rgba(31, 169, 109, .13)"
            : "rgba(168, 102, 45, .13)";
      const points = items.map((item, index) => {
        const x = left + (items.length === 1 ? innerWidth / 2 : (index / (items.length - 1)) * innerWidth);
        const y = top + innerHeight - (((item.value || 0) - minValue) / span) * innerHeight;
        return { x, y, item };
      });
      const path = points.map((point, index) => (index === 0 ? "M" : "L") + point.x.toFixed(1) + " " + point.y.toFixed(1)).join(" ");
      const area = path + " L " + points[points.length - 1].x.toFixed(1) + " " + (top + innerHeight) + " L " + points[0].x.toFixed(1) + " " + (top + innerHeight) + " Z";
      const last = items[items.length - 1];
      const xLabels = points.map((point, index) => {
        if (index !== 0 && index !== points.length - 1 && index % Math.ceil(points.length / 4) !== 0) return "";
        return '<text class="chartLabel" x="' + point.x.toFixed(1) + '" y="' + (height - 15) + '" text-anchor="middle">' + html(periodLabel(point.item.row)).slice(0, 14) + '</text>';
      }).join("");
      return '<div class="chartPanel"><div class="chartTitle"><span>' + html(title) + '</span><span class="chartValue">' + html(metricText(last.value, format)) + '</span></div><div class="chartWrap"><svg class="chartSvg" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' + html(title) + '">' +
        '<line class="axis" x1="' + left + '" y1="' + (top + innerHeight) + '" x2="' + (width - right) + '" y2="' + (top + innerHeight) + '"></line>' +
        '<line class="grid" x1="' + left + '" y1="' + top + '" x2="' + (width - right) + '" y2="' + top + '"></line>' +
        '<line class="grid" x1="' + left + '" y1="' + (top + innerHeight / 2) + '" x2="' + (width - right) + '" y2="' + (top + innerHeight / 2) + '"></line>' +
        '<path class="lineFill" d="' + area + '" style="fill:' + fillColor + '"></path>' +
        '<path class="line" d="' + path + '" style="stroke:' + color + '"></path>' +
        points.map((point) => '<circle class="point" cx="' + point.x.toFixed(1) + '" cy="' + point.y.toFixed(1) + '" r="5" style="stroke:' + color + '"><title>' + html(periodLabel(point.item.row)) + ': ' + html(metricText(point.item.value, format)) + '</title></circle>').join("") +
        '<text class="chartLabel" x="' + (left - 10) + '" y="' + (top + 5) + '" text-anchor="end">' + html(metricText(maxValue, format)) + '</text>' +
        '<text class="chartLabel" x="' + (left - 10) + '" y="' + (top + innerHeight) + '" text-anchor="end">' + html(metricText(minValue, format)) + '</text>' +
        xLabels +
        '</svg></div></div>';
    }
    function renderTrends() {
      const rows = MODEL.qualityTrendRows || [];
      if (MODEL.kind !== "quality" || !rows.length) return;
      document.getElementById("trendPanel").hidden = false;
      const byPeriod = rows.length > 1;
      document.getElementById("trendHint").textContent = byPeriod
        ? "Cada fila representa una fecha o periodo de an\xE1lisis calculado desde el dataset."
        : "No se eligi\xF3 fecha de an\xE1lisis; Dagflow calcul\xF3 las m\xE9tricas sobre toda la base.";
      document.getElementById("trendIntro").textContent = MODEL.psiNotApplicable
        ? "PSI se omiti\xF3 porque no hay fecha de an\xE1lisis. Las dem\xE1s m\xE9tricas se calcularon sobre el dataset completo."
        : "Usa este resumen para detectar crecimiento de volumen, concentraci\xF3n de faltantes, duplicados y deriva PSI en el tiempo.";
      const hasPsi = rows.some((row) => num(row.psi_max) !== null);
      const charts = byPeriod
        ? [
          trendChart("rows", "Volumen de filas", "number", "brand"),
          trendChart("missing_pct", "Tasa de faltantes", "percent", "watch"),
          trendChart("duplicate_pct", "Tasa de duplicados", "percent", "alert"),
          hasPsi ? trendChart("psi_max", "PSI m\xE1ximo", "psi", "brand") : "",
        ].filter(Boolean).join("")
        : "";
      document.getElementById("trendCharts").innerHTML = charts;
      document.getElementById("trendCharts").hidden = !charts;
      const showPsi = rows.some((row) => num(row.psi_max) !== null || row.psi_worst_column);
      document.getElementById("trendTable").innerHTML =
        '<thead><tr><th>Fecha</th><th>Filas</th><th>Faltantes</th><th>% faltantes</th><th>Duplicados</th><th>% duplicados</th>' +
        (showPsi ? '<th>PSI m\xE1ximo</th><th>Mayor PSI</th>' : '') +
        '</tr></thead><tbody>' +
        rows.map((row) => '<tr><td class="mono"><strong>' + html(periodLabel(row)) + '</strong></td><td class="mono">' + fmt(row.rows) + '</td><td class="mono">' + fmt(row.missing_cells) + '</td><td class="mono">' + pct(row.missing_pct) + '</td><td class="mono">' + fmt(row.duplicate_rows) + '</td><td class="mono">' + pct(row.duplicate_pct) + '</td>' +
          (showPsi ? '<td class="mono">' + (num(row.psi_max) === null ? "N/A" : metricText(row.psi_max, "psi")) + '</td><td class="mono">' + html(row.psi_worst_column || "N/A") + '</td>' : '') +
          '</tr>').join("") +
        '</tbody>';
      if (MODEL.psiNotApplicable && !document.getElementById("psiNote")) {
        const note = document.createElement("div");
        note.id = "psiNote";
        note.className = "note";
        note.textContent = "PSI requiere comparar periodos. Selecciona una fecha de an\xE1lisis para habilitar deriva y tendencias PSI.";
        document.getElementById("trendPanel").insertBefore(note, document.getElementById("trendCharts"));
      }
    }
    function renderHero() {
      document.getElementById("eyebrow").textContent = MODEL.eyebrow;
      document.getElementById("title").textContent = MODEL.title;
      document.getElementById("subtitle").textContent = MODEL.subtitle;
      document.getElementById("generatedAt").textContent = MODEL.generatedAt;
      document.getElementById("verdict").className = "verdict " + MODEL.verdictTone;
      document.getElementById("verdict").innerHTML = '<div class="verdictIcon">' + toneLabel(MODEL.verdictTone) + '</div><div><strong>' + html(MODEL.verdictTitle) + '</strong><div class="hint">' + html(MODEL.verdictBody) + '</div></div><span class="pill">' + html(MODEL.kind) + '</span>';
      document.getElementById("kpis").innerHTML = MODEL.metrics.map((metric) => '<div class="card ' + html(metric.tone || "neutral") + '"><div class="label">' + html(metric.label) + '</div><div class="value">' + html(metric.value) + '</div><div class="hint">' + html(metric.hint || "") + '</div></div>').join("");
    }
    function visibleRows() {
      const search = state.search.trim().toLowerCase();
      return MODEL.rows.filter((row) => {
        const matchesSearch = !search || row.column.toLowerCase().includes(search) || row.dtype.toLowerCase().includes(search);
        const matchesFilter =
          state.filter === "all" ||
          (state.filter === "missing" && row.missing > 0) ||
          (state.filter === "high" && row.missingPct >= .2) ||
          (state.filter === "clean" && row.missing === 0);
        return matchesSearch && matchesFilter;
      });
    }
    function renderRows() {
      if (!MODEL.showColumns) {
        document.getElementById("columnsPanel").hidden = true;
        return;
      }
      const table = document.getElementById("columnsTable");
      const rows = visibleRows();
      document.getElementById("columnsHint").textContent = MODEL.kind === "missing"
        ? "Ordenado por concentraci\xF3n de nulos para priorizar limpieza."
        : "Faltantes y cardinalidad por variable para decidir ajustes antes de continuar.";
      if (!rows.length) {
        table.innerHTML = '<tbody><tr><td><div class="empty">No hay columnas para los filtros activos.</div></td></tr></tbody>';
        return;
      }
      table.innerHTML = '<thead><tr><th>#</th><th>Columna</th><th>Tipo</th><th>Faltantes</th><th>% faltante</th><th>\xDAnicos</th></tr></thead><tbody>' +
        rows.map((row, index) => '<tr><td class="mono">' + (index + 1) + '</td><td class="mono"><strong>' + html(row.column) + '</strong></td><td><span class="pill">' + html(row.dtype || "N/A") + '</span></td><td class="mono">' + fmt(row.missing) + '</td><td class="barCell"><div class="barRow"><div class="bar"><i style="width:' + Math.max(2, Math.min(100, row.missingPct * 100)) + '%;background:' + barColor(row.missingPct) + '"></i></div><span class="mono">' + pct(row.missingPct) + '</span></div></td><td class="mono">' + (row.unique ? fmt(row.unique) : "N/A") + '</td></tr>').join("") +
        '</tbody>';
    }
    function renderDuplicates() {
      if (MODEL.kind !== "duplicates") return;
      document.getElementById("columnsPanel").hidden = true;
      document.getElementById("duplicatePanel").hidden = false;
      document.getElementById("duplicatePct").textContent = pct(MODEL.duplicateRatio);
      document.getElementById("donut").style.setProperty("--duplicate-angle", Math.max(1, Math.min(100, MODEL.duplicateRatio * 100)) + "%");
      document.getElementById("duplicateHint").textContent = MODEL.duplicateRows
        ? "Si estos duplicados no son esperados, ajusta la llave o ejecuta Drop Duplicates antes de publicar el resultado."
        : "No se detectaron duplicados con el criterio actual.";
      document.getElementById("subset").innerHTML = MODEL.subset.length
        ? MODEL.subset.map((item) => '<span class="pill mono">' + html(item) + '</span>').join("")
        : '<span class="pill">Toda la fila</span>';
      document.getElementById("duplicateKpis").innerHTML =
        '<div class="card brand"><div class="label">Filas</div><div class="value">' + fmt(MODEL.rowCount) + '</div><div class="hint">Total analizado</div></div>' +
        '<div class="card ' + (MODEL.duplicateRows ? MODEL.verdictTone : "stable") + '"><div class="label">Duplicadas</div><div class="value">' + fmt(MODEL.duplicateRows) + '</div><div class="hint">' + pct(MODEL.duplicateRatio) + ' de filas</div></div>';
    }
    document.querySelectorAll("[data-filter]").forEach((button) => {
      button.addEventListener("click", () => {
        state.filter = button.getAttribute("data-filter") || "all";
        document.querySelectorAll("[data-filter]").forEach((item) => item.classList.toggle("active", item === button));
        renderRows();
      });
    });
    document.getElementById("search").addEventListener("input", (event) => {
      state.search = event.target.value || "";
      renderRows();
    });
    renderHero();
    renderTrends();
    renderRows();
    renderDuplicates();
  <\/script>
</body>
</html>`}function Bt(t,a){const s={quality:"dagflow-data-quality",missing:"dagflow-missing-values",duplicates:"dagflow-duplicate-analysis"};Pt(wa(t,a),s[a])}function ve(t){return Be(t)||"Sin periodo"}function ya({rows:t,metricKey:a,onMetricKeyChange:s,scopeLabel:n,activePeriodKey:r}){const o=ce(),c=R.useMemo(()=>[...t].filter(l=>B(l[a])!==null).sort((l,j)=>ve(l).localeCompare(ve(j),void 0,{numeric:!0,sensitivity:"base"})),[a,t]),d=c.map(l=>B(l[a])??0),u=d.at(-1),b=d.length>1?d.at(-2):null,x=u!=null&&b!=null?u-b:null,M=d.length?d.reduce((l,j)=>l+j,0)/d.length:null,C=d.length?Math.min(...d):null,k=d.length?Math.max(...d):null,L=Math.max(980,c.length*92+96),h=270,i={left:64,right:30,top:34,bottom:78},S=d.length?Math.min(...d,0):0,v=d.length?Math.max(...d,1):1,P=Math.max(1e-4,v-S),f=Array.from({length:5},(l,j)=>v-j/4*P),N=c.map((l,j)=>{const g=c.length===1?i.left+(L-i.left-i.right)/2:i.left+j/(c.length-1)*(L-i.left-i.right),Z=B(l[a])??0,G=i.top+(1-(Z-S)/P)*(h-i.top-i.bottom);return{x:g,y:G,row:l,number:Z}}),I=N.map((l,j)=>`${j===0?"M":"L"} ${l.x.toFixed(1)} ${l.y.toFixed(1)}`).join(" "),E=N.length>1?`${I} L ${N.at(-1).x.toFixed(1)} ${h-i.bottom} L ${N[0].x.toFixed(1)} ${h-i.bottom} Z`:"",w=c.at(-1)?ve(c.at(-1)):"",A=gt.filter(l=>t.some(j=>B(j[l])!==null));return e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between",children:[e.jsxs("div",{className:"min-w-0",children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(p,{es:"Tendencia por per\xEDodo",en:"Trend by period"})}),e.jsxs("div",{className:"mt-0.5 text-xs text-ink-muted",children:[e.jsx(p,{es:"Evoluci\xF3n de",en:"Evolution of"})," ",e.jsx("span",{className:"font-semibold text-ink-secondary",children:Te[a]??a})," ",e.jsx(p,{es:"para",en:"for"})," ",n.toLowerCase(),"."]})]}),e.jsx("div",{className:"flex flex-wrap gap-1.5",children:A.map(l=>e.jsx("button",{type:"button",className:"rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors "+(a===l?"border-brand-500 bg-brand-500 text-white shadow-sm":"border-line bg-bg-input text-ink-secondary hover:border-brand-300 hover:text-ink-primary"),onClick:()=>s(l),children:Te[l]??l},l))})]}),e.jsxs("div",{className:"mt-4 space-y-3",children:[e.jsx("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:N.length===0?e.jsx("div",{className:"flex h-56 items-center justify-center rounded-lg border border-dashed border-line text-center text-sm text-ink-muted",children:e.jsx(p,{es:"No hay per\xEDodos con la m\xE9trica seleccionada.",en:"There are no periods with the selected metric."})}):e.jsx("div",{className:"overflow-x-auto pb-1",children:e.jsxs("svg",{viewBox:`0 0 ${L} ${h}`,preserveAspectRatio:"xMinYMin meet",className:"h-72 min-w-full max-w-none overflow-visible",style:{width:L},"aria-label":o(`Tendencia de ${Te[a]??a} por per\xEDodo`,`${Te[a]??a} trend by period`),"data-period-count":c.length,"data-series-color":"brand-copper",children:[e.jsx("defs",{children:e.jsxs("linearGradient",{id:"backtesting-trend-fill",x1:"0",x2:"0",y1:"0",y2:"1",children:[e.jsx("stop",{offset:"0%",stopColor:"rgb(168 102 45)",stopOpacity:"0.22"}),e.jsx("stop",{offset:"100%",stopColor:"rgb(168 102 45)",stopOpacity:"0.02"})]})}),f.map(l=>{const j=i.top+(1-(l-S)/P)*(h-i.top-i.bottom);return e.jsxs("g",{children:[e.jsx("line",{x1:i.left,x2:L-i.right,y1:j,y2:j,stroke:"currentColor",className:"text-line",strokeDasharray:"4 8"}),e.jsx("text",{x:i.left-12,y:j+4,textAnchor:"end",fill:"currentColor",className:"text-[10px] font-semibold text-ink-muted",children:X(a,l)})]},l)}),e.jsx("line",{x1:i.left,x2:i.left,y1:i.top,y2:h-i.bottom,stroke:"currentColor",className:"text-line"}),e.jsx("line",{x1:i.left,x2:L-i.right,y1:h-i.bottom,y2:h-i.bottom,stroke:"currentColor",className:"text-line"}),r&&N.filter(l=>re(l.row)===r).map(l=>e.jsx("rect",{x:Math.max(i.left,l.x-34),y:i.top,width:Math.min(68,L-i.right-Math.max(i.left,l.x-34)),height:h-i.top-i.bottom,rx:"8",fill:"rgb(168 102 45)",opacity:"0.08"},`selected-${re(l.row)}`)),E&&e.jsx("path",{d:E,fill:"url(#backtesting-trend-fill)"}),e.jsx("path",{d:I,fill:"none",stroke:"rgb(168 102 45)",strokeLinecap:"round",strokeLinejoin:"round",strokeWidth:"4"}),N.map((l,j)=>{const g=!!(r&&re(l.row)===r);return e.jsxs("g",{"data-backtesting-period":re(l.row),"data-selected":g?"true":"false",children:[e.jsx("line",{x1:l.x,x2:l.x,y1:i.top,y2:h-i.bottom,stroke:"currentColor",className:"text-line opacity-70",strokeDasharray:"2 10"}),e.jsx("circle",{cx:l.x,cy:l.y,r:g?7:5,fill:g?"rgb(124 69 29)":"rgb(168 102 45)",stroke:"white",strokeWidth:"2"}),e.jsx("text",{x:l.x,y:Math.max(14,l.y-11),textAnchor:"middle",fill:"currentColor",className:"text-[10px] font-bold text-ink-secondary",children:X(a,l.number)}),e.jsx("text",{x:l.x,y:h-i.bottom+25,transform:`rotate(-35 ${l.x} ${h-i.bottom+25})`,textAnchor:"end",fill:"currentColor",className:"text-[10px] font-semibold text-ink-muted",children:ve(l.row)}),e.jsxs("title",{children:[ve(l.row)," \xB7 ",X(a,l.number)]})]},`${ve(l.row)}-${j}`)}),e.jsx("text",{x:i.left,y:i.top-14,fill:"currentColor",className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"Valor",en:"Value"})}),e.jsx("text",{x:L-i.right,y:h-8,textAnchor:"end",fill:"currentColor",className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"Per\xEDodo",en:"Period"})})]})})}),e.jsxs("div",{className:"grid gap-2 sm:grid-cols-2 xl:grid-cols-4",children:[e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"\xDAltimo per\xEDodo",en:"Last period"})}),e.jsx("div",{className:"mt-1 font-mono text-xl font-bold text-ink-primary",children:u==null?"NULL":X(a,u)}),e.jsx("div",{className:"mt-1 truncate text-xs text-ink-muted",children:w||o("Sin datos","No data")})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"Cambio reciente",en:"Recent change"})}),e.jsx("div",{className:"mt-1 font-mono text-xl font-bold "+(x==null?"text-ink-primary":x>=0?"text-emerald-600 dark:text-emerald-300":"text-rose-600 dark:text-rose-300"),children:x==null?"NULL":`${x>=0?"+":""}${X(a,x)}`}),e.jsx("div",{className:"mt-1 text-xs text-ink-muted",children:e.jsx(p,{es:"Contra el per\xEDodo anterior.",en:"Against the previous period."})})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"Promedio hist\xF3rico",en:"Historical average"})}),e.jsx("div",{className:"mt-1 font-mono text-xl font-bold text-ink-primary",children:M==null?"NULL":X(a,M)}),e.jsxs("div",{className:"mt-1 text-xs text-ink-muted",children:[e.jsx(p,{es:"Sobre",en:"About"})," ",d.length.toLocaleString()," ",e.jsx(p,{es:"per\xEDodos.",en:"periods."})]})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"Rango observado",en:"Observed range"})}),e.jsx("div",{className:"mt-1 font-mono text-base font-bold text-ink-primary",children:C==null||k==null?"NULL":`${X(a,C)} \u2013 ${X(a,k)}`}),e.jsx("div",{className:"mt-1 text-xs text-ink-muted",children:e.jsx(p,{es:"M\xEDnimo y m\xE1ximo del hist\xF3rico.",en:"Minimum and maximum of the history."})})]})]})]})]})}function ka({rows:t,scopeLabel:a,activePeriodKey:s}){const n=ce(),r=R.useMemo(()=>ys(t).filter(y=>B(y.rows)!==null),[t]);if(!r.length)return null;const o=r.map(y=>Math.max(0,B(y.rows)??0)),c=Math.max(...o,1),d=Math.min(...o),u=o.reduce((y,z)=>y+z,0),b=u/o.length,x=o.indexOf(c),M=c-d,C=M>0?Math.max(M*.16,c*.008):Math.max(c*.04,1),k=Math.max(0,d-C),L=Math.max(k+1,c+C),h=L-k,i=Math.max(980,r.length*92+112),S=260,v={left:74,right:28,top:38,bottom:72},P=S-v.top-v.bottom,f=i-v.left-v.right,N=r.map((y,z)=>{const V=o[z],J=r.length===1?v.left+f/2:v.left+z/(r.length-1)*f,ee=v.top+(1-(V-k)/h)*P;return{row:y,value:V,x:J,y:ee,key:re(y),label:ve(y)}}),I=N.map((y,z)=>`${z===0?"M":"L"} ${y.x.toFixed(1)} ${y.y.toFixed(1)}`).join(" "),w=r.filter(y=>B(y.positive_rate)!==null||B(y.negative_rate)!==null).map(y=>{const z=B(y.positive_rate),V=B(y.negative_rate);let J=Math.min(1,Math.max(0,z??(V==null?0:1-V))),ee=Math.min(1,Math.max(0,V??1-J));const ie=J+ee;return ie>0&&Math.abs(ie-1)>1e-4&&(J/=ie,ee/=ie),{row:y,key:re(y),label:ve(y),positive:J,negative:ee}}),A=Math.max(940,w.length*96+112),l=300,j={left:60,right:26,top:54,bottom:58},g=l-j.top-j.bottom,G=(A-j.left-j.right)/Math.max(1,w.length),_=Math.min(54,G*.58),H=w.length?w.reduce((y,z)=>y+z.positive,0)/w.length:0,F=w.length?Math.min(...w.map(y=>y.positive)):0,Y=w.length?Math.max(...w.map(y=>y.positive)):0,he=w.findIndex(y=>!!(s&&y.key===s)),we=Math.max(0,w.length-1),me=he>=0?he:we,fe=w[me],Je=me>0?w[me-1]:null,Ee=fe&&Je?(fe.positive-Je.positive)*100:null,q=w.map((y,z)=>{const V=j.left+z*G+G/2,J=j.top+(1-y.positive)*g;return`${z===0?"M":"L"} ${V.toFixed(1)} ${J.toFixed(1)}`}).join(" ");return e.jsxs("section",{className:"space-y-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(p,{es:"Poblaci\xF3n y estabilidad",en:"Population and stability"})}),e.jsxs("div",{className:"mt-0.5 text-xs text-ink-muted",children:[e.jsx(p,{es:"Volumen y mezcla de clases por per\xEDodo para",en:"Volume and mix of classes per term for"})," ",a.toLowerCase(),"."]})]}),e.jsxs("div",{className:"space-y-4",children:[e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"flex flex-wrap items-start justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(p,{es:"Registros por per\xEDodo",en:"Records by period"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(p,{es:"Detecta cambios de cobertura y ca\xEDdas de poblaci\xF3n.",en:"Detects coverage changes and population drops."})})]}),e.jsxs("div",{className:"flex flex-wrap gap-2 text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:[e.jsxs("span",{className:"rounded-lg border border-line bg-bg-hover/20 px-2 py-1",children:[e.jsx(p,{es:"Total",en:"Total"})," ",X("rows",u)]}),e.jsxs("span",{className:"rounded-lg border border-line bg-bg-hover/20 px-2 py-1",children:[e.jsx(p,{es:"Promedio",en:"Average"})," ",X("rows",b)]})]})]}),e.jsx("div",{className:"mt-3 overflow-x-auto pb-1",children:e.jsxs("svg",{viewBox:`0 0 ${i} ${S}`,preserveAspectRatio:"xMinYMin meet",className:"h-64 min-w-full max-w-none",style:{width:i},"aria-label":n("Registros por per\xEDodo","Records by period"),"data-period-count":r.length,"data-chart-type":"line",children:[[0,.5,1].map(y=>{const z=L-y*h,V=v.top+y*P;return e.jsxs("g",{children:[e.jsx("line",{x1:v.left,x2:i-v.right,y1:V,y2:V,stroke:"currentColor",className:"text-line",strokeDasharray:"4 8"}),e.jsx("text",{x:v.left-10,y:V+4,textAnchor:"end",fill:"currentColor",className:"text-[10px] font-semibold text-ink-muted",children:X("rows",z)})]},y)}),N.map((y,z)=>{const V=!!(s&&y.key===s);return e.jsxs("g",{"data-backtesting-period":y.key,"data-selected":V?"true":"false",children:[V&&e.jsx("rect",{x:Math.max(v.left,y.x-32),y:v.top-16,width:64,height:P+34,rx:"8",fill:"rgb(180 83 9)",opacity:"0.08"}),e.jsx("line",{x1:y.x,x2:y.x,y1:v.top,y2:S-v.bottom,stroke:"currentColor",className:"text-line",strokeDasharray:"2 10"}),e.jsx("text",{x:y.x,y:Math.max(16,y.y-11),textAnchor:"middle",fill:"currentColor",className:"text-[9px] font-bold text-ink-secondary",children:X("rows",y.value)}),e.jsx("text",{x:y.x,y:S-v.bottom+24,transform:`rotate(-35 ${y.x} ${S-v.bottom+24})`,textAnchor:"end",fill:"currentColor",className:`text-[10px] font-semibold ${V?"text-brand-700 dark:text-brand-300":"text-ink-muted"}`,children:y.label}),e.jsx("title",{children:n(`${y.label} \xB7 ${X("rows",y.value)} registros`,`${y.label} ${X("rows",y.value)} records`)})]},`${y.key}-${z}`)}),e.jsx("path",{d:I,fill:"none",stroke:"rgb(14 165 233)",strokeWidth:"3",strokeLinecap:"round",strokeLinejoin:"round",pointerEvents:"none"}),N.map((y,z)=>{const V=!!(s&&y.key===s);return e.jsx("circle",{cx:y.x,cy:y.y,r:V?6:4.5,fill:V?"rgb(180 83 9)":"rgb(14 165 233)",stroke:"white",strokeWidth:"2",pointerEvents:"none"},`volume-point-${y.key}-${z}`)})]})}),e.jsxs("div",{className:"mt-2 text-xs text-ink-muted",children:[e.jsx(p,{es:"Pico:",en:"Peak:"})," ",e.jsx("span",{className:"font-semibold text-ink-secondary",children:ve(r[x])})," ",e.jsx(p,{es:"con",en:"with"})," ",X("rows",c)," ",e.jsx(p,{es:"registros.",en:"records."})]})]}),w.length>0&&fe&&e.jsxs("div",{className:"overflow-hidden rounded-xl border border-line bg-bg-panel","data-backtesting-composition-chart":!0,children:[e.jsxs("div",{className:"flex flex-wrap items-start justify-between gap-3 px-4 pb-3 pt-4",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(p,{es:"Composici\xF3n del target",en:"Target composition"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(p,{es:"Evoluci\xF3n porcentual de clases; cambios persistentes pueden anticipar drift o sesgo de poblaci\xF3n.",en:"Percentage evolution of classes; Persistent changes may anticipate drift or population bias."})})]}),e.jsxs("div",{className:"flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] font-semibold text-ink-muted",children:[e.jsxs("span",{className:"inline-flex items-center gap-1.5",children:[e.jsx("span",{className:"h-2.5 w-2.5 rounded-sm bg-brand-500"})," ",e.jsx(p,{es:"Positivos",en:"Positives"})]}),e.jsxs("span",{className:"inline-flex items-center gap-1.5",children:[e.jsx("span",{className:"h-2.5 w-2.5 rounded-sm bg-slate-400"})," ",e.jsx(p,{es:"Negativos",en:"Negatives"})]}),e.jsxs("span",{className:"rounded-md border border-line bg-bg-hover/20 px-2 py-1 font-mono",children:[e.jsx(p,{es:"Promedio positivo",en:"Positive average"})," ",(H*100).toFixed(1),"%"]})]})]}),e.jsx("div",{className:"overflow-x-auto border-y border-line bg-bg-hover/10 px-2 pb-1 pt-2",children:e.jsxs("svg",{viewBox:`0 0 ${A} ${l}`,preserveAspectRatio:"xMinYMin meet",className:"h-[300px] min-w-full max-w-none",style:{width:A},role:"img","aria-label":n("Composici\xF3n del target por per\xEDodo","Target composition by period"),"data-period-count":w.length,"data-series-color":"brand-copper",children:[[0,.5,1].map(y=>{const z=j.top+y*g,V=Math.round((1-y)*100);return e.jsxs("g",{children:[e.jsx("line",{x1:j.left,x2:A-j.right,y1:z,y2:z,stroke:"currentColor",className:"text-line",strokeDasharray:y===.5?"4 7":void 0}),e.jsxs("text",{x:j.left-10,y:z+4,textAnchor:"end",fill:"currentColor",className:"text-[10px] font-semibold text-ink-muted",children:[V,"%"]})]},y)}),w.map((y,z)=>{const V=j.left+z*G+(G-_)/2,J=y.positive*g,ee=y.negative*g,ie=j.top+g-J,ue=!!(s&&y.key===s),De=ee>=26,ye=J>=26,Xe=De?j.top+ee/2+3:j.top-10,et=ye?ie+J/2+3:j.top+g+15;return e.jsxs("g",{"data-composition-period":y.key,"data-selected":ue?"true":"false",children:[ue&&e.jsx("rect",{x:V-12,y:j.top-20,width:_+24,height:g+46,rx:"9",fill:"rgb(168 102 45)",opacity:"0.08"}),e.jsx("rect",{x:V,y:j.top,width:_,height:ee,rx:"5",fill:"rgb(148 163 184)",opacity:ue?1:.82}),e.jsx("rect",{x:V,y:ie,width:_,height:J,rx:"5",fill:ue?"rgb(124 69 29)":"rgb(168 102 45)"}),e.jsxs("text",{x:V+_/2,y:Xe,textAnchor:"middle",fill:De?"white":"currentColor",className:`text-[8.5px] font-bold ${De?"":"text-ink-secondary"}`,"data-composition-class":"negative",children:["N ",(y.negative*100).toFixed(1),"%"]}),e.jsxs("text",{x:V+_/2,y:et,textAnchor:"middle",fill:ye?"white":"currentColor",className:`text-[8.5px] font-bold ${ye?"":"text-brand-700 dark:text-brand-300"}`,"data-composition-class":"positive",children:["P ",(y.positive*100).toFixed(1),"%"]}),e.jsx("text",{x:V+_/2,y:l-24,textAnchor:"middle",fill:"currentColor",className:`text-[10px] font-semibold ${ue?"text-brand-700 dark:text-brand-300":"text-ink-muted"}`,children:y.label}),e.jsx("title",{children:`${y.label} \xB7 ${(y.positive*100).toFixed(1)}% positivos \xB7 ${(y.negative*100).toFixed(1)}% negativos`})]},`${y.key}-${z}`)}),e.jsx("path",{d:q,fill:"none",stroke:"rgb(168 102 45)",strokeWidth:"2",strokeLinecap:"round",strokeLinejoin:"round",opacity:"0.9",pointerEvents:"none"}),w.map((y,z)=>{const V=j.left+z*G+G/2,J=j.top+(1-y.positive)*g,ee=!!(s&&y.key===s);return e.jsx("circle",{cx:V,cy:J,r:ee?5:3.5,fill:ee?"rgb(124 69 29)":"rgb(168 102 45)",stroke:"white",strokeWidth:"2",pointerEvents:"none"},`composition-point-${y.key}-${z}`)})]})}),e.jsxs("div",{className:"grid divide-y divide-line sm:grid-cols-2 sm:divide-x sm:divide-y-0 xl:grid-cols-4","data-backtesting-period":fe.key,"data-selected":s&&fe.key===s?"true":"false",children:[e.jsxs("div",{className:"px-4 py-3",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:s?n("Per\xEDodo seleccionado","Selected period"):n("\xDAltimo per\xEDodo","Last period")}),e.jsx("div",{className:"mt-1 font-mono text-base font-bold text-ink-primary",children:fe.label})]}),e.jsxs("div",{className:"px-4 py-3",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"Composici\xF3n observada",en:"Observed composition"})}),e.jsxs("div",{className:"mt-1 flex flex-wrap gap-x-3 gap-y-1 font-mono text-sm font-bold",children:[e.jsxs("span",{className:"text-brand-700 dark:text-brand-300",children:[(fe.positive*100).toFixed(1),e.jsx(p,{es:"% positivos",en:"% positive"})]}),e.jsxs("span",{className:"text-ink-secondary",children:[(fe.negative*100).toFixed(1),e.jsx(p,{es:"% negativos",en:"% negative"})]})]})]}),e.jsxs("div",{className:"px-4 py-3",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"Cambio vs. anterior",en:"Change vs. former"})}),e.jsx("div",{className:`mt-1 font-mono text-base font-bold ${Ee==null?"text-ink-primary":Ee>=0?"text-emerald-600 dark:text-emerald-300":"text-rose-600 dark:text-rose-300"}`,children:Ee==null?n("Sin referencia","No reference"):`${Ee>=0?"+":""}${Ee.toFixed(1)} p.p.`})]}),e.jsxs("div",{className:"px-4 py-3",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"Rango positivo",en:"Positive range"})}),e.jsxs("div",{className:"mt-1 font-mono text-base font-bold text-ink-primary",children:[(F*100).toFixed(1),"% \u2013 ",(Y*100).toFixed(1),"%"]})]})]})]})]})]})}function ja({report:t,sort:a,onSort:s,initialReportName:n}){const r=ce(),o=R.useMemo(()=>ws(t),[t]),c=n.trim()||"Backtesting del modelo",[d,u]=R.useState(c);R.useEffect(()=>{u(c)},[c]);const b=R.useMemo(()=>Se(o.metrics_by_segment).filter(m=>Object.prototype.hasOwnProperty.call(m,"group")),[o]),x=R.useMemo(()=>Pe(o,o.metrics_by_period,{fallbackToGroup:!0}),[o]),M=R.useMemo(()=>Pe(o,o.metrics_by_period_segment),[o]),C=R.useMemo(()=>Se(o.metrics_by_segment_cascade),[o]),k=R.useMemo(()=>Pe(o,o.metrics_by_period_segment_cascade),[o]),L=R.useMemo(()=>Se(o.metrics_by_segment_breakdown),[o]),h=R.useMemo(()=>Pe(o,o.metrics_by_period_segment_breakdown),[o]),i=R.useMemo(()=>ks(o,[...b,...C,...L,...M,...k,...h]),[h,k,M,o,L,C,b]),S=C.length>0,v=L.length>0,P=v?L:S?C:b,f=R.useMemo(()=>{const m=new Set;return P.flatMap(O=>{const D=pe(O,i);return m.has(D)?[]:(m.add(D),[{key:D,label:pt(O,i),row:O,count:B(O.rows)}])})},[P,i]),[N,I]=R.useState("__all__"),[E,w]=R.useState({}),[A,l]=R.useState(!1),j=v,g=!S&&!v&&i.length>1&&b.some(m=>i.every(O=>Object.prototype.hasOwnProperty.call(m,O))),Z=R.useMemo(()=>i.map((m,O)=>({column:m,level:O+1,rows:ia(C,O+1,{},i)})).filter(m=>m.rows.length>0),[C,i]),G=R.useMemo(()=>i.map(m=>({column:m,rows:oa(L,m)})).filter(m=>m.rows.length>0),[L,i]),_=R.useMemo(()=>i.map((m,O)=>({column:m,options:ra(b,i,O,{})})),[i,b]),H=R.useMemo(()=>{const m=new Set;return[...x,...M,...k,...h].filter(ct).flatMap(O=>{const D=re(O);return m.has(D)?[]:(m.add(D),[{key:D,label:ve(O)}])}).sort((O,D)=>O.label.localeCompare(D.label,void 0,{numeric:!0,sensitivity:"base"}))},[x,h,k,M]),[F,Y]=R.useState("__all__"),[he,we]=R.useState(""),me=R.useCallback(()=>{I("__all__"),w({}),we("")},[]),fe=R.useCallback((m,O,D)=>{const U={...E,[m]:D},Q=b.find(je=>ge(je,U,i)),oe={...Object.fromEntries(i.slice(0,O).flatMap(je=>E[je]?[[je,E[je]]]:[])),[m]:D},$e=b.find(je=>ge(je,oe,i)),Ue=Q?U:$e?oe:{[m]:D},nt=na(b,i,{...Ue,[m]:D}),ke=js(b,i,nt);w(nt),I(ke?pe(ke,i):"__all__"),we("")},[i,b,E]),Je=R.useCallback(m=>{I(pe(m,i)),w(cs(m,i)),we("")},[i]),Ee=R.useCallback((m,O)=>{const D={...E};D[m]===O?delete D[m]:D[m]=O;const U=ds(b,C,L,i,D);w(D),I(Object.keys(D).length?U?pe(U,i):"__unavailable__":"__all__"),we("")},[L,C,i,b,E]);R.useEffect(()=>{if(N==="__all__"||v)return;const m=P.find(O=>pe(O,i)===N)??null;if(!m){I("__all__"),w({});return}S?w(cs(m,i)):g&&w(Rt(m,i))},[S,v,g,N,i,P]),R.useEffect(()=>{F!=="__all__"&&(H.some(m=>m.key===F)||Y("__all__"))},[F,H]);const q=v?ds(b,C,L,i,E):N==="__all__"?null:P.find(m=>pe(m,i)===N)??null,y=!!(q&&_e(q)),z=!!(!y&&q&&T(q.segment_column)),V=R.useMemo(()=>i.filter(m=>E[m]),[i,E]),J=R.useCallback(m=>V.length?ge(m,E,V):N==="__all__"||pe(m,i)===N,[i,N,V,E]),ee=R.useMemo(()=>{const m=q?(y?k:z?h:M).filter(J):x,O=new Set(m.filter(ct).map(re));return H.filter(D=>O.has(D.key))},[H,x,h,k,M,z,y,q,J]),ie=F==="__all__"?null:q?(y?k:z?h:M).find(m=>J(m)&&re(m)===F)??null:x.find(m=>re(m)===F)??null,ue=F!=="__all__"?ie??{}:q??(W(o.summary)?o.summary:{}),De=F!=="__all__"?ie&&W(ie.confusion_matrix)?ie.confusion_matrix:null:q&&W(q.confusion_matrix)?q.confusion_matrix:W(o.confusion_matrix)?o.confusion_matrix:null,ye=b.map(Ce),Xe=C.map(Ce),et=L.map(Ce),bt=x.map(Ce),Ge=M.map(Ce),Dt=k.map(Ce),At=h.map(Ce),ht=q?(y?Dt:z?At:Ge).filter(m=>pe(m,i)===N):Ge,$t=F==="__all__"?q?(y?Xe:z?et:ye).filter(m=>pe(m,i)===N):ye:[],Ht=ht.filter(m=>F==="__all__"?!0:re(m)===F),ft=Ht.length?[...$t,...Ht]:$t,zt=bt.filter(m=>F==="__all__"?!0:re(m)===F),vt=q===null&&F==="__all__"&&bt.length?[{...Ce(W(o.summary)?o.summary:{}),period:mt},...zt]:zt,Vt=F==="__all__"?et:At.filter(m=>re(m)===F),Ss=F==="__all__"?ye:Ge.filter(m=>re(m)===F),Gt=v?Ss.filter(m=>ge(m,E,i)):[],Ut=F==="__all__"?Xe:Dt.filter(m=>re(m)===F),Wt=y&&q?_e(q):ms(E,i),Cs=Math.min(Math.max(Wt+1,1),Math.max(i.length,1)),Rs=i.slice(0,Wt),Ms=y?Ut.filter(m=>pe(m,i)===N):[],Es=S?Ut.filter(m=>_e(m)===Cs&&ge(m,E,Rs)&&pe(m,i)!==N):[],qt=S?[...Ms,...Es]:[],Le=ys(q&&ht.length?ht:Object.keys(E).length?[]:bt),Ae=q?pt(q,i):i.filter(m=>E[m]).map(m=>`${m}: ${E[m]}`).join(" \xB7 "),tt=Ae?`Segmento \xB7 ${Ae}`:"General",Kt=F==="__all__"?"":ee.find(m=>m.key===F)?.label??F,st=Kt?`${tt} \xB7 ${Kt}`:tt,wt=F==="__all__"?!Object.keys(E).length||!!q:!!ie,at=ea(ue),Ls=at.Icon,Yt=ls(ue,Ze),Fs=ls(ue,Lt),[yt,Qt]=R.useState("auc");R.useEffect(()=>{const m=gt.find(O=>Le.some(D=>B(D[O])!==null));m&&!Le.some(O=>B(O[yt])!==null)&&Qt(m)},[Le,yt]);const Zt=f.length>0||ee.length>0,Ts=!1;f.length>6||f.slice(0,4);const Ps=R.useMemo(()=>{const m=he.trim().toLowerCase();return m?f.filter(O=>O.label.toLowerCase().includes(m)):f},[f,he]),Fe=i.filter(m=>E[m]).length,Jt=R.useMemo(()=>new Set(ee.map(m=>m.key)),[ee]),Xt=A&&Fe>0?H.filter(m=>Jt.has(m.key)):H,es=R.useCallback(m=>{const O=_e(m),D=i.slice(0,O),Q=ms(E,i)>=O&&D.every(oe=>E[oe]===le(m[oe])),se=D.every(oe=>!E[oe]||E[oe]===le(m[oe]));return{active:Q,compatible:se}},[i,E]),ts=R.useCallback((m,O)=>b.some(D=>le(D[m])===O&&i.every(U=>U===m||!E[U]||le(D[U])===E[U])),[i,b,E]),ss=R.useCallback((m,O)=>{const D=le(O.segment_value),U={...E,[m]:D},Q=E[m]===D,se=b.filter(ke=>ge(ke,U,i)),oe=Q||b.length===0||se.length>0,$e=i.filter(ke=>ke!==m&&E[ke]),Ue=$e.length?se.reduce((ke,je)=>ke+(B(je.rows)??0),0):B(O.rows),nt=$e.length&&oe?`${se.length} ${se.length===1?"combinaci\xF3n compatible":"combinaciones compatibles"}`:void 0;return{active:Q,compatible:oe,count:Ue,detail:nt}},[i,b,E]),Bs=Zt?e.jsxs("aside",{className:"min-w-0 rounded-xl border border-brand-300/55 bg-bg-panel p-3 shadow-sm xl:sticky xl:top-3 xl:max-h-[calc(100vh-2rem)] xl:overflow-y-auto xl:[scrollbar-gutter:stable]","data-testid":"backtesting-filter-sidebar","aria-label":r("Filtros del dashboard de backtesting","Backtesting dashboard filters"),children:[e.jsxs("div",{className:"flex items-start gap-2.5 border-b border-line pb-3",children:[e.jsx("div",{className:"flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-brand-300/70 bg-brand-500/10 text-brand-500",children:e.jsx(Hs,{className:"h-4 w-4"})}),e.jsxs("div",{className:"min-w-0 flex-1",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-[0.16em] text-brand-500",children:e.jsx(p,{es:"Filtros",en:"Filters"})}),e.jsx("div",{className:"mt-0.5 text-sm font-semibold text-ink-primary",children:e.jsx(p,{es:"Explorar resultados",en:"Explore results"})}),e.jsx("div",{className:"mt-1 line-clamp-2 text-[10px] leading-4 text-ink-muted",title:st,children:st})]})]}),e.jsxs("button",{type:"button",className:"mt-3 flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-xs font-bold transition "+(Fe===0&&F==="__all__"?"border-brand-500 bg-brand-500 text-white shadow-sm":"border-line bg-bg-input text-ink-secondary hover:border-brand-300 hover:text-ink-primary"),onClick:()=>{me(),Y("__all__")},children:[e.jsx("span",{children:e.jsx(p,{es:"Vista general",en:"Overview"})}),Fe===0&&F==="__all__"&&e.jsx(Ie,{className:"h-3.5 w-3.5"})]}),e.jsxs("button",{type:"button",role:"switch","aria-checked":A,"data-testid":"backtesting-compatible-only-toggle",className:"mt-2.5 flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition "+(A?"border-brand-400 bg-brand-500/10":"border-line bg-bg-input/60 hover:border-brand-300"),onClick:()=>l(m=>!m),children:[e.jsxs("span",{className:"min-w-0",children:[e.jsx("span",{className:"block text-xs font-semibold text-ink-primary",children:e.jsx(p,{es:"Solo coincidentes",en:"Matching only"})}),e.jsx("span",{className:"mt-0.5 block text-[9px] leading-3.5 text-ink-muted",children:e.jsx(p,{es:"Oculta opciones fuera del corte activo.",en:"Hides options outside the active slice."})})]}),e.jsx("span",{className:"relative h-5 w-9 shrink-0 rounded-full border transition "+(A?"border-brand-500 bg-brand-500":"border-line bg-bg-panel"),"aria-hidden":"true",children:e.jsx("span",{className:"absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform "+(A?"translate-x-[17px]":"translate-x-0.5")})})]}),e.jsxs("div",{className:"mt-3 space-y-2.5",children:[H.length>0&&e.jsx(qe,{title:r("Per\xEDodo","Period"),eyebrow:"Tiempo",count:Xt.length,children:e.jsxs("select",{"aria-label":r("Per\xEDodo del reporte","Reporting period"),className:"h-10 w-full rounded-lg border border-line bg-bg-input px-2.5 text-xs font-semibold text-ink-primary outline-none focus:border-brand-400",value:F,onChange:m=>Y(m.target.value||"__all__"),children:[e.jsx("option",{value:"__all__",children:e.jsx(p,{es:"Todos los per\xEDodos",en:"All periods"})}),Xt.map(m=>e.jsx("option",{value:m.key,"data-compatible":Jt.has(m.key)?"true":"false",children:m.label},m.key))]})}),f.length>0&&e.jsxs("section",{className:"rounded-xl border border-line bg-bg-panel/80 p-2.5",children:[e.jsxs("div",{className:"flex items-center justify-between gap-2 px-1",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-[9px] font-bold uppercase tracking-[0.16em] text-ink-muted",children:e.jsx(p,{es:"Poblaci\xF3n",en:"Population"})}),e.jsx("div",{className:"mt-0.5 text-[11px] font-semibold text-ink-primary",children:e.jsx(p,{es:"Segmentos",en:"Segments"})})]}),e.jsxs("span",{className:"rounded-md border border-line bg-bg-input px-1.5 py-0.5 font-mono text-[9px] font-semibold text-ink-muted",children:[Fe,"/",i.length]})]}),e.jsx("div",{className:"mt-2",children:e.jsx(Ke,{label:r("Todos los segmentos","All segments"),active:Fe===0,onClick:me,optionKey:"__all_segments__"})})]}),!v&&S&&Z.map((m,O)=>{const D=A?m.rows.filter(U=>es(U).compatible):m.rows;return e.jsx(qe,{title:m.column,eyebrow:`Segmento ${O+1}`,count:D.length,children:D.map(U=>{const Q=pe(U,i),se=es(U),oe=_e(U),$e=Tt(U,i).slice(0,Math.max(0,oe-1)).map(Ue=>Ue.value).join(" \u203A ");return e.jsx(Ke,{label:Oe(U.segment_value),detail:$e||void 0,count:B(U.rows),active:se.active,compatible:se.compatible,onClick:()=>{if(se.active){me();return}Je(U)},optionKey:Q},Q)})},m.column)}),v&&G.map((m,O)=>{const D=A?m.rows.filter(U=>ss(m.column,U).compatible):m.rows;return e.jsx(qe,{title:m.column,eyebrow:`Segmento ${O+1}`,count:D.length,children:D.map(U=>{const Q=le(U.segment_value),se=ss(m.column,U);return e.jsx(Ke,{label:Oe(U.segment_value),detail:se.detail,count:se.count,active:se.active,compatible:se.compatible,onClick:()=>Ee(m.column,Q),optionKey:Q},`${m.column}:${Q}`)})},m.column)}),g&&_.map((m,O)=>{const D=E[m.column]??"",U=A?m.options.filter(Q=>ts(m.column,Q.key)):m.options;return e.jsx(qe,{title:m.column,eyebrow:`Segmento ${O+1}`,count:U.length,children:U.map(Q=>e.jsx(Ke,{label:Q.label,count:Q.count,active:D===Q.key,compatible:ts(m.column,Q.key),onClick:()=>{if(D===Q.key){me();return}fe(m.column,O,Q.key)},optionKey:Q.key},Q.key))},m.column)}),!S&&!v&&!g&&f.length>0&&e.jsxs(qe,{title:i[0]??"Segmento",eyebrow:"Segmento",count:f.length,children:[f.length>8&&e.jsxs("label",{className:"mb-2 flex h-9 items-center gap-2 rounded-lg border border-line bg-bg-input px-2.5",children:[e.jsx(gs,{className:"h-3.5 w-3.5 shrink-0 text-ink-muted"}),e.jsx("input",{className:"min-w-0 flex-1 bg-transparent text-xs text-ink-primary outline-none placeholder:text-ink-muted",value:he,onChange:m=>we(m.target.value),placeholder:r("Buscar...","Search..."),"aria-label":r("Buscar segmento","Search segment")})]}),Ps.map(m=>e.jsx(Ke,{label:m.label,count:m.count,active:N===m.key,onClick:()=>{if(N===m.key){me();return}I(m.key),w(Rt(m.row,i))},optionKey:m.key},m.key))]})]}),e.jsx("div",{className:"mt-3 rounded-lg border border-line bg-bg-input/60 px-2.5 py-2 text-[9px] leading-4 text-ink-muted",children:A?r("Solo se muestran posibilidades compatibles con el corte activo.","Only possibilities compatible with active cutting are shown."):r("Todas las posibilidades permanecen visibles. Las compatibles conservan contraste y la ruta activa se resalta.","All possibilities remain visible. Compatible ones retain contrast and the active route is highlighted.")})]}):null;return e.jsxs("div",{className:"space-y-4",children:[e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4 shadow-sm",children:[e.jsxs("div",{className:"flex flex-col gap-3 md:flex-row md:items-start md:justify-between",children:[e.jsxs("div",{className:"flex min-w-0 items-start gap-3",children:[e.jsx("div",{className:"flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-brand-300 bg-brand-500/10 text-brand-500",children:e.jsx(bs,{className:"h-5 w-5"})}),e.jsxs("div",{className:"min-w-0",children:[e.jsx("div",{className:"text-base font-semibold text-ink-primary",children:e.jsx(p,{es:"Backtesting del modelo",en:"Model backtesting"})}),e.jsxs("label",{className:"mt-2 block max-w-xl",children:[e.jsx("span",{className:"mb-1 block text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"Nombre del reporte",en:"Report name"})}),e.jsx("input",{type:"text",value:d,maxLength:120,"aria-label":r("Nombre del reporte de backtesting","Backtesting report name"),placeholder:r("Ej. Backtesting originaci\xF3n cartera julio","E.g. July portfolio origination backtesting"),className:"h-9 w-full rounded-lg border border-line bg-bg-input px-3 text-sm font-semibold text-ink-primary outline-none transition-colors placeholder:text-ink-muted focus:border-brand-400 focus:ring-2 focus:ring-brand-500/10",onChange:m=>u(m.target.value)}),e.jsx("span",{className:"mt-1 block text-[10px] leading-4 text-ink-muted",children:e.jsx(p,{es:"Se usar\xE1 como t\xEDtulo y para identificar el archivo HTML.",en:"It will be used as a title and to identify the HTML file."})})]}),e.jsxs("div",{className:"mt-1 text-sm text-ink-muted",children:[e.jsx(p,{es:"Vista activa:",en:"Active view:"})," ",e.jsx("span",{className:"font-semibold text-ink-secondary",children:st})]}),e.jsxs("div",{className:`mt-3 inline-flex max-w-full items-start gap-2 rounded-xl border px-3 py-2 text-xs ${at.className}`,children:[e.jsx(Ls,{className:"mt-0.5 h-4 w-4 shrink-0"}),e.jsxs("span",{children:[e.jsx("span",{className:"font-semibold",children:at.label}),e.jsx("span",{className:"ml-1 opacity-80",children:at.detail})]})]})]})]}),e.jsxs("button",{type:"button",className:"inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg border border-brand-300 bg-brand-500/10 px-3 text-xs font-bold text-brand-600 shadow-sm transition-colors hover:border-brand-500 hover:bg-brand-500 hover:text-white dark:border-brand-500/40 dark:text-brand-300",onClick:()=>ha(o,d),children:[e.jsx(Qe,{className:"h-4 w-4"}),e.jsx(p,{es:"Descargar HTML",en:"Download HTML"})]})]}),Ts,!wt&&e.jsx("div",{className:"mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100",children:e.jsx(p,{es:"No hay m\xE9tricas calculadas para el corte seleccionado. Dagflow no reemplazar\xE1 este resultado con el agregado general.",en:"There are no metrics calculated for the selected slice. Dagflow will not replace this result with the general aggregate."})}),wt&&Yt.length>0&&e.jsx("div",{className:"mt-4 grid gap-3 md:grid-cols-3",children:Yt.map(m=>e.jsx(ps,{metricKey:m,value:ue[m],prominent:!0},m))})]}),e.jsxs("div",{className:`grid items-start gap-4 ${Zt?"xl:grid-cols-[minmax(0,1fr)_280px] 2xl:grid-cols-[minmax(0,1fr)_300px]":""}`,"data-testid":"backtesting-dashboard-layout",children:[e.jsxs("div",{className:"min-w-0 space-y-4",children:[wt&&e.jsxs("div",{className:"grid gap-4 xl:grid-cols-[1fr_1.08fr]",children:[e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsx("div",{className:"flex items-center justify-between gap-3",children:e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(p,{es:"Indicadores operativos",en:"Operational indicators"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(p,{es:"M\xE9tricas del corte seleccionado para tomar acci\xF3n.",en:"Metrics of the selected cut to take action."})})]})}),e.jsx("div",{className:"mt-3 grid grid-cols-2 gap-2",children:Fs.map(m=>e.jsx(ps,{metricKey:m,value:ue[m]},m))})]}),De&&e.jsx(ca,{confusion:De,scopeLabel:st})]}),Le.length>0&&e.jsx(ya,{rows:Le,metricKey:yt,onMetricKeyChange:Qt,scopeLabel:tt,activePeriodKey:F==="__all__"?void 0:F}),Le.length>0&&e.jsx(ka,{rows:Le,scopeLabel:tt,activePeriodKey:F==="__all__"?void 0:F}),v&&Fe>0&&Gt.length>0&&e.jsx(We,{title:F==="__all__"?"Combinaciones del corte activo":r("Combinaciones del corte por per\xEDodo","Cut combinations per period"),subtitle:r("Muestra las combinaciones completas que sustentan el agregado seleccionado, sin duplicar valores en los filtros.","Shows the complete combinations that support the selected aggregate, without duplicating values \u200B\u200Bin the filters."),rows:Gt,segmentColumns:i,sort:a,onSort:s,maxHeightClass:"max-h-96"}),!v&&S&&qt.length>0&&e.jsx(We,{title:F==="__all__"?"Cascada de segmentos":r("Cascada de segmentos por per\xEDodo","Segment Cascade by Period"),subtitle:q?r("Muestra el corte agregado seleccionado y el siguiente nivel disponible dentro de esa poblaci\xF3n.","Shows the selected aggregate cutoff and the next available level within that population."):r("Muestra el primer nivel de segmentos; al elegir uno, la tabla se acota al siguiente nivel.","Shows the first level of segments; Choosing one narrows the table to the next level."),rows:qt,segmentColumns:i,sort:a,onSort:s,maxHeightClass:"max-h-80"}),v&&Fe===0&&Vt.length>0&&e.jsx(We,{title:F==="__all__"?r("Desagregaci\xF3n por segmento","Disaggregation by segment"):r("Desagregaci\xF3n por segmento y per\xEDodo","Disaggregation by segment and period"),subtitle:F==="__all__"?r("Cada bloque muestra el desempe\xF1o marginal de una columna de segmento, sin mezclar combinaciones.","Each block shows the marginal performance of a segment column, without mixing combinations."):r("Corte marginal para el per\xEDodo seleccionado.","Marginal cut for the selected period."),rows:Vt,segmentColumns:i,sort:a,onSort:s,maxHeightClass:"max-h-80"}),!S&&!v&&ft.length>0?e.jsx(We,{title:Ge.length?F==="__all__"?q?r(`Comparativo general y por per\xEDodo \xB7 ${Ae}`,`General comparison and by period \xB7 ${Ae}`):j?"Combinaciones completas":r("Comparativo general, per\xEDodo y segmento","General comparison, period and segment"):q?r(`Comparativo por per\xEDodo \xB7 ${Ae}`,`Comparison by period \xB7 ${Ae}`):j?r("Combinaciones completas por per\xEDodo","Complete combinations per period"):r("Comparativo por per\xEDodo y segmento","Comparison by period and segment"):"Comparativo por segmento",subtitle:Ge.length?F==="__all__"?j&&q===null?r("Cruce completo de todas las columnas de segmento, separado de la lectura marginal.","Complete crossover of all segment columns, separate from the marginal reading."):r("General resume todos los per\xEDodos; los dem\xE1s cortes muestran el detalle temporal.","General summarizes all periods; The other cuts show the temporal detail."):r("Detalle del per\xEDodo seleccionado por segmento.","Detail of the selected period by segment."):r("General resume todos los per\xEDodos por segmento.","General summarizes all periods by segment."),rows:ft,segmentColumns:i,sort:a,onSort:s,maxHeightClass:"max-h-96"}):!S&&!v&&q===null&&ye.length>0?e.jsx(We,{title:r("Comparativo por segmento","Comparison by segment"),rows:ye,segmentColumns:i,sort:a,onSort:s,maxHeightClass:"max-h-80"}):null,!S&&!v&&q===null&&!ft.length&&vt.length>0&&e.jsx(xt,{title:F==="__all__"?r("M\xE9tricas generales y por per\xEDodo","General and period metrics"):r("M\xE9tricas por per\xEDodo","Metrics by period"),columns:Js(vt),rows:vt,sort:a,onSort:s,maxHeightClass:"max-h-80"})]}),Bs]})]})}function $(t){const a=B(t);return a===null?0:Math.max(0,Math.round(a))}function de(t){return typeof t!="number"||!Number.isFinite(t)?"0.00%":`${(t*100).toFixed(2)}%`}function be(t){return Array.isArray(t)?Se(t):[]}function te({label:t,value:a,hint:s,tone:n="neutral"}){const r=n==="good"?"border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10":n==="warn"?"border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10":n==="bad"?"border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10":n==="brand"?"border-brand-300 bg-brand-500/10":"border-line bg-bg-hover/25";return e.jsxs("div",{className:`rounded-xl border px-4 py-3 ${r}`,children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:t}),e.jsx("div",{className:"mt-2 font-mono text-2xl font-semibold text-ink-primary",children:a}),s&&e.jsx("div",{className:"mt-1 text-xs leading-5 text-ink-secondary",children:s})]})}function ut(t){return T(t.period??t.fecha??t.date??t.group)||"Base completa"}function lt({rows:t,metric:a,title:s,format:n="number",tone:r="brand"}){const o=t.map(f=>({row:f,value:B(f[a])})).filter(f=>f.value!==null),c=f=>n==="percent"?de(f):n==="psi"?ne(f):Math.round(f).toLocaleString(),d={brand:"#2563eb",warn:"#d97706",bad:"#dc2626",good:"#059669"};if(!o.length)return null;const u=Math.max(420,o.length*84),b=210,x={top:28,right:24,bottom:58,left:64},M=o.map(f=>f.value),C=Math.max(...M,n==="percent"?.01:1),k=Math.min(...M,0),L=Math.max(1e-4,C-k),h=o.map((f,N)=>{const I=x.left+(o.length===1?(u-x.left-x.right)/2:N/Math.max(1,o.length-1)*(u-x.left-x.right)),E=x.top+(1-(f.value-k)/L)*(b-x.top-x.bottom);return{...f,x:I,y:E}}),i=h.map((f,N)=>`${N===0?"M":"L"} ${f.x.toFixed(1)} ${f.y.toFixed(1)}`).join(" "),S=`${i} L ${h[h.length-1].x.toFixed(1)} ${b-x.bottom} L ${h[0].x.toFixed(1)} ${b-x.bottom} Z`,v=[C,k+L/2,k],P=d[r];return e.jsxs("div",{className:"min-w-0 rounded-xl border border-line bg-bg-panel p-3",children:[e.jsxs("div",{className:"flex items-start justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-bold text-ink-primary",children:s}),e.jsxs("div",{className:"mt-0.5 text-xs text-ink-muted",children:[e.jsx(p,{es:"\xDAltimo corte:",en:"Last cut:"})," ",e.jsx("span",{className:"font-mono font-semibold text-ink-secondary",children:c(h[h.length-1].value)})]})]}),e.jsx("span",{className:"rounded-md border border-line bg-bg-input px-2 py-1 text-[10px] font-bold uppercase text-ink-muted",children:a.replace(/_/g," ")})]}),e.jsx("div",{className:"mt-3 overflow-x-auto",children:e.jsxs("svg",{viewBox:`0 0 ${u} ${b}`,width:u,height:b,className:"max-w-none",children:[e.jsx("path",{d:S,fill:P,opacity:"0.1"}),v.map(f=>{const N=x.top+(1-(f-k)/L)*(b-x.top-x.bottom);return e.jsxs("g",{children:[e.jsx("line",{x1:x.left,x2:u-x.right,y1:N,y2:N,stroke:"#cbd5e1",strokeDasharray:"4 7",opacity:"0.6"}),e.jsx("text",{x:x.left-10,y:N+4,textAnchor:"end",className:"fill-ink-muted text-[10px] font-bold",children:c(f)})]},f)}),e.jsx("path",{d:i,fill:"none",stroke:P,strokeWidth:3.5,strokeLinecap:"round",strokeLinejoin:"round"}),h.map((f,N)=>e.jsxs("g",{children:[e.jsx("circle",{cx:f.x,cy:f.y,r:4.5,fill:P,stroke:"white",strokeWidth:2}),e.jsx("text",{x:f.x,y:b-x.bottom+24,transform:`rotate(-28 ${f.x} ${b-x.bottom+24})`,textAnchor:"end",className:"fill-ink-muted text-[10px] font-bold",children:ut(f.row)})]},`${ut(f.row)}-${N}`))]})})]})}function Na({rows:t}){const a=t.some(s=>B(s.psi_max)!==null||T(s.psi_worst_column));return e.jsx("div",{className:"overflow-auto rounded-lg border border-line",children:e.jsxs("table",{className:"min-w-full text-left text-xs",children:[e.jsx("thead",{className:"bg-bg-hover/60 text-[10px] uppercase tracking-wider text-ink-muted",children:e.jsxs("tr",{children:[e.jsx("th",{className:"px-3 py-2",children:e.jsx(p,{es:"Fecha",en:"Date"})}),e.jsx("th",{className:"px-3 py-2",children:e.jsx(p,{es:"Filas",en:"Rows"})}),e.jsx("th",{className:"px-3 py-2",children:e.jsx(p,{es:"Faltantes",en:"Missing"})}),e.jsx("th",{className:"px-3 py-2",children:e.jsx(p,{es:"% faltantes",en:"% missing"})}),e.jsx("th",{className:"px-3 py-2",children:e.jsx(p,{es:"Duplicados",en:"Duplicates"})}),e.jsx("th",{className:"px-3 py-2",children:e.jsx(p,{es:"% duplicados",en:"% duplicates"})}),a&&e.jsx("th",{className:"px-3 py-2",children:e.jsx(p,{es:"PSI m\xE1ximo",en:"maximum PSI"})}),a&&e.jsx("th",{className:"px-3 py-2",children:e.jsx(p,{es:"Mayor PSI",en:"Higher PSI"})})]})}),e.jsx("tbody",{className:"divide-y divide-line bg-bg-input/40",children:t.slice(0,40).map((s,n)=>e.jsxs("tr",{children:[e.jsx("td",{className:"px-3 py-2 font-mono font-semibold text-ink-primary",children:ut(s)}),e.jsx("td",{className:"px-3 py-2 text-ink-secondary",children:$(s.rows).toLocaleString()}),e.jsx("td",{className:"px-3 py-2 text-ink-secondary",children:$(s.missing_cells).toLocaleString()}),e.jsx("td",{className:"px-3 py-2 text-ink-secondary",children:de(B(s.missing_pct)??0)}),e.jsx("td",{className:"px-3 py-2 text-ink-secondary",children:$(s.duplicate_rows).toLocaleString()}),e.jsx("td",{className:"px-3 py-2 text-ink-secondary",children:de(B(s.duplicate_pct)??0)}),a&&e.jsx("td",{className:"px-3 py-2 text-ink-secondary",children:B(s.psi_max)===null?"N/A":ne(s.psi_max)}),a&&e.jsx("td",{className:"px-3 py-2 font-mono text-ink-secondary",children:T(s.psi_worst_column)||"N/A"})]},`${ut(s)}-${n}`))})]})})}function _a({row:t,totalRows:a}){const s=T(t.column)||"columna",n=T(t.dtype)||"Unknown",r=$(t.missing),o=B(t.missing_pct)??(a?r/a:0),c=$(t.n_unique),d=a?Math.min(1,c/a):0,u=o>=.2?"border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10":o>0?"border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10":"border-line bg-bg-panel";return e.jsxs("div",{className:`rounded-xl border p-3 ${u}`,children:[e.jsxs("div",{className:"flex min-w-0 items-start justify-between gap-3",children:[e.jsxs("div",{className:"min-w-0",children:[e.jsx("div",{className:"truncate font-mono text-sm font-semibold text-ink-primary",title:s,children:s}),e.jsx("div",{className:"mt-1 inline-flex rounded-md border border-line bg-bg-input px-2 py-0.5 font-mono text-[10px] font-semibold text-ink-muted",children:n})]}),e.jsxs("span",{className:"rounded-md border border-line bg-bg-input px-2 py-1 font-mono text-xs font-semibold text-ink-secondary",children:[c.toLocaleString()," ",e.jsx(p,{es:"\xFAnicos",en:"unique"})]})]}),e.jsxs("div",{className:"mt-3 space-y-2",children:[e.jsxs("div",{children:[e.jsxs("div",{className:"flex items-center justify-between gap-2 text-[11px] font-semibold text-ink-secondary",children:[e.jsx("span",{children:e.jsx(p,{es:"Faltantes",en:"Missing"})}),e.jsxs("span",{className:"font-mono",children:[r.toLocaleString()," \xB7 ",de(o)]})]}),e.jsx("div",{className:"mt-1 h-2 overflow-hidden rounded-full bg-bg-input",children:e.jsx("div",{className:"h-full rounded-full bg-rose-400",style:{width:Ye(o)}})})]}),e.jsxs("div",{children:[e.jsxs("div",{className:"flex items-center justify-between gap-2 text-[11px] font-semibold text-ink-secondary",children:[e.jsx("span",{children:e.jsx(p,{es:"Cardinalidad",en:"Cardinality"})}),e.jsx("span",{className:"font-mono",children:de(d)})]}),e.jsx("div",{className:"mt-1 h-2 overflow-hidden rounded-full bg-bg-input",children:e.jsx("div",{className:"h-full rounded-full bg-brand-500",style:{width:Ye(d)}})})]})]})]})}function Sa({report:t}){const a=ce(),s=W(t.summary)?t.summary:{},n=be(t.profile_columns),r=n.length?n:be(t.missing_by_column),o=$(s.rows),c=$(s.columns)||n.length,d=$(s.missing_cells),u=$(s.duplicate_rows),b=o*c,x=b?d/b:0,M=o?u/o:0,C=$(s.columns_with_missing),k=r.length?r.filter(E=>$(E.missing)>0).length:C,L=[...r].sort((E,w)=>$(w.missing)-$(E.missing))[0],h=be(t.quality_trend),i=W(t.psi)?t.psi:null,S=i&&W(i.summary)?i.summary:{},v=T(S.mode)==="not_applicable_without_analysis_date",P=B(S.max_psi),f=$(S.alert_columns),N=n.length>0&&!i,I=d===0&&u===0;return e.jsxs("div",{className:"space-y-4",children:[e.jsx("div",{className:"rounded-2xl border p-4 "+(I?"border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10":"border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10"),children:e.jsxs("div",{className:"flex flex-wrap items-start justify-between gap-3",children:[e.jsxs("div",{className:"flex items-start gap-3",children:[e.jsx("div",{className:"rounded-xl border border-current/20 bg-white/50 p-2 dark:bg-white/10",children:I?e.jsx(Ie,{className:"h-5 w-5 text-emerald-600 dark:text-emerald-200"}):e.jsx(ze,{className:"h-5 w-5 text-amber-700 dark:text-amber-200"})}),e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-bold text-ink-primary",children:I?a("Dataset sin alertas visibles","Dataset without visible alerts"):a("Perfil de calidad con puntos de revisi\xF3n","Quality profile with review points")}),e.jsx("p",{className:"mt-1 max-w-3xl text-xs leading-5 text-ink-secondary",children:I?a("No se detectaron celdas faltantes ni filas duplicadas en este reporte.","No missing cells or duplicate rows were detected in this report."):a("Revisa las columnas con faltantes y las filas duplicadas antes de usar este dataset en nodos posteriores.","Check for missing columns and duplicate rows before using this dataset in subsequent nodes.")})]})]}),e.jsxs("div",{className:"flex shrink-0 flex-col items-stretch gap-2 sm:items-end",children:[e.jsx("span",{className:"rounded-lg border border-current/20 bg-white/50 px-3 py-1 text-xs font-bold text-ink-secondary dark:bg-white/10",children:e.jsx(p,{es:"Calidad de datos",en:"Data quality"})}),e.jsxs("button",{type:"button",className:"inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-brand-300 bg-white/60 px-3 text-xs font-black text-brand-700 shadow-sm transition hover:border-brand-500 hover:bg-brand-500 hover:text-white dark:border-brand-500/40 dark:bg-white/10 dark:text-brand-100",onClick:()=>Bt(t,"quality"),children:[e.jsx(Qe,{className:"h-4 w-4"}),e.jsx(p,{es:"Descargar HTML",en:"Download HTML"})]})]})]})}),e.jsxs("div",{className:"grid grid-cols-1 gap-3 md:grid-cols-4",children:[e.jsx(te,{label:a("Filas","Rows"),value:o.toLocaleString(),hint:`${c.toLocaleString()} columnas analizadas`,tone:"brand"}),e.jsx(te,{label:a("Faltantes","Missing"),value:d.toLocaleString(),hint:`${de(x)} de celdas`,tone:d?"warn":"good"}),e.jsx(te,{label:a("Columnas con nulos","Columns with nulls"),value:`${k}/${c||n.length}`,hint:L?`Mayor: ${T(L.column)}`:"Sin columnas cr\xEDticas",tone:k?"warn":"good"}),e.jsx(te,{label:a("Duplicados","Duplicates"),value:u.toLocaleString(),hint:`${de(M)} de filas`,tone:u?"bad":"good"})]}),(h.length>0||i)&&e.jsxs("div",{className:"grid grid-cols-1 gap-3 md:grid-cols-3",children:[h.length>0&&e.jsx(te,{label:a("Cortes analizados","Cutoffs analyzed"),value:h.length.toLocaleString(),hint:a("Tendencia por fecha de an\xE1lisis","Trend by analysis date"),tone:"brand"}),i&&e.jsxs(e.Fragment,{children:[e.jsx(te,{label:a("PSI m\xE1ximo","maximum PSI"),value:ne(P),hint:T(S.worst_column)||"Variable m\xE1s inestable",tone:ae(P)==="alert"?"bad":ae(P)==="watch"?"warn":"good"}),e.jsx(te,{label:a("Variables en alerta PSI","Variables in PSI alert"),value:f.toLocaleString(),hint:"PSI >= 0.25",tone:f?"bad":"good"})]})]}),h.length>0&&e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"flex flex-wrap items-center justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(p,{es:"Resumen por fecha de an\xE1lisis",en:"Summary by analysis date"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(p,{es:"Cada fila refleja las m\xE9tricas calculadas para ese corte. Si no configuraste fecha, Dagflow resume la base completa.",en:"Each row reflects the metrics calculated for that slice. If you didn't set a date, Dagflow summarizes the entire database."})})]}),e.jsxs("span",{className:"rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary",children:[h.length," ",e.jsx(p,{es:"corte(s)",en:"courteous)"})]})]}),h.length>1&&e.jsxs("div",{className:"mt-4 grid grid-cols-1 gap-3 xl:grid-cols-2",children:[e.jsx(lt,{rows:h,metric:"rows",title:a("Volumen en el tiempo","Volume over time"),tone:"brand"}),e.jsx(lt,{rows:h,metric:"missing_pct",title:a("Tasa de faltantes","Missing rate"),format:"percent",tone:"warn"}),e.jsx(lt,{rows:h,metric:"duplicate_pct",title:a("Tasa de duplicados","Duplicate rate"),format:"percent",tone:"bad"}),h.some(E=>B(E.psi_max)!==null)&&e.jsx(lt,{rows:h,metric:"psi_max",title:a("PSI m\xE1ximo por corte","Maximum PSI by cutoff"),format:"psi",tone:"bad"})]}),e.jsx("div",{className:"mt-4",children:e.jsx(Na,{rows:h})})]}),v&&e.jsxs("div",{className:"rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100",children:[e.jsx("div",{className:"font-bold",children:e.jsx(p,{es:"PSI omitido en este reporte",en:"PSI omitted from this report"})}),e.jsx("div",{className:"mt-1 text-xs leading-5",children:e.jsx(p,{es:"PSI necesita una fecha de an\xE1lisis para comparar periodos. El resto de m\xE9tricas se calcul\xF3 sobre toda la base.",en:"PSI needs an analysis date to compare periods. The rest of the metrics were calculated on the entire basis."})})]}),i&&!v&&e.jsx(Ns,{report:i}),N&&e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"flex flex-wrap items-center justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(p,{es:"Perfil visual por columna",en:"Visual profile by column"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(p,{es:"Faltantes y cardinalidad por variable, priorizado para lectura r\xE1pida.",en:"Missing and cardinality by variable, prioritized for quick reading."})})]}),e.jsxs("span",{className:"rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary",children:[n.length," ",e.jsx(p,{es:"columnas",en:"columns"})]})]}),e.jsx("div",{className:"mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2",children:n.slice().sort((E,w)=>$(w.missing)-$(E.missing)||T(E.column).localeCompare(T(w.column))).slice(0,12).map((E,w)=>e.jsx(_a,{row:E,totalRows:o},`${T(E.column)}-${w}`))})]})]})}function Ca({report:t}){const a=ce(),s=W(t.summary)?t.summary:{},n=be(t.columns),r=$(s.rows),o=$(s.columns_with_missing),c=n.slice().sort((b,x)=>$(x.missing)-$(b.missing)||T(b.column).localeCompare(T(x.column))),d=c[0]?$(c[0].missing):0,u=c[0]?B(c[0].missing_pct)??0:0;return e.jsxs("div",{className:"space-y-4",children:[e.jsx("div",{className:"rounded-2xl border p-4 "+(o?"border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10":"border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10"),children:e.jsxs("div",{className:"flex flex-wrap items-start justify-between gap-3",children:[e.jsxs("div",{className:"flex items-start gap-3",children:[e.jsx("div",{className:"rounded-xl border border-current/20 bg-white/50 p-2 dark:bg-white/10",children:o?e.jsx(ze,{className:"h-5 w-5 text-amber-700 dark:text-amber-200"}):e.jsx(Ie,{className:"h-5 w-5 text-emerald-600 dark:text-emerald-200"})}),e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-bold text-ink-primary",children:o?"Faltantes detectados":a("Sin faltantes visibles","No visible missing")}),e.jsx("p",{className:"mt-1 max-w-3xl text-xs leading-5 text-ink-secondary",children:o?a("Prioriza las columnas con mayor concentraci\xF3n de nulos antes de entrenar, puntuar o publicar este dataset.","Prioritize columns with the highest concentration of nulls before training, scoring, or publishing this dataset."):a("El reporte no encontr\xF3 valores nulos en las columnas evaluadas.","The report did not find null values \u200B\u200Bin the evaluated columns.")})]})]}),e.jsxs("button",{type:"button",className:"inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-brand-300 bg-white/60 px-3 text-xs font-black text-brand-700 shadow-sm transition hover:border-brand-500 hover:bg-brand-500 hover:text-white dark:border-brand-500/40 dark:bg-white/10 dark:text-brand-100",onClick:()=>Bt(t,"missing"),children:[e.jsx(Qe,{className:"h-4 w-4"}),e.jsx(p,{es:"Descargar HTML",en:"Download HTML"})]})]})}),e.jsxs("div",{className:"grid grid-cols-1 gap-3 md:grid-cols-3",children:[e.jsx(te,{label:a("Filas evaluadas","Evaluated rows"),value:r.toLocaleString(),hint:"Base del c\xE1lculo de faltantes",tone:"brand"}),e.jsx(te,{label:a("Columnas con faltantes","Columns with missing"),value:`${o}/${n.length}`,hint:o?"Requieren limpieza o imputaci\xF3n":"Sin faltantes detectados",tone:o?"warn":"good"}),e.jsx(te,{label:a("Mayor concentraci\xF3n","Greater concentration"),value:de(u),hint:c[0]?`${T(c[0].column)} \xB7 ${d.toLocaleString()} nulos`:"Sin columnas cr\xEDticas",tone:d?"bad":"good"})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"flex flex-wrap items-center justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(p,{es:"Mapa visual de faltantes",en:"Visual map of missing items"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(p,{es:"Las columnas m\xE1s cr\xEDticas aparecen primero.",en:"The most critical columns appear first."})})]}),e.jsxs("span",{className:"rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary",children:[n.length," ",e.jsx(p,{es:"columnas",en:"columns"})]})]}),c.length===0?e.jsx("div",{className:"mt-4 rounded-lg border border-dashed border-line px-4 py-8 text-center text-sm text-ink-muted",children:e.jsx(p,{es:"No hay columnas para mostrar.",en:"There are no columns to display."})}):e.jsx("div",{className:"mt-4 space-y-2",children:c.slice(0,18).map((b,x)=>{const M=T(b.column)||`columna ${x+1}`,C=$(b.missing),k=B(b.missing_pct)??(r?C/r:0),L=k>=.2?"bg-rose-500":k>0?"bg-amber-500":"bg-emerald-500";return e.jsxs("div",{className:"grid grid-cols-[minmax(130px,0.8fr)_minmax(160px,1.4fr)_92px] items-center gap-3 rounded-lg border border-line bg-bg-hover/20 px-3 py-2",children:[e.jsx("div",{className:"min-w-0 truncate font-mono text-xs font-semibold text-ink-primary",title:M,children:M}),e.jsx("div",{className:"h-2 overflow-hidden rounded-full bg-bg-input",children:e.jsx("div",{className:`h-full rounded-full ${L}`,style:{width:Ye(k)}})}),e.jsxs("div",{className:"text-right font-mono text-xs text-ink-secondary",children:[C.toLocaleString()," \xB7 ",de(k)]})]},`${M}-${x}`)})})]})]})}function Ra({report:t}){const a=ce(),s=W(t.summary)?t.summary:{},n=$(s.rows),r=$(s.duplicate_rows),o=n?r/n:0,c=Array.isArray(s.subset)?s.subset.map(b=>T(b)).filter(Boolean):[],d=r===0?"good":o>=.05?"bad":"warn",u=r===0?"No se detectaron duplicados":o>=.05?"Duplicados relevantes detectados":"Duplicados bajos, revisar criterio";return e.jsx("div",{className:"space-y-4",children:e.jsxs("div",{className:"rounded-2xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"mb-4 flex flex-wrap items-start justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-bold text-ink-primary",children:e.jsx(p,{es:"Diagn\xF3stico de duplicados",en:"Duplicate diagnosis"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(p,{es:"Volumen, proporci\xF3n y criterio usado para marcar filas repetidas.",en:"Volume, proportion and criteria used to mark repeated rows."})})]}),e.jsxs("button",{type:"button",className:"inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-brand-300 bg-brand-500/10 px-3 text-xs font-black text-brand-700 shadow-sm transition hover:border-brand-500 hover:bg-brand-500 hover:text-white dark:border-brand-500/40 dark:text-brand-100",onClick:()=>Bt(t,"duplicates"),children:[e.jsx(Qe,{className:"h-4 w-4"}),e.jsx(p,{es:"Descargar HTML",en:"Download HTML"})]})]}),e.jsxs("div",{className:"grid grid-cols-1 gap-4 lg:grid-cols-[260px_1fr]",children:[e.jsxs("div",{className:"flex flex-col items-center justify-center rounded-xl border border-line bg-bg-hover/20 p-4 text-center",children:[e.jsxs("div",{className:"relative h-40 w-40 rounded-full border-[14px] border-bg-input",children:[e.jsx("div",{className:"absolute inset-[-14px] rounded-full border-[14px] "+(d==="good"?"border-emerald-400":d==="bad"?"border-rose-400":"border-amber-400"),style:{clipPath:`inset(${100-Math.max(2,Math.min(100,o*100))}% 0 0 0)`}}),e.jsxs("div",{className:"absolute inset-0 flex flex-col items-center justify-center",children:[e.jsx("div",{className:"font-mono text-3xl font-semibold text-ink-primary",children:de(o)}),e.jsx("div",{className:"mt-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"duplicado",en:"duplicate"})})]})]}),e.jsx("div",{className:"mt-4 text-sm font-semibold text-ink-primary",children:u})]}),e.jsxs("div",{className:"space-y-3",children:[e.jsxs("div",{className:"grid grid-cols-1 gap-3 md:grid-cols-3",children:[e.jsx(te,{label:a("Filas","Rows"),value:n.toLocaleString(),hint:"Total analizado",tone:"brand"}),e.jsx(te,{label:a("Duplicadas","Duplicates"),value:r.toLocaleString(),hint:"Filas marcadas como duplicadas",tone:d}),e.jsx(te,{label:a("Llave usada","Key used"),value:c.length?`${c.length}`:"Fila completa",hint:c.length?c.slice(0,3).join(", ")+(c.length>3?` +${c.length-3}`:""):"Sin subset custom",tone:"neutral"})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"Criterio de duplicado",en:"Duplicate criterion"})}),e.jsx("div",{className:"mt-2 flex flex-wrap gap-2",children:c.length?c.map(b=>e.jsx("span",{className:"rounded-full border border-brand-300/50 bg-brand-500/10 px-2.5 py-1 font-mono text-xs font-semibold text-brand-700 dark:text-brand-100",children:b},b)):e.jsx("span",{className:"rounded-full border border-line bg-bg-input px-2.5 py-1 text-xs font-semibold text-ink-secondary",children:e.jsx(p,{es:"Toda la fila",en:"the whole row"})})}),e.jsx("p",{className:"mt-3 text-xs leading-5 text-ink-secondary",children:r===0?a("El criterio actual no encontr\xF3 duplicados. Este resultado es apto para continuar, salvo que necesites una llave de negocio m\xE1s estricta.","The current criteria found no duplicates. This result is suitable to continue, unless you need a stricter business key."):a("Si estos duplicados son inesperados, ajusta la llave o agrega un nodo Drop Duplicates antes de continuar el flujo.","If these duplicates are unexpected, adjust the key or add a Drop Duplicates node before continuing the flow.")})]})]})]})]})})}function xe(t,a="psi"){return Math.max(0,B(t[a])??0)}function ne(t){const a=B(t);return a===null?"0.0000":a>=10?a.toFixed(2):a>=1?a.toFixed(3):a.toFixed(4)}function ae(t){const a=B(t)??0;return a>=.25?"alert":a>=.1?"watch":"stable"}function Ot(t){return t==="alert"?"Alerta":t==="watch"?"Revisar":"Estable"}function Ma(t){return t==="alert"?"Cambio fuerte de distribuci\xF3n. Prioriza estas variables antes de continuar.":t==="watch"?"Movimiento moderado. Conviene revisar tendencia y negocio.":"Distribuci\xF3n dentro del rango esperado."}function dt(t){return t==="alert"?"border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-100":t==="watch"?"border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100":"border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100"}function Ea(t){return t==="alert"?"bg-rose-500":t==="watch"?"bg-amber-500":"bg-emerald-500"}function He(t){return T(t)||"Sin periodo"}function La(t,a,s,n){const r=new Map;return a.length?a.forEach(o=>{const c=He(o.period??o.actual_period),d=He(o.expected_period??o.reference_period);be(o.columns).forEach(u=>{const b=T(u.column);if(!b)return;const x=r.get(b)??[];x.push({period:c,reference:d,value:xe(u)}),r.set(b,x)})}):t.forEach(o=>{const c=T(o.column);c&&r.set(c,[{period:s,reference:n,value:xe(o)}])}),Array.from(r.entries()).map(([o,c])=>{const d=c.length?c:[{period:s,reference:n,value:0}],u=d[d.length-1],b=d.reduce((M,C)=>C.value>M.value?C:M,d[0]),x=d.reduce((M,C)=>M+C.value,0)/d.length;return{column:o,latest:u.value,latestPeriod:u.period,peak:b.value,peakPeriod:b.period,average:x,points:d}}).sort((o,c)=>c.peak-o.peak||c.latest-o.latest||o.column.localeCompare(c.column))}function Fa(t){return t==="alert"?"border-rose-200 bg-rose-500 text-white shadow-sm shadow-rose-500/15":t==="watch"?"border-amber-200 bg-amber-400 text-amber-950 shadow-sm shadow-amber-500/15":"border-emerald-200 bg-emerald-500 text-white shadow-sm shadow-emerald-500/15"}function Ta({points:t}){const n=Math.max(.3,...t.map(d=>d.value)),r=d=>t.length===1?112/2:d/(t.length-1)*104+4,o=d=>4+(1-Math.min(1,d/n))*26,c=t.map((d,u)=>`${u===0?"M":"L"} ${r(u)} ${o(d.value)}`).join(" ");return e.jsxs("svg",{viewBox:"0 0 112 34",className:"h-9 w-28","aria-hidden":"true",children:[e.jsx("path",{d:c,fill:"none",stroke:"#2563eb",strokeWidth:"3",strokeLinecap:"round",strokeLinejoin:"round"}),t.map((d,u)=>{const b=ae(d.value),x=b==="alert"?"#f43f5e":b==="watch"?"#f59e0b":"#10b981";return e.jsx("circle",{cx:r(u),cy:o(d.value),r:"3.5",fill:x,stroke:"white",strokeWidth:"1.5"},`${d.period}-${u}`)})]})}function Pa({trend:t}){const a=ce();if(!t||t.points.length===0)return e.jsx("div",{className:"flex min-h-[250px] items-center justify-center rounded-xl border border-dashed border-line bg-bg-hover/20 px-4 text-center text-sm text-ink-muted",children:e.jsx(p,{es:"Ejecuta el PSI con columna de periodo para ver la evoluci\xF3n por variable.",en:"Run the PSI with period column to see the evolution by variable."})});const s=t.points,n=760,r=260,o={top:28,right:34,bottom:52,left:76},c=n-o.left-o.right,d=r-o.top-o.bottom,u=Math.max(.3,t.peak)*1.1,b=h=>o.left+(s.length===1?c/2:h/(s.length-1)*c),x=h=>o.top+(1-Math.min(1,h/u))*d,M=s.map((h,i)=>`${i===0?"M":"L"} ${b(i)} ${x(h.value)}`).join(" "),C=[.1,.25].filter(h=>h<u),k=u<=2,L=[0,u].filter((h,i,S)=>i===0||Math.abs(h-S[i-1])>.02);return e.jsx("div",{className:"rounded-xl border border-line bg-bg-panel p-3",children:e.jsxs("svg",{viewBox:`0 0 ${n} ${r}`,className:"h-72 w-full overflow-visible",role:"img","aria-label":`Tendencia PSI de ${t.column}`,children:[e.jsx("rect",{x:"0",y:"0",width:n,height:r,rx:"16",className:"fill-bg-hover/20"}),C.map(h=>{const i=x(h),S=h>=.25?"#f43f5e":"#f59e0b";return e.jsxs("g",{children:[e.jsx("line",{x1:o.left,x2:n-o.right,y1:i,y2:i,stroke:S,strokeDasharray:"5 8",opacity:"0.3"}),k&&e.jsx("text",{x:n-o.right+8,y:i+4,className:"fill-ink-muted text-[10px] font-bold",children:h>=.25?"alerta":a("revisar","review")})]},`threshold-${h}`)}),L.map(h=>{const i=x(h);return e.jsxs("g",{children:[e.jsx("line",{x1:o.left,x2:n-o.right,y1:i,y2:i,stroke:"#cbd5e1",strokeDasharray:h===0?"0":"5 8",opacity:"0.55"}),e.jsx("text",{x:o.left-12,y:i+4,textAnchor:"end",className:"fill-ink-muted text-[11px] font-bold",children:ne(h)})]},`tick-${h}`)}),s.length>1&&e.jsx("path",{d:M,fill:"none",stroke:"#2563eb",strokeWidth:"4",strokeLinecap:"round",strokeLinejoin:"round"}),s.map((h,i)=>{const S=b(i),v=x(h.value),P=ae(h.value),f=P==="alert"?"#f43f5e":P==="watch"?"#f59e0b":"#10b981",N=i===0?S+28:i===s.length-1?S-10:S,I=i===0?"start":i===s.length-1?"end":"middle";return e.jsxs("g",{children:[e.jsx("line",{x1:S,x2:S,y1:o.top,y2:r-o.bottom,stroke:"#cbd5e1",strokeDasharray:"2 10",opacity:"0.6"}),e.jsx("circle",{cx:S,cy:v,r:"8",fill:f,stroke:"white",strokeWidth:"3"}),e.jsx("text",{x:N,y:Math.max(18,v-14),textAnchor:I,className:"fill-ink-primary text-[12px] font-black",children:ne(h.value)}),e.jsx("text",{x:S,y:r-o.bottom+22,textAnchor:"middle",className:"fill-ink-secondary text-[11px] font-bold",children:h.period}),e.jsxs("text",{x:S,y:r-o.bottom+38,textAnchor:"middle",className:"fill-ink-muted text-[10px] font-semibold",children:["vs ",h.reference]})]},`${h.period}-${i}`)})]})})}function Ba({trends:t,selectedColumn:a,onSelectColumn:s}){const n=Array.from(new Set(t.flatMap(c=>c.points.map(d=>d.period)))),r=t.slice(0,14),o=`minmax(180px, 1.4fr) repeat(${Math.max(1,n.length)}, minmax(96px, 1fr))`;return!r.length||!n.length?e.jsx("div",{className:"flex min-h-[260px] items-center justify-center rounded-xl border border-dashed border-line bg-bg-hover/20 px-4 text-center text-sm text-ink-muted",children:e.jsx(p,{es:"No hay periodos suficientes para construir el mapa de calor.",en:"There are not enough periods to build the heat map."})}):e.jsx("div",{className:"overflow-x-auto rounded-xl border border-line bg-bg-panel",children:e.jsxs("div",{className:"min-w-[720px]",children:[e.jsxs("div",{className:"grid border-b border-line bg-bg-hover/30 text-[11px] font-black uppercase tracking-wider text-ink-muted",style:{gridTemplateColumns:o},children:[e.jsx("div",{className:"px-3 py-2",children:e.jsx(p,{es:"Variable",en:"Variable"})}),n.map(c=>e.jsx("div",{className:"px-3 py-2 text-center",children:c},c))]}),e.jsx("div",{className:"divide-y divide-line",children:r.map(c=>{const d=c.column===a;return e.jsxs("button",{type:"button",className:`grid w-full items-center text-left transition ${d?"bg-blue-50/80 ring-1 ring-inset ring-blue-300 dark:bg-blue-500/10 dark:ring-blue-500/30":"hover:bg-bg-hover/50"}`,style:{gridTemplateColumns:o},onClick:()=>s(c.column),children:[e.jsxs("div",{className:"min-w-0 px-3 py-2",children:[e.jsx("div",{className:"truncate font-mono text-xs font-bold text-ink-primary",title:c.column,children:c.column}),e.jsxs("div",{className:"mt-0.5 text-[10px] font-semibold text-ink-muted",children:[e.jsx(p,{es:"pico",en:"peak"})," ",ne(c.peak)," \xB7 ",Ot(ae(c.latest))]})]}),n.map(u=>{const b=c.points.find(M=>M.period===u),x=ae(b?.value??0);return e.jsx("div",{className:"px-2 py-2",children:b?e.jsx("div",{className:`rounded-lg border px-2 py-2 text-center font-mono text-xs font-black ${Fa(x)}`,children:ne(b.value)}):e.jsx("div",{className:"rounded-lg border border-dashed border-line bg-bg-hover/20 px-2 py-2 text-center text-xs text-ink-muted",children:"-"})},`${c.column}-${u}`)})]},c.column)})})]})})}function Oa({trend:t,selected:a,onSelect:s}){const n=ae(t.latest),r=t.points.length>1?t.points[t.points.length-2].value:null,o=r===null?null:t.latest-r,c=o===null?"sin hist\xF3rico previo":`${o>=0?"+":""}${ne(o)}`;return e.jsxs("button",{type:"button",className:`rounded-xl border p-3 text-left transition ${a?"border-blue-400 bg-blue-50 shadow-sm dark:border-blue-500/40 dark:bg-blue-500/10":"border-line bg-bg-panel hover:border-blue-300 hover:bg-bg-hover/40"}`,onClick:s,children:[e.jsxs("div",{className:"flex items-start justify-between gap-3",children:[e.jsxs("div",{className:"min-w-0",children:[e.jsx("div",{className:"truncate font-mono text-sm font-bold text-ink-primary",title:t.column,children:t.column}),e.jsxs("div",{className:"mt-1 text-xs text-ink-muted",children:[e.jsx(p,{es:"\xFAltimo",en:"last"})," ",t.latestPeriod," ",e.jsx(p,{es:"\xB7 cambio",en:"\xB7 change"})," ",c]})]}),e.jsx("span",{className:`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-bold ${dt(n)}`,children:Ot(n)})]}),e.jsxs("div",{className:"mt-3 flex items-center justify-between gap-3",children:[e.jsx(Ta,{points:t.points}),e.jsxs("div",{className:"text-right",children:[e.jsx("div",{className:"font-mono text-lg font-black text-ink-primary",children:ne(t.latest)}),e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"PSI actual",en:"Current PSI"})})]})]})]})}function Ns({report:t}){const a=ce(),s=W(t.summary)?t.summary:{},n=be(t.columns).filter(w=>"psi"in w),r=n.slice().sort((w,A)=>xe(A)-xe(w)||T(w.column).localeCompare(T(A.column))),o=be(t.period_trend),c=B(s.max_psi)??(r[0]?xe(r[0]):0),d=B(s.mean_psi)??(n.length?n.reduce((w,A)=>w+xe(A),0)/n.length:0),u=$(s.alert_columns)||n.filter(w=>ae(xe(w))==="alert").length,b=$(s.warning_columns)||n.filter(w=>ae(xe(w))==="watch").length,x=Math.max(0,n.length-u-b),M=ae(c),C=T(s.worst_column)||T(r[0]?.column)||"Sin columna",k=He(s.expected_period??s.reference_period),L=He(s.actual_period),h=!!(T(s.actual_period)||o.length),i=R.useMemo(()=>La(n,o,L,k),[L,k,n,o]),S=i[0]?.column||C,[v,P]=R.useState(S);R.useEffect(()=>{P(S)},[S]);const f=i.find(w=>w.column===v)??i[0]??null,N=ae(f?.latest??c),I=f&&f.points.length>1?f.points[f.points.length-2].value:null,E=f&&I!==null?f.latest-I:null;return e.jsxs("div",{className:"space-y-4",children:[e.jsx("div",{className:`rounded-2xl border p-4 ${dt(M)}`,children:e.jsxs("div",{className:"flex flex-wrap items-start justify-between gap-4",children:[e.jsxs("div",{className:"flex items-start gap-3",children:[e.jsx("div",{className:"rounded-xl border border-current/20 bg-white/60 p-2 dark:bg-white/10",children:M==="stable"?e.jsx(Ie,{className:"h-5 w-5"}):e.jsx(ze,{className:"h-5 w-5"})}),e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-black text-ink-primary",children:M==="alert"?"Deriva fuerte detectada":M==="watch"?a("Deriva moderada en observaci\xF3n","Moderate drift under observation"):a("Distribuci\xF3n estable","Stable distribution")}),e.jsx("p",{className:"mt-1 max-w-3xl text-xs leading-5 text-ink-secondary",children:M==="alert"?a(`La variable ${C} supera el umbral de alerta. Revisa cambios de poblaci\xF3n, definici\xF3n o fuente antes de usar este resultado.`,`The variable ${C} exceeds the alert threshold. Review population, definition, or source changes before using this result.`):M==="watch"?a(`La variable ${C} muestra movimiento moderado. Conviene mirar la tendencia y confirmar si es esperado por negocio.`,`The ${C} variable shows moderate movement. It is advisable to look at the trend and confirm if it is expected by business.`):a("No hay variables por encima de los umbrales principales de PSI en esta comparaci\xF3n.","There are no variables above the main PSI thresholds in this comparison.")})]})]}),e.jsxs("div",{className:"flex shrink-0 flex-col items-stretch gap-2",children:[e.jsxs("div",{className:"rounded-xl border border-current/20 bg-white/60 px-4 py-3 text-right dark:bg-white/10",children:[e.jsx("div",{className:"text-[10px] font-black uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"PSI m\xE1ximo",en:"maximum PSI"})}),e.jsx("div",{className:"mt-1 font-mono text-3xl font-black text-ink-primary",children:ne(c)}),e.jsx("div",{className:"mt-1 text-xs font-semibold text-ink-secondary",children:C})]}),e.jsxs("button",{type:"button",className:"inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-blue-300 bg-blue-50 px-3 text-xs font-black text-blue-700 shadow-sm transition hover:border-blue-500 hover:bg-blue-600 hover:text-white dark:border-blue-500/40 dark:bg-blue-500/10 dark:text-blue-200",onClick:()=>va(t),children:[e.jsx(Qe,{className:"h-4 w-4"}),e.jsx(p,{es:"Descargar HTML",en:"Download HTML"})]})]})]})}),e.jsxs("div",{className:"grid grid-cols-1 gap-3 md:grid-cols-4",children:[e.jsx(te,{label:a("Variables","Variables"),value:n.length.toLocaleString(),hint:"Columnas evaluadas",tone:"brand"}),e.jsx(te,{label:a("En alerta","Alert"),value:u.toLocaleString(),hint:"PSI >= 0.25",tone:u?"bad":"good"}),e.jsx(te,{label:a("Por revisar","Needs review"),value:b.toLocaleString(),hint:"0.10 <= PSI < 0.25",tone:b?"warn":"good"}),e.jsx(te,{label:a("PSI promedio","Average PSI"),value:ne(d),hint:h?`${k} \u2192 ${L}`:"Comparaci\xF3n de datasets",tone:ae(d)==="alert"?"bad":ae(d)==="watch"?"warn":"good"})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"flex flex-wrap items-center justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-bold text-ink-primary",children:e.jsx(p,{es:"Diagn\xF3stico por variable",en:"Diagnosis by variable"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(p,{es:"Elige una variable y revisa c\xF3mo cambia su PSI periodo a periodo.",en:"Choose a variable and check how its PSI changes period by period."})})]}),e.jsxs("div",{className:"flex flex-wrap gap-2 text-[11px] font-bold",children:[e.jsx("span",{className:"rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100",children:e.jsx(p,{es:"Bueno < 0,10",en:"Good < 0.10"})}),e.jsx("span",{className:"rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100",children:e.jsx(p,{es:"Revisar 0.10-0.25",en:"Review 0.10-0.25"})}),e.jsx("span",{className:"rounded-full border border-rose-300 bg-rose-50 px-2.5 py-1 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-100",children:e.jsx(p,{es:"Alerta &gt;= 0.25",en:"Alert >= 0.25"})})]})]}),e.jsxs("div",{className:"mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[320px_1fr]",children:[e.jsxs("div",{className:"space-y-3",children:[e.jsxs("label",{className:"block",children:[e.jsx("span",{className:"text-[10px] font-black uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"Variable en foco",en:"Variable in focus"})}),e.jsx("select",{className:"mt-1 w-full rounded-lg border border-line bg-bg-input px-3 py-2 text-sm font-semibold text-ink-primary outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-500/20",value:f?.column??"",onChange:w=>P(w.target.value),children:i.map(w=>e.jsx("option",{value:w.column,children:w.column},w.column))})]}),e.jsxs("div",{className:"grid grid-cols-2 gap-3",children:[e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsx("div",{className:"text-[10px] font-black uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"Estado",en:"Status"})}),e.jsx("div",{className:`mt-2 inline-flex rounded-full border px-2.5 py-1 text-xs font-bold ${dt(N)}`,children:Ot(N)})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsx("div",{className:"text-[10px] font-black uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"PSI actual",en:"Current PSI"})}),e.jsx("div",{className:"mt-1 font-mono text-xl font-black text-ink-primary",children:ne(f?.latest??0)})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsx("div",{className:"text-[10px] font-black uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"pico",en:"beak"})}),e.jsx("div",{className:"mt-1 font-mono text-xl font-black text-ink-primary",children:ne(f?.peak??0)}),e.jsx("div",{className:"mt-0.5 truncate text-xs text-ink-muted",children:f?.peakPeriod??"N/A"})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsx("div",{className:"text-[10px] font-black uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"Cambio",en:"Change"})}),e.jsx("div",{className:"mt-1 font-mono text-xl font-black text-ink-primary",children:E===null?"N/A":`${E>=0?"+":""}${ne(E)}`}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(p,{es:"vs periodo previo",en:"vs previous period"})})]})]})]}),e.jsx("div",{className:"min-w-0",children:e.jsx(Pa,{trend:f})})]})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"flex flex-wrap items-center justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-bold text-ink-primary",children:e.jsx(p,{es:"Mapa de calor variable-periodo",en:"Variable-period heat map"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(p,{es:"Cada celda muestra el PSI de la variable en ese corte; al seleccionar una fila cambia la tendencia superior.",en:"Each cell shows the PSI of the variable in that slice; Selecting a row changes the top trend."})})]}),e.jsxs("span",{className:"rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary",children:[i.length," ",e.jsx(p,{es:"variables",en:"variables"})," \xB7 ",o.length||1," ",e.jsx(p,{es:"cortes",en:"cutoffs"})]})]}),e.jsx("div",{className:"mt-4",children:e.jsx(Ba,{trends:i,selectedColumn:f?.column??"",onSelectColumn:P})})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"flex flex-wrap items-center justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-bold text-ink-primary",children:e.jsx(p,{es:"Variables prioritarias",en:"Priority variables"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(p,{es:"Ranking con mini-tendencia y cambio frente al periodo anterior.",en:"Ranking with mini-trend and change compared to the previous period."})})]}),e.jsxs("span",{className:"rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary",children:[i.length," ",e.jsx(p,{es:"variables",en:"variables"})]})]}),i.length===0?e.jsx("div",{className:"mt-4 rounded-lg border border-dashed border-line px-4 py-8 text-center text-sm text-ink-muted",children:e.jsx(p,{es:"El reporte no contiene variables PSI para mostrar.",en:"The report does not contain PSI variables to display."})}):e.jsx("div",{className:"mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2",children:i.slice(0,12).map(w=>e.jsx(Oa,{trend:w,selected:w.column===f?.column,onSelect:()=>P(w.column)},w.column))})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"flex flex-wrap items-center justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-bold text-ink-primary",children:e.jsx(p,{es:"Sem\xE1foro actual",en:"Current traffic light"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(p,{es:"Estado de las variables en la comparaci\xF3n m\xE1s reciente.",en:"Status of the variables in the most recent comparison."})})]}),e.jsxs("div",{className:"rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary",children:[k," \u2192 ",L]})]}),e.jsx("div",{className:"mt-4 grid grid-cols-1 gap-3 md:grid-cols-3",children:[{label:"Estables",count:x,risk:"stable"},{label:a("Por revisar","To review"),count:b,risk:"watch"},{label:"En alerta",count:u,risk:"alert"}].map(w=>e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsxs("div",{className:"flex items-center justify-between gap-3",children:[e.jsx("div",{className:"text-sm font-bold text-ink-primary",children:w.label}),e.jsxs("div",{className:"font-mono text-sm font-black text-ink-primary",children:[w.count,"/",n.length||w.count]})]}),e.jsx("div",{className:"mt-3 h-3 overflow-hidden rounded-full bg-bg-input",children:e.jsx("div",{className:`h-full rounded-full ${Ea(w.risk)}`,style:{width:`${n.length?Math.max(2,w.count/n.length*100):0}%`}})}),e.jsx("div",{className:"mt-2 text-xs text-ink-muted",children:Ma(w.risk)})]},w.label))})]}),o.length>1&&e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsx("div",{className:"text-sm font-bold text-ink-primary",children:e.jsx(p,{es:"Periodos con mayor deriva",en:"Periods with greater drift"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(p,{es:"Resumen de los cortes que concentran m\xE1s variables en alerta.",en:"Summary of the cuts that concentrate the most variables on alert."})}),e.jsx("div",{className:"mt-4 grid grid-cols-1 gap-2 lg:grid-cols-3",children:o.slice().sort((w,A)=>xe(A,"max_psi")-xe(w,"max_psi")).slice(0,6).map((w,A)=>{const l=xe(w,"max_psi"),j=ae(l),g=He(w.period),Z=He(w.expected_period);return e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsxs("div",{className:"flex items-start justify-between gap-3",children:[e.jsxs("div",{className:"min-w-0",children:[e.jsx("div",{className:"truncate font-mono text-sm font-bold text-ink-primary",children:g}),e.jsxs("div",{className:"mt-0.5 text-xs text-ink-muted",children:[e.jsx(p,{es:"contra",en:"vs"})," ",Z]})]}),e.jsx("span",{className:`rounded-full border px-2.5 py-1 text-[11px] font-bold ${dt(j)}`,children:ne(l)})]}),e.jsxs("div",{className:"mt-3 text-xs text-ink-muted",children:[e.jsx(p,{es:"Mayor movimiento:",en:"Greater movement:"})," ",e.jsx("span",{className:"font-mono font-semibold text-ink-secondary",children:T(w.worst_column)||"N/A"})]}),e.jsxs("div",{className:"mt-2 text-xs font-semibold text-ink-secondary",children:[$(w.alert_columns)," ",e.jsx(p,{es:"variables en alerta \xB7",en:"variables on alert \xB7"})," ",$(w.warning_columns)," ",e.jsx(p,{es:"por revisar",en:"to review"})]})]},`${g}-${A}`)})})]})]})}function It(t){const a=W(t.summary)?t.summary:{},s=T(a.report).toLowerCase(),n=T(a.mode).toLowerCase();return s==="data_quality_profile"||Array.isArray(t.profile_columns)?"quality":s==="psi"||s==="population_stability_index"||n.includes("single_dataset_period")||n.includes("legacy_two_datasets")||Array.isArray(t.columns)&&be(t.columns).some(r=>"psi"in r)&&"max_psi"in a?"psi":s==="missing_values"||Array.isArray(t.columns)&&"columns_with_missing"in a?"missing":s==="duplicate_analysis"||"duplicate_rows"in a?"duplicates":null}function Ia({report:t}){const a=It(t);return a==="quality"?e.jsx(Sa,{report:t}):a==="missing"?e.jsx(Ca,{report:t}):a==="duplicates"?e.jsx(Ra,{report:t}):a==="psi"?e.jsx(Ns,{report:t}):null}function Da(t){return W(t)?t.kind==="data_quality_lz"||fs(t)||It(t)!==null:!1}function Aa({report:t,sort:a,onSort:s,reportName:n="",onInspectQualityResults:r}){if(!W(t))return null;if(t.kind==="data_quality_lz")return e.jsx(Ws,{report:t,onInspect:r});if(fs(t))return e.jsx(ja,{report:t,sort:a,onSort:s,initialReportName:n});if(It(t))return e.jsx(Ia,{report:t});const o=W(t.summary)?t.summary:null,c=W(t.confusion_matrix)?t.confusion_matrix:null,d=Ys(t);return!o&&!c&&d.length===0?null:e.jsxs("div",{className:"space-y-4",children:[o&&e.jsxs("div",{className:"rounded-lg border border-line bg-bg-panel p-3",children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(p,{es:"Resumen del reporte",en:"Report summary"})}),e.jsx("div",{className:"mt-3 grid grid-cols-2 gap-2 md:grid-cols-4",children:Object.entries(o).map(([u,b])=>e.jsxs("div",{className:"rounded-lg border border-line bg-bg-hover/30 px-3 py-2",children:[e.jsx("div",{className:"truncate text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:u.replace(/_/g," ")}),e.jsx("div",{className:"mt-1 truncate font-mono text-sm font-semibold text-ink-primary",children:X(u,b)})]},u))})]}),c&&e.jsxs("div",{className:"rounded-lg border border-line bg-bg-panel p-3",children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(p,{es:"Matriz de confusi\xF3n",en:"confusion matrix"})}),e.jsx("div",{className:"mt-3 grid grid-cols-2 gap-2 md:max-w-md",children:["tp","fp","tn","fn"].map(u=>e.jsxs("div",{className:"rounded-lg border border-line bg-bg-hover/30 px-3 py-2",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:u}),e.jsx("div",{className:"mt-1 font-mono text-lg font-semibold text-ink-primary",children:X(u,c[u])})]},u))})]}),d.map(u=>e.jsx(xt,{title:u.title,columns:Ks(u.rows),rows:u.rows,sort:a,onSort:s,maxHeightClass:"max-h-80"},u.key))]})}const _s=[{value:"add",es:"Sumar",en:"Add"},{value:"subtract",es:"Restar",en:"Subtract"},{value:"multiply",es:"Multiplicar",en:"Multiply"},{value:"divide",es:"Dividir",en:"Divide"}],Mt={kind:"filter",column:"",columns:[],name:"",filter:"==",calculation:"multiply",value:""};function $a(t,a){if(t.kind==="select")return t.columns.length&&t.columns.length<=100&&t.columns.every(r=>a.includes(r))?{kind:t.kind,columns:t.columns}:null;if(!a.includes(t.column))return null;if(t.kind==="filter")return{kind:t.kind,column:t.column,operator:t.filter,value:t.value};const s=t.name.trim();if(!s||a.includes(s))return null;if(t.kind==="rename")return{kind:t.kind,column:t.column,name:s};const n=Number(t.value.trim().replace(",","."));return t.value.trim()&&Number.isFinite(n)&&(t.calculation!=="divide"||n!==0)?{kind:t.kind,column:t.column,name:s,operator:t.calculation,value:n}:null}function Ha(t){if(!t||typeof t!="object")return null;const a=t;if(a.version!==1||typeof a.name!="string"||a.name.length>255||!a.recipe||typeof a.recipe!="object")return null;const s=a.recipe,n={...Mt};if(s.kind==="select"&&Array.isArray(s.columns)&&s.columns.length<=100&&s.columns.every(d=>typeof d=="string"))return{label:a.name,form:{...n,kind:"select",columns:s.columns}};if(typeof s.column!="string")return null;const r=s.column;if(s.kind==="rename"&&typeof s.name=="string")return{label:a.name,form:{...n,kind:"rename",column:r,name:s.name}};const o=us.find(({value:d})=>d===s.operator)?.value;if(s.kind==="filter"&&o&&typeof s.value=="string")return{label:a.name,form:{...n,kind:"filter",column:r,filter:o,value:s.value}};const c=_s.find(({value:d})=>d===s.operator)?.value;return s.kind==="calculate"&&c&&typeof s.name=="string"&&Number.isFinite(s.value)?{label:a.name,form:{...n,kind:"calculate",column:r,name:s.name,calculation:c,value:String(s.value)}}:null}function za({preview:t,workflowId:a,refreshing:s,onSave:n}){const r=ce(),o=t.transform_source,c=t.available_columns??t.columns,[d,u]=R.useState(()=>({...Mt,column:c[0]??""})),[b,x]=R.useState(""),[M,C]=R.useState(""),[k,L]=R.useState(null),[h,i]=R.useState(null),S=R.useRef(null);R.useEffect(()=>()=>S.current?.abort(),[]);const v=$a(d,c),P=o&&v?{workflow_id:a,node_key:t.node_key,...o,recipe:v}:null,f=P?JSON.stringify(P):null,N=Os({mutationFn:async _=>{S.current?.abort();const H=new AbortController;return S.current=H,{signature:JSON.stringify(_),result:await Is.previewTransform(_,H.signal)}}}),I=N.isSuccess&&N.data.signature===f?N.data.result:null,E={select:r("Seleccionar columnas","Select columns"),rename:r("Renombrar columna","Rename column"),filter:r("Filtrar filas","Filter rows"),calculate:r("Calcular columna","Calculate column")},w=M.trim()||E[d.kind],A=d.kind==="filter"&&(d.filter==="is_null"||d.filter==="is_not_null"),l=c.filter(_=>_.toLowerCase().includes(b.trim().toLowerCase())).slice(0,100),j=d.kind==="select"?d.columns.filter(_=>!c.includes(_)):[];function g(_){S.current?.abort(),N.reset(),i(null),L(null),u(H=>({...H,..._}))}async function Z(_){const H=_.currentTarget.files?.[0];if(_.currentTarget.value="",!!H)try{const F=H.size<=131072?Ha(JSON.parse(await H.text())):null;if(!F)throw new Error("Invalid transformation file");g(F.form),C(F.label),L(r("Paso importado. Revisa las columnas y pru\xE9balo con este dataset.","Step imported. Review the columns and test it on this dataset."))}catch{L(r("El archivo no contiene una transformaci\xF3n de Dagflow v\xE1lida.","The file does not contain a valid Dagflow transformation."))}}function G(){if(!v||!I)return;const _=new Blob([JSON.stringify({version:1,name:w,recipe:v},null,2)],{type:"application/json"}),H=URL.createObjectURL(_),F=document.createElement("a");F.href=H,F.download="dagflow-transformacion.json",F.click(),window.setTimeout(()=>URL.revokeObjectURL(H),1e3)}return e.jsxs("section",{className:"shrink-0 space-y-3 rounded-lg border border-line bg-bg-base p-4","aria-label":r("Transformaci\xF3n de muestra","Sample transformation"),children:[e.jsxs("div",{className:"flex flex-wrap items-start justify-between gap-2",children:[e.jsxs("div",{children:[e.jsx("h3",{className:"text-sm font-semibold text-ink-primary",children:r("Transformaci\xF3n de muestra","Sample transformation")}),e.jsx("p",{className:"text-xs text-ink-secondary",children:r("La prueba usa las primeras 200 filas del dataset. El paso guardado se aplica a toda la entrada del flujo.","The test uses the first 200 rows of the dataset. The saved step applies to the full workflow input.")})]}),e.jsxs("label",{className:"btn-secondary cursor-pointer focus-within:ring-2 focus-within:ring-brand-500",children:[r("Importar paso","Import step"),e.jsx("input",{type:"file",className:"sr-only",accept:".json,application/json",onChange:_=>void Z(_)})]})]}),e.jsxs("div",{className:"grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-4",children:[e.jsxs("label",{className:"text-xs font-medium text-ink-secondary",children:[r("Operaci\xF3n","Operation"),e.jsx("select",{className:"input mt-1 w-full",value:d.kind,onChange:_=>g({...Mt,kind:_.target.value,column:c[0]??""}),children:Object.entries(E).map(([_,H])=>e.jsx("option",{value:_,children:H},_))})]}),d.kind!=="select"&&e.jsxs("label",{className:"text-xs font-medium text-ink-secondary",children:[r("Columna de origen","Source column"),e.jsxs("select",{className:"input mt-1 w-full",value:c.includes(d.column)?d.column:"",onChange:_=>g({column:_.target.value}),children:[e.jsx("option",{value:"",disabled:!0,children:r("Elige una columna","Choose a column")}),c.map(_=>e.jsx("option",{value:_,children:_},_))]})]}),d.kind==="filter"&&e.jsxs("label",{className:"text-xs font-medium text-ink-secondary",children:[r("Condici\xF3n","Condition"),e.jsx("select",{className:"input mt-1 w-full",value:d.filter,onChange:_=>g({filter:_.target.value}),children:us.map(({value:_,labelEs:H,labelEn:F})=>e.jsx("option",{value:_,children:r(H,F)},_))})]}),d.kind==="calculate"&&e.jsxs("label",{className:"text-xs font-medium text-ink-secondary",children:[r("C\xE1lculo","Calculation"),e.jsx("select",{className:"input mt-1 w-full",value:d.calculation,onChange:_=>g({calculation:_.target.value}),children:_s.map(({value:_,es:H,en:F})=>e.jsx("option",{value:_,children:r(H,F)},_))})]}),(d.kind==="filter"&&!A||d.kind==="calculate")&&e.jsxs("label",{className:"text-xs font-medium text-ink-secondary",children:[d.kind==="calculate"?r("Valor num\xE9rico","Numeric value"):r("Valor del filtro","Filter value"),e.jsx("input",{className:"input mt-1 w-full",maxLength:4096,inputMode:d.kind==="calculate"?"decimal":void 0,value:d.value,onChange:_=>g({value:_.target.value})})]}),(d.kind==="rename"||d.kind==="calculate")&&e.jsxs("label",{className:"text-xs font-medium text-ink-secondary",children:[r("Nombre de la columna nueva","New column name"),e.jsx("input",{className:"input mt-1 w-full",maxLength:512,value:d.name,onChange:_=>g({name:_.target.value})})]})]}),d.kind==="select"&&e.jsxs("div",{className:"space-y-2",children:[e.jsx("input",{type:"search",className:"input","aria-label":r("Buscar columnas","Find columns"),placeholder:r("Buscar columnas","Find columns"),value:b,onChange:_=>x(_.target.value)}),e.jsx("p",{className:"text-xs text-ink-secondary",children:r(`${d.columns.length} de 100 columnas seleccionadas`,`${d.columns.length} of 100 columns selected`)}),j.length>0&&e.jsxs("p",{className:"text-xs text-ink-secondary",children:[r("Columnas ausentes en este dataset","Columns missing from this dataset")," \xB7 ",j.join(", ")," ",e.jsx("button",{type:"button",className:"underline",onClick:()=>g({columns:d.columns.filter(_=>c.includes(_))}),children:r("Quitar columnas ausentes","Remove missing columns")})]}),e.jsx("div",{className:"flex max-h-32 flex-wrap gap-2 overflow-y-auto",children:l.map(_=>{const H=d.columns.includes(_);return e.jsxs("label",{className:"flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs text-ink-primary",children:[e.jsx("input",{type:"checkbox",checked:H,disabled:!H&&d.columns.length>=100,onChange:()=>g({columns:H?d.columns.filter(F=>F!==_):[...d.columns,_]})}),_]},_)})})]}),e.jsxs("div",{className:"flex flex-wrap items-end gap-2",children:[e.jsxs("label",{className:"text-xs font-medium text-ink-secondary",children:[r("Nombre del paso","Step name"),e.jsx("input",{className:"input mt-1 block w-full",maxLength:255,placeholder:E[d.kind],value:M,onChange:_=>C(_.target.value)})]}),e.jsx("button",{type:"button",className:"btn-secondary",disabled:s||N.isPending||!P,onClick:()=>P&&N.mutate(P),children:N.isPending?r("Probando\u2026","Testing\u2026"):r("Probar en la muestra","Test on sample")}),I&&e.jsxs(e.Fragment,{children:[e.jsx("button",{type:"button",className:"btn-primary",disabled:s,onClick:()=>n(t.node_key,w,I),children:r("Guardar paso en el flujo","Save step to workflow")}),e.jsx("button",{type:"button",className:"btn-secondary",onClick:G,children:r("Descargar paso","Download step")})]})]}),k&&e.jsx("p",{role:"status",className:"text-xs text-ink-secondary",children:k}),N.isError&&e.jsx("p",{role:"alert",className:"text-sm text-rose-700 dark:text-rose-300",children:Ds(N.error,r("No se pudo probar el paso.","Could not test the step."))}),I&&e.jsx(xt,{title:r("Resultado de la transformaci\xF3n","Transformation result"),subtitle:r(`${I.input_rows} filas de entrada \xB7 ${I.output_rows} filas de salida \xB7 ${I.columns.length} de ${I.output_columns} columnas visibles`,`${I.input_rows} input rows \xB7 ${I.output_rows} output rows \xB7 ${I.columns.length} of ${I.output_columns} columns shown`),columns:I.columns,schema:I.schema,rows:I.rows,sort:h,onSort:i,maxHeightClass:"max-h-56"})]})}function tn({ctx:t}){const a=ce(),[s,n]=R.useState(!1);R.useEffect(()=>{n(!1)},[t.open,t.preview?.node_key]);const[r,o]=R.useState(!1),[c,d]=R.useState(!1);R.useEffect(()=>{o(!1),d(!1)},[t.open,t.preview?.node_key]);const{columnFilters:u,columnOffset:b,errorMessage:x,formatLabel:M,globalFilter:C,isError:k,isPending:L,nodeLabel:h,onClear:i,onClose:S,onColumnFiltersChange:v,onColumnPage:P,onGlobalFilterChange:f,onPage:N,onProfileToggle:I,onRefresh:E,onSort:w,open:A,offset:l,pageSize:j,preview:g,profileEnabled:Z,refreshDisabled:G,sourceLabel:_,sort:H,title:F}=t;return e.jsx(As,{open:A,onClose:S,title:F,widthClassName:"max-w-[calc(100vw-1.5rem)] 2xl:max-w-[calc(100vw-4rem)]",overlayClassName:"px-4 pb-4 pt-2 sm:px-8 sm:pb-8 sm:pt-3",panelOffsetClassName:"mt-0",panelClassName:"flex h-[calc(100vh-2rem)] max-h-[calc(100vh-2rem)] flex-col sm:h-[calc(100vh-4rem)] sm:max-h-[calc(100vh-4rem)]",bodyClassName:"min-h-0 flex-1 overflow-hidden px-4 py-3",footer:e.jsxs(e.Fragment,{children:[t.transform&&g?.transform_source&&e.jsx("button",{type:"button",className:"btn-secondary","aria-expanded":r,onClick:()=>{d(!0),o(Y=>!Y)},children:r?a("Ocultar transformaci\xF3n","Hide transformation"):a("Probar transformaci\xF3n","Test a transformation")}),e.jsxs("button",{type:"button",className:"btn-secondary",disabled:G,onClick:E,children:[L?e.jsx(ns,{className:"h-4 w-4 animate-spin"}):e.jsx(xs,{className:"h-4 w-4"}),e.jsx(p,{es:"Actualizar",en:"Refresh"})]}),e.jsx("button",{type:"button",className:"btn-primary",onClick:S,children:e.jsx(p,{es:"Cerrar",en:"Close"})})]}),children:e.jsxs("div",{className:"flex h-full min-h-0 flex-col gap-3 overflow-y-auto pr-1 [scrollbar-gutter:stable]",children:[t.reportNavigation&&e.jsxs("div",{className:"flex gap-2",role:"group","aria-label":a("Vista del resultado","Result view"),children:[e.jsx("button",{type:"button",className:t.reportNavigation.active?"btn-primary":"btn-secondary",onClick:t.reportNavigation.onReport,children:a("Informe","Report")}),e.jsx("button",{type:"button",className:t.reportNavigation.active?"btn-secondary":"btn-primary",onClick:t.reportNavigation.onTable,children:a("Resultados","Results")})]}),L&&e.jsx("div",{className:"flex min-h-[260px] items-center justify-center rounded-lg border border-line bg-bg-hover/25",children:e.jsxs("div",{className:"flex items-center gap-3 text-sm font-medium text-ink-secondary",children:[e.jsx(ns,{className:"h-5 w-5 animate-spin text-brand-500"}),e.jsx(p,{es:"Leyendo muestra de datos...",en:"Reading sample data..."})]})}),!L&&k&&e.jsx("div",{className:"rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200",children:x}),c&&t.transform&&g?.transform_source&&e.jsx("div",{hidden:!r,children:e.jsx(za,{preview:g,workflowId:t.transform.workflowId,refreshing:L,onSave:(Y,he,we)=>{const me=t.transform?.onSave(Y,he,we)??!1;return me&&S(),me}},g.node_key)}),!L&&g&&e.jsxs(e.Fragment,{children:[!t.reportNavigation?.active&&(!g.summary_columns||s)&&e.jsxs("div",{className:"grid grid-cols-1 gap-3 md:grid-cols-4",children:[e.jsxs("div",{className:"rounded-lg border border-line bg-bg-hover/30 px-3 py-2",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"Tipo",en:"Type"})}),e.jsx("div",{className:"mt-1 text-xs font-semibold text-ink-primary",children:M(g.format)})]}),e.jsxs("div",{className:"rounded-lg border border-line bg-bg-hover/30 px-3 py-2",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"Filas",en:"Rows"})}),e.jsx("div",{className:"mt-1 font-mono text-xs text-ink-primary",children:g.total_rows==null?`${g.rows.length}+`:g.total_rows})]}),e.jsxs("div",{className:"rounded-lg border border-line bg-bg-hover/30 px-3 py-2",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"fuente",en:"fountain"})}),e.jsx("div",{className:"mt-1 truncate text-xs font-semibold text-ink-primary",children:_(g.source)})]}),e.jsxs("div",{className:"rounded-lg border border-line bg-bg-hover/30 px-3 py-2",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(p,{es:"Ejecuci\xF3n",en:"Execution"})}),e.jsx("div",{className:"mt-1 font-mono text-xs text-ink-primary",children:g.execution_id?`#${g.execution_id}`:a("sin ejecutar","not run")})]})]}),g.summary_columns&&e.jsxs("div",{className:"flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary",children:[e.jsxs("span",{children:[a("Resultados en espa\xF1ol","Results in Spanish")," \xB7 ",g.total_rows??g.rows.length," ",a("registros","records"),g.execution_id?a(` \xB7 Ejecuci\xF3n #${g.execution_id}`,` \xB7 Execution #${g.execution_id}`):""]}),e.jsxs("label",{className:"flex items-center gap-2",children:[e.jsx("input",{type:"checkbox",checked:s,onChange:Y=>n(Y.target.checked)}),a("Mostrar detalle t\xE9cnico","Show technical details")]})]}),(!t.reportNavigation||t.reportNavigation.active)&&e.jsx(Aa,{report:g.report,sort:H,onSort:w,reportName:h,onInspectQualityResults:t.onInspectQualityResults}),(!t.reportNavigation||!t.reportNavigation.active)&&!(g.format==="json"&&Da(g.report))&&e.jsx(xt,{title:g.format==="json"&&g.section?a(`Secci\xF3n principal \xB7 ${g.section}`,`Main section ${g.section}`):a("Muestra de datos","Data sample"),subtitle:g.summary_columns&&!s?a("Resumen esencial. Activa el detalle para ver per\xEDodos, umbrales y datos de diagn\xF3stico.","Essential summary. Show details to see periods, thresholds and diagnostic data."):g.path,columns:g.summary_columns&&!s?g.summary_columns.filter(Y=>g.columns.includes(Y)):g.columns,schema:g.summary_columns&&!s?void 0:g.schema,rows:g.rows,sort:H,onSort:Y=>{N(0),w(Y)},remote:{globalFilter:C,columnFilters:u,availableColumns:g.summary_columns&&!s?g.summary_columns.filter(Y=>g.columns.includes(Y)):g.available_columns??g.columns,columnOffset:g.column_offset??b,columnLimit:g.column_limit??g.columns.length,offset:g.offset??l,limit:g.limit??j,totalRows:g.total_rows,filteredRows:g.filtered_rows??null,hasMore:g.has_more,loading:L,profileEnabled:Z,profile:g.profile,onGlobalFilterChange:Y=>{N(0),f(Y)},onColumnFilterChange:(Y,he)=>{N(0),v({...u,[Y]:he})},onColumnFiltersChange:Y=>{N(0),v(Y)},onColumnPage:P,onClearFilters:()=>{N(0),i()},onPage:N,onProfileToggle:Y=>{N(0),I(Y)}},containerClassName:"flex-1",maxHeightClass:"min-h-[448px] flex-1"})]})]})})}export{tn as EtlPreviewModal};
