import{j as e}from"./vendor-query-COLT5jSV.js";import{T as c,b as ue,N as yt}from"./index-Byrw_IY1.js";import{M as kn}from"./Modal-BtfLAhds.js";import{r as E}from"./vendor-react-JwAvXtLs.js";import{P as kt}from"./PreviewDataTable-_DUS_HSc.js";import{p as R,f as jn,s as _n}from"./FlowEditor-CoCUGcL3.js";import{G as Nn,n as De,f as nn,A as an,O as Ke,T as We,bB as Sn,bC as Cn,s as Yt,ax as Rn}from"./vendor-icons-cWkRYJW8.js";import"./vendor-flow-CHXSiE1c.js";import"./terminal-BKXYqBCJ.js";import"./ExecutionStartedModal-BpnsLkGV.js";import"./errors-89KQsj6z.js";import"./nodeTypes-BAvjeJOG.js";import"./nodeReuse-C70VfX4q.js";import"./status-DGN3aif3.js";import"./graphValidation-Ch1JcCKh.js";function G(t){return typeof t=="object"&&t!==null&&!Array.isArray(t)}function K(t,n){const a=F(n);if(a!==null){const s=t.toLowerCase();return s.includes("rate")||s.includes("ratio")||s==="auc"||s==="gini"||s==="ks"||s==="precision"||s==="recall"||s==="f1_score"||s==="accuracy"?a.toFixed(4):Math.abs(a)>=1e3?a.toLocaleString("es-CO",{maximumFractionDigits:Number.isInteger(a)?0:2}):a.toFixed(Number.isInteger(a)?0:2)}return typeof n=="boolean"?n?"S\xED":"No":n==null||n===""?"NULL":String(n)}function Mn(t,n,a){return Object.entries(t).map(([s,r])=>({[n]:s,[a]:r}))}function ye(t){return Array.isArray(t)?t.filter(G):[]}function En(t){const n=new Set;return t.forEach(a=>Object.keys(a).forEach(s=>n.add(s))),Array.from(n)}function bt(t){return{columns:"Columnas",profile_columns:"Perfil por columna",missing_by_column:"Faltantes por columna",quality_trend:"Tendencia de calidad",period_trend:"Tendencia PSI",differences:"Diferencias por campo",differences_by_column:"Diferencias por columna",missing_records:"Registros faltantes",metrics_by_period:"M\xE9tricas por per\xEDodo",metrics_by_segment:"M\xE9tricas por segmento",metrics_by_segment_breakdown:"Desagregaci\xF3n por segmento",metrics_by_segment_cascade:"Cascada por segmento",metrics_by_period_segment:"M\xE9tricas por per\xEDodo y segmento",metrics_by_period_segment_breakdown:"Desagregaci\xF3n por per\xEDodo y segmento",metrics_by_period_segment_cascade:"Cascada por per\xEDodo y segmento"}[t]??t.replace(/_/g," ")}function Ln(t){if(!G(t))return[];const n=[],a=s=>{if(!Array.isArray(t[s])||!t[s].some(G))return;const r=ye(t[s]);r.length&&n.push({key:s,title:bt(s),rows:r})};if(a("profile_columns"),a("missing_by_column"),a("quality_trend"),a("columns"),a("differences"),G(t.differences_by_column)){const s=Mn(t.differences_by_column,"column","differences");s.length&&n.push({key:"differences_by_column",title:bt("differences_by_column"),rows:s})}if(G(t.missing_records)){const s=Object.entries(t.missing_records).flatMap(([r,o])=>Array.isArray(o)?o.map(d=>({side:r,key:d})):[]);s.length&&n.push({key:"missing_records",title:bt("missing_records"),rows:s})}return a("metrics_by_period"),a("metrics_by_segment_cascade"),a("metrics_by_segment_breakdown"),a("metrics_by_segment"),a("metrics_by_period_segment_cascade"),a("metrics_by_period_segment_breakdown"),a("metrics_by_period_segment"),n}function sn(t){return G(t.summary)&&(G(t.confusion_matrix)||Array.isArray(t.metrics_by_period)||Array.isArray(t.metrics_by_segment)||Array.isArray(t.metrics_by_period_segment))}function on(t){return R(t)||"__empty_segment__"}function Fn(t){return R(t)||"Sin segmento"}function Pn(t){return Object.fromEntries(Object.entries(t).filter(([,n])=>!G(n)&&!Array.isArray(n)))}function ke(t){const n=G(t.confusion_matrix)?t.confusion_matrix:{};return{...Pn(t),tp:n.tp,fp:n.fp,tn:n.tn,fn:n.fn}}function te(t){return Le(t)||"__empty_period__"}function Le(t){for(const n of Ae){const a=R(t[n]).trim();if(a)return a}return""}function ot(t){return!!Le(t)}function Tn(t){const n=["group","period","periodo","fecha","date","rows","auc","gini","ks","precision","recall","f1_score","accuracy","positive_rate","negative_rate","engine","tp","fp","tn","fn"],a=new Set(t.flatMap(s=>Object.keys(s)));return[...n.filter(s=>a.has(s)&&!vt.has(s)),...Array.from(a).filter(s=>!n.includes(s)&&!vt.has(s)).sort((s,r)=>s.localeCompare(r))]}function F(t){if(typeof t=="number"&&Number.isFinite(t))return t;if(typeof t=="string"&&t.trim()){const n=Number(t);if(Number.isFinite(n))return n}return null}function qe(t,n=1){const a=F(t);return a===null?"0%":`${Math.max(0,Math.min(100,a/n*100))}%`}function Bn(t,n){const a=F(n),s=t.toLowerCase();return a===null?"border-line bg-bg-hover/25":s==="auc"||s==="precision"||s==="recall"||s==="f1_score"||s==="accuracy"?a>=.8?"border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10":a>=.65?"border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10":"border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10":s==="gini"?a>=.6?"border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10":a>=.35?"border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10":"border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10":s==="ks"?a>=.45?"border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10":a>=.25?"border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10":"border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10":"border-line bg-bg-hover/25"}function On(t){const n=F(t.auc),a=F(t.ks),s=n!==null,r=a!==null;return(s||r)&&(!s||n>=.8)&&(!r||a>=.35)?{label:"Modelo solido",detail:"Separaci\xF3n y capacidad de ranking en buen nivel.",className:"border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300",Icon:De}:s&&n>=.65||r&&a>=.25?{label:"Revisar calibracion",detail:"Hay se\xF1al \xFAtil, pero conviene revisar cortes, segmentos y estabilidad.",className:"border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300",Icon:We}:{label:"Requiere atencion",detail:"Las metricas principales estan bajas para uso operativo.",className:"border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300",Icon:We}}const Me={rows:"Registros",auc:"AUC",gini:"Gini",ks:"KS",precision:"Precisi\xF3n",recall:"Recall",f1_score:"F1",accuracy:"Accuracy",positive_rate:"Tasa positiva",negative_rate:"Tasa negativa",engine:"Motor"},ft={auc:"Capacidad de separar buenos y malos.",gini:"Transformaci\xF3n del AUC para ranking.",ks:"M\xE1xima separaci\xF3n entre distribuciones.",precision:"Acierto entre casos predichos positivos.",recall:"Cobertura de positivos reales.",f1_score:"Balance entre precisi\xF3n y recall.",accuracy:"Acierto total del corte configurado.",positive_rate:"Proporcion marcada como positiva.",negative_rate:"Proporcion marcada como negativa."},Ye=["auc","gini","ks"],jt=["rows","engine","precision","recall","f1_score","accuracy","positive_rate","negative_rate"],_e="__dagflow_segment_scope",rt="General",Ae=["period","periodo","fecha","date"],_t=["tp","fp","tn","fn"],vt=new Set(["group","confusion_matrix","decile","lift","gain"]);function Ee(t,n,a={}){const s=R(t.period_column).trim();return ye(n).map(r=>{const o=Le(r),d=s?R(r[s]).trim():"",m=a.fallbackToGroup?R(r.group).trim():"",u=o||d||m;return u?{...r,period:u}:r})}function In(t){const n=G(t.confusion_matrix)?t.confusion_matrix:{},a=[t.rows,n.tp,n.fp,n.tn,n.fn].map(F);return a.some(s=>s===null)?"":a.map(s=>Math.round(s??0)).join(":")}function Dn(t){if(!t.length)return"";const n=t.reduce((a,s)=>{const r=G(s.confusion_matrix)?s.confusion_matrix:{},o=[s.rows,r.tp,r.fp,r.tn,r.fn].map(F);return o.some(d=>d===null)?null:a?.map((d,m)=>d+(o[m]??0))??null},[0,0,0,0,0]);return n?n.map(a=>Math.round(a)).join(":"):""}function Zt(t,n,a,s,r){const o=Ee(t,n);if(!o.some(m=>!ot(m))||!a.length)return o;const d=new Map;return a.forEach(m=>{const u=Le(m);u&&d.set(u,[...d.get(u)??[],m])}),o.map(m=>{if(ot(m))return m;const u=In(m);if(!u)return m;const p=(r==="cascade"?s.slice(0,we(m)||s.length):[R(m.segment_column).trim()].filter(Boolean)).filter(k=>Object.prototype.hasOwnProperty.call(m,k));if(!p.length)return m;const y=Array.from(d.entries()).flatMap(([k,S])=>{const M=S.filter(x=>p.every(i=>se(x[i])===se(m[i])));return Dn(M)===u?[k]:[]});return y.length===1?{...m,period:y[0]}:m})}function rn(t){const n=Ee(t,t.metrics_by_period,{fallbackToGroup:!0}),a=Ee(t,t.metrics_by_period_segment),s=dn(t,[...ye(t.metrics_by_segment),...ye(t.metrics_by_segment_cascade),...ye(t.metrics_by_segment_breakdown),...a]),r=Zt(t,t.metrics_by_period_segment_cascade,a,s,"cascade"),o=Zt(t,t.metrics_by_period_segment_breakdown,a,s,"breakdown");return{...t,metrics_by_period:n,metrics_by_period_segment:a,metrics_by_period_segment_cascade:r,metrics_by_period_segment_breakdown:o}}function ln(t){return[...t].sort((n,a)=>Le(n).localeCompare(Le(a),void 0,{numeric:!0,sensitivity:"base"}))}function An(t,n){return Object.prototype.hasOwnProperty.call(t,n)&&t[n]!==null&&t[n]!==void 0&&t[n]!==""}function Qt(t,n){return n.filter(a=>An(t,a))}function dn(t,n){const a=Array.isArray(t.segment_columns)?t.segment_columns.map(o=>R(o).trim()).filter(Boolean):[];if(a.length)return Array.from(new Set(a));const s=new Set([...Ae,...Ye,...jt,..._t,"group","confusion_matrix","decile","bad_rate","lift","gain"]),r=n.flatMap(o=>Object.keys(o).filter(d=>!s.has(d)));return Array.from(new Set(r)).sort((o,d)=>o.localeCompare(d))}function Nt(t,n){return n.filter(a=>Object.prototype.hasOwnProperty.call(t,a)).map(a=>({column:a,value:R(t[a])||"NULL"}))}function it(t,n){const a=Nt(t,n);return a.length?a.map(s=>`${s.column}: ${s.value}`).join(" \xB7 "):Fn(t.group)}function re(t,n){return on(t.group??it(t,n))}function se(t){return on(t)}function Fe(t){return R(t)||"NULL"}function wt(t,n){return Object.fromEntries(n.map(a=>[a,se(t[a])]))}function me(t,n,a){return a.every(s=>!n[s]||se(t[s])===n[s])}function cn(t,n,a){return!n.length||!n.every(s=>a[s])?null:t.find(s=>me(s,a,n))??null}function Xt(t,n,a,s,r){const o=s.filter(m=>r[m]);if(!o.length)return null;if(o.length===1){const m=o[0];return a.find(u=>R(u.segment_column)===m&&se(u.segment_value)===r[m])??null}if(o.length===s.length)return cn(t,s,r);const d=s.slice(0,o.length);return d.every((m,u)=>o[u]===m)?n.find(m=>we(m)===o.length&&me(m,r,d))??null:null}function $n(t,n,a){const s=n.filter(o=>a[o]),r=t.find(o=>me(o,a,s));return r?wt(r,n):a}function Hn(t,n,a,s){const r=n.slice(0,a),o=n[a],d=new Map;return t.filter(m=>me(m,s,r)).forEach(m=>{const u=se(m[o]),b=d.get(u);d.set(u,{key:u,label:Fe(m[o]),count:(b?.count??0)+1})}),Array.from(d.values()).sort((m,u)=>m.label.localeCompare(u.label,void 0,{numeric:!0,sensitivity:"base"}))}function zn(t,n){return t.filter(a=>R(a.segment_column)===n).sort((a,s)=>Fe(a.segment_value).localeCompare(Fe(s.segment_value),void 0,{numeric:!0,sensitivity:"base"}))}function we(t){const n=Number(t.segment_level);return Number.isFinite(n)&&n>0?Math.floor(n):0}function Jt(t,n){const a=we(t);return Object.fromEntries(n.slice(0,a).map(s=>[s,se(t[s])]))}function en(t,n){let a=0;for(const s of n){if(!t[s])break;a+=1}return a}function Gn(t,n,a,s){const r=s.slice(0,Math.max(0,n-1));return t.filter(o=>we(o)===n).filter(o=>me(o,a,r)).sort((o,d)=>Fe(o.segment_value).localeCompare(Fe(d.segment_value),void 0,{numeric:!0,sensitivity:"base"}))}function Vn(t,n){return t.map(a=>({...a,...Ae.some(s=>R(a[s]).trim())?{}:{period:rt},[_e]:it(a,n)}))}function Un(t,n){const a=new Set(t.flatMap(d=>Object.keys(d))),s=new Set([...vt,...n]),r=t.some(d=>R(d[_e]).trim()),o=[...Ae,...r?[_e]:[],"segment_level","segment_column","segment_value","parent_group","rows",...Ye,"precision","recall","f1_score","accuracy","positive_rate","negative_rate","engine",..._t];return[...o.filter(d=>a.has(d)&&!s.has(d)),...Array.from(a).filter(d=>!o.includes(d)&&!s.has(d)).sort((d,m)=>d.localeCompare(m))]}function ht(t){return t===_e?"Segmento":t==="segment_level"?"Nivel":t==="segment_column"?"Campo":t==="segment_value"?"Valor":t==="parent_group"?"Padre":Ae.includes(t)?"Per\xEDodo":Me[t]??t.replace(/_/g," ")}function tn({metricKey:t,value:n,prominent:a=!1}){const s=t.toLowerCase(),r=F(n)!==null&&s!=="rows"&&s!=="engine";return e.jsxs("div",{className:`rounded-xl border px-3 py-2.5 ${Bn(t,n)} ${a?"md:px-4 md:py-3":""}`,"data-backtesting-metric":s,children:[e.jsxs("div",{className:"flex items-start justify-between gap-3",children:[e.jsxs("div",{className:"min-w-0",children:[e.jsx("div",{className:"truncate text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:Me[s]??t.replace(/_/g," ")}),e.jsx("div",{className:`${a?"text-2xl":"text-lg"} mt-1 truncate font-mono font-semibold text-ink-primary`,children:K(t,n)})]}),a&&e.jsx(an,{className:"mt-0.5 h-4 w-4 shrink-0 text-ink-muted"})]}),ft[s]&&e.jsx("div",{className:"mt-1 line-clamp-2 text-[11px] leading-snug text-ink-muted",children:ft[s]}),r&&e.jsx("div",{className:"mt-2 h-1.5 overflow-hidden rounded-full bg-bg-input",children:e.jsx("div",{className:"h-full rounded-full bg-current opacity-70",style:{width:qe(n,1)}})})]})}function Wn({confusion:t,scopeLabel:n}){const a=F(t.tp)??0,s=F(t.fp)??0,r=F(t.fn)??0,o=F(t.tn)??0,d=a+s+r+o,m=p=>Math.max(0,Math.min(100,d>0?p/d*100:0)),u=p=>`${p.toFixed(1).replace(".",",")}%`,b=[{key:"tp",label:"TP",value:a,detail:"Real 1 / Pred 1",className:"border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10"},{key:"fn",label:"FN",value:r,detail:"Real 1 / Pred 0",className:"border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10"},{key:"fp",label:"FP",value:s,detail:"Real 0 / Pred 1",className:"border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10"},{key:"tn",label:"TN",value:o,detail:"Real 0 / Pred 0",className:"border-slate-300 bg-slate-50 dark:border-slate-500/30 dark:bg-slate-500/10"}];return e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"flex items-center justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(c,{es:"Matriz de confusi\xF3n",en:"confusion matrix"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:n})]}),e.jsxs("span",{className:"rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary",children:[d.toLocaleString()," ",e.jsx(c,{es:"casos",en:"cases"})]})]}),e.jsxs("div",{className:"mt-4 grid grid-cols-[74px_1fr_1fr] gap-2 text-xs",children:[e.jsx("div",{}),e.jsx("div",{className:"rounded-lg border border-line bg-bg-hover/30 px-2 py-1.5 text-center font-semibold text-ink-secondary",children:e.jsx(c,{es:"Pred. 1",en:"Pred. 1"})}),e.jsx("div",{className:"rounded-lg border border-line bg-bg-hover/30 px-2 py-1.5 text-center font-semibold text-ink-secondary",children:e.jsx(c,{es:"Pred. 0",en:"Pred. 0"})}),e.jsx("div",{className:"flex items-center justify-center rounded-lg border border-line bg-bg-hover/30 px-2 py-2 font-semibold text-ink-secondary",children:e.jsx(c,{es:"Real 1",en:"Actual 1"})}),b.slice(0,2).map(p=>e.jsxs("div",{className:`rounded-xl border px-3 py-2.5 ${p.className}`,"data-confusion-cell":p.key,"data-confusion-percentage":m(p.value).toFixed(1),children:[e.jsxs("div",{className:"flex items-center justify-between gap-2",children:[e.jsx("span",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:p.label}),e.jsx("span",{className:"text-[10px] text-ink-muted",children:p.detail})]}),e.jsxs("div",{className:"mt-1 flex flex-wrap items-end justify-between gap-x-3 gap-y-1",children:[e.jsx("div",{className:"font-mono text-2xl font-semibold text-ink-primary",children:p.value.toLocaleString()}),e.jsxs("div",{className:"rounded-md border border-current/10 bg-white/45 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-secondary dark:bg-black/10",children:[u(m(p.value))," ",e.jsx(c,{es:"del total",en:"of the total"})]})]}),e.jsx("div",{className:"mt-2 h-1 overflow-hidden rounded-full bg-white/65 dark:bg-black/15","aria-hidden":"true",children:e.jsx("div",{className:"h-full rounded-full bg-current opacity-45",style:{width:`${m(p.value)}%`}})})]},p.key)),e.jsx("div",{className:"flex items-center justify-center rounded-lg border border-line bg-bg-hover/30 px-2 py-2 font-semibold text-ink-secondary",children:e.jsx(c,{es:"Real 0",en:"Actual 0"})}),b.slice(2).map(p=>e.jsxs("div",{className:`rounded-xl border px-3 py-2.5 ${p.className}`,"data-confusion-cell":p.key,"data-confusion-percentage":m(p.value).toFixed(1),children:[e.jsxs("div",{className:"flex items-center justify-between gap-2",children:[e.jsx("span",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:p.label}),e.jsx("span",{className:"text-[10px] text-ink-muted",children:p.detail})]}),e.jsxs("div",{className:"mt-1 flex flex-wrap items-end justify-between gap-x-3 gap-y-1",children:[e.jsx("div",{className:"font-mono text-2xl font-semibold text-ink-primary",children:p.value.toLocaleString()}),e.jsxs("div",{className:"rounded-md border border-current/10 bg-white/45 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-secondary dark:bg-black/10",children:[u(m(p.value))," ",e.jsx(c,{es:"del total",en:"of the total"})]})]}),e.jsx("div",{className:"mt-2 h-1 overflow-hidden rounded-full bg-white/65 dark:bg-black/15","aria-hidden":"true",children:e.jsx("div",{className:"h-full rounded-full bg-current opacity-45",style:{width:`${m(p.value)}%`}})})]},p.key))]})]})}function qn({row:t,segmentColumns:n}){const a=ue(),s=Nt(t,n);return s.length?e.jsx("div",{className:"flex min-w-[280px] max-w-[460px] flex-wrap gap-1.5",children:s.map(r=>e.jsxs("span",{className:"inline-grid max-w-[220px] grid-cols-[auto_minmax(0,1fr)] items-center gap-1.5 rounded-md border border-brand-300/50 bg-brand-500/10 px-2 py-1 text-[11px] dark:border-brand-500/30",title:`${r.column}: ${r.value}`,children:[e.jsx("span",{className:"max-w-[86px] truncate text-[9px] font-bold uppercase tracking-wider text-brand-600 dark:text-brand-300",children:r.column}),e.jsx("span",{className:"min-w-0 truncate font-mono font-semibold text-ink-primary",children:r.value})]},`${r.column}-${r.value}`))}):e.jsx("span",{className:"block min-w-[180px] max-w-[320px] truncate font-mono text-[11px] font-semibold text-ink-primary",children:R(t[_e])||a("Sin segmento","No segment")})}function Kn({column:t,value:n}){const a=t.toLowerCase(),s=F(n),r=s!==null&&a!=="rows"&&a!=="engine"&&!_t.includes(a)&&(Ye.includes(a)||dt.includes(a)||a.includes("rate"));if(Ae.includes(a)){const o=R(n)||rt,d=o===rt;return e.jsx("span",{className:"inline-flex max-w-[180px] items-center rounded-md border px-2 py-1 font-mono text-[11px] font-semibold "+(d?"border-brand-300/60 bg-brand-500/10 text-brand-700 dark:border-brand-500/35 dark:text-brand-300":"border-line bg-bg-input text-ink-primary"),children:e.jsx("span",{className:"truncate",children:o})})}return e.jsxs("div",{className:"min-w-[104px]",children:[e.jsx("div",{className:"truncate font-mono text-[11px] font-semibold text-ink-primary",title:R(n),children:s!==null?K(t,s):R(n)||"NULL"}),r&&e.jsx("div",{className:"mt-1 h-1.5 overflow-hidden rounded-full bg-bg-input",children:e.jsx("div",{className:"h-full rounded-full bg-brand-500",style:{width:qe(s,1)}})})]})}function Ge({title:t,subtitle:n,rows:a,segmentColumns:s,sort:r,onSort:o,maxHeightClass:d="max-h-96"}){const m=ue(),[u,b]=E.useState(""),[p,y]=E.useState({}),k=E.useMemo(()=>Vn(a,s),[a,s]),S=E.useMemo(()=>Un(k,s),[s,k]);E.useEffect(()=>{y(v=>{const T=new Set(S),h=Object.fromEntries(Object.entries(v).filter(([C])=>T.has(C)));return Object.keys(h).length===Object.keys(v).length?v:h})},[S]);const M=E.useMemo(()=>jn(k,S,u,p),[p,S,u,k]),x=E.useMemo(()=>_n(M,r),[M,r]),i=E.useMemo(()=>(u.trim()?1:0)+Object.values(p).filter(v=>v.trim()).length,[p,u]),_=E.useCallback(()=>{b(""),y({})},[]);return e.jsxs("div",{className:"flex min-h-0 min-w-0 flex-col rounded-xl border border-line bg-bg-panel",children:[e.jsxs("div",{className:"flex flex-col gap-3 border-b border-line px-4 py-3 lg:flex-row lg:items-center lg:justify-between",children:[e.jsxs("div",{className:"min-w-0",children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:t}),n&&e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:n})]}),e.jsxs("div",{className:"flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2",children:[e.jsxs("label",{className:"relative min-w-[220px] flex-1 lg:max-w-sm",children:[e.jsx(nn,{className:"pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"}),e.jsx("input",{value:u,onChange:v=>b(v.target.value),className:"input h-8 pl-8 text-xs",placeholder:m("Buscar en el comparativo...","Search in the comparison..."),"aria-label":m("Filtrar comparativo de backtesting","Filter backtesting comparison")})]}),i>0&&e.jsx("button",{type:"button",className:"btn-secondary h-8 px-2 text-xs",onClick:_,children:e.jsx(c,{es:"Limpiar filtros",en:"Clear filters"})}),e.jsxs("span",{className:"shrink-0 rounded-md border border-line bg-bg-input px-2 py-1 text-[10px] font-semibold text-ink-secondary",children:[x.length," ",e.jsx(c,{es:"de",en:"of"})," ",k.length," ",e.jsx(c,{es:"visibles",en:"visible"})]})]})]}),S.length===0?e.jsx("div",{className:"px-4 py-10 text-center text-sm text-ink-muted",children:e.jsx(c,{es:"No hay columnas para mostrar.",en:"There are no columns to display."})}):e.jsx("div",{className:`${d} min-w-0 overflow-auto [scrollbar-gutter:stable]`,children:e.jsxs("table",{className:"w-max min-w-full border-separate border-spacing-0 text-left text-xs",children:[e.jsxs("thead",{className:"sticky top-0 z-10 bg-bg-panel",children:[e.jsxs("tr",{children:[e.jsx("th",{className:"sticky left-0 z-20 border-b border-r border-line bg-bg-panel px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:"#"}),S.map(v=>e.jsx("th",{className:"whitespace-nowrap border-b border-line px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsxs("button",{type:"button",className:"flex min-w-[118px] items-center justify-between gap-2 text-left",onClick:()=>o(r?.column===v?{column:v,direction:r.direction==="asc"?"desc":"asc"}:{column:v,direction:"asc"}),children:[e.jsx("span",{className:"truncate",children:ht(v)}),r?.column===v&&r.direction==="desc"?e.jsx(Sn,{className:"h-3.5 w-3.5"}):e.jsx(Cn,{className:"h-3.5 w-3.5 text-ink-muted/70"})]})},v))]}),e.jsxs("tr",{children:[e.jsx("th",{className:"sticky left-0 z-20 border-b border-r border-line/60 bg-bg-base/35 px-3 py-2 font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-muted/50",children:e.jsx(c,{es:"Filtros",en:"Filters"})}),S.map(v=>e.jsx("th",{className:"border-b border-line/60 bg-bg-base/35 px-3 py-2",children:e.jsx("input",{value:p[v]??"",onChange:T=>y(h=>({...h,[v]:T.target.value})),className:"h-7 min-w-[118px] rounded-md border border-line/70 bg-bg-input/45 px-2 font-mono text-[11px] text-ink-secondary/80 outline-none transition-colors placeholder:text-ink-muted/45 focus:border-brand-300/70 focus:bg-bg-input focus:text-ink-primary",placeholder:`Filtrar ${ht(v)}`,"aria-label":`Filtrar ${ht(v)}`})},`${v}-filter`))]})]}),e.jsx("tbody",{children:x.length===0?e.jsx("tr",{children:e.jsx("td",{colSpan:S.length+1,className:"px-4 py-10 text-center text-sm text-ink-muted",children:e.jsx(c,{es:"No hay filas que cumplan los filtros actuales.",en:"There are no rows that match the current filters."})})}):x.map((v,T)=>e.jsxs("tr",{className:"odd:bg-bg-hover/20",children:[e.jsx("td",{className:"sticky left-0 border-b border-r border-line/70 bg-bg-panel px-3 py-3 font-mono text-[11px] text-ink-muted",children:T+1}),S.map(h=>e.jsx("td",{className:"border-b border-line/45 px-3 py-2.5 align-middle "+(h===_e?"min-w-[300px]":"max-w-[280px] whitespace-nowrap"),title:h===_e?R(v[h]):R(v[h]),children:h===_e?e.jsx(qn,{row:v,segmentColumns:s}):e.jsx(Kn,{column:h,value:v[h]})},`${T}-${h}`))]},T))})]})})]})}const dt=["auc","gini","ks","precision","recall","f1_score","accuracy"];function Ve({title:t,eyebrow:n,count:a,children:s}){return e.jsxs("section",{className:"rounded-xl border border-line bg-bg-panel/80 p-2.5","data-filter-column":t,children:[e.jsxs("div",{className:"flex items-start justify-between gap-2 px-1",children:[e.jsxs("div",{className:"min-w-0",children:[e.jsx("div",{className:"text-[9px] font-bold uppercase tracking-[0.16em] text-ink-muted",children:n}),e.jsx("div",{className:"mt-0.5 truncate font-mono text-[11px] font-semibold text-ink-primary",title:t,children:t})]}),e.jsx("span",{className:"rounded-md border border-line bg-bg-input px-1.5 py-0.5 font-mono text-[9px] font-semibold text-ink-muted",children:a})]}),e.jsx("div",{className:"mt-2 max-h-52 space-y-1 overflow-y-auto pr-1 [scrollbar-gutter:stable]",children:s})]})}function Ue({label:t,detail:n,count:a,active:s,compatible:r=!0,onClick:o,optionKey:d}){return e.jsxs("button",{type:"button","aria-pressed":s,"data-filter-option":d,"data-filter-compatible":r?"true":"false",className:"group flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition "+(s?"border-brand-500 bg-brand-500 text-white shadow-sm":r?"border-transparent bg-transparent text-ink-secondary hover:border-brand-300/70 hover:bg-brand-500/10 hover:text-ink-primary":"border-transparent bg-transparent text-ink-muted opacity-45 hover:border-line hover:bg-bg-hover/60 hover:opacity-80"),title:n?`${t} \xB7 ${n}`:t,onClick:o,children:[e.jsxs("span",{className:"min-w-0",children:[e.jsx("span",{className:"block truncate text-xs font-semibold",children:t}),n&&e.jsx("span",{className:`mt-0.5 block truncate text-[9px] ${s?"text-white/75":"text-ink-muted"}`,children:n})]}),e.jsxs("span",{className:"inline-flex shrink-0 items-center gap-1",children:[typeof a=="number"&&Number.isFinite(a)&&e.jsx("span",{className:`font-mono text-[9px] ${s?"text-white/75":"text-ink-muted"}`,children:a.toLocaleString()}),s&&e.jsx(De,{className:"h-3.5 w-3.5"})]})]})}function je(t){return JSON.stringify(t).replace(/</g,"\\u003c").replace(/>/g,"\\u003e").replace(/&/g,"\\u0026").replace(/\u2028/g,"\\u2028").replace(/\u2029/g,"\\u2029")}function Yn(t){return t.replace(/[&<>"']/g,n=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[n]??n)}function Zn(t){return t.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,72)||"modelo"}function Qn(){const t=new Date;return[t.getFullYear(),String(t.getMonth()+1).padStart(2,"0"),String(t.getDate()).padStart(2,"0")].join("-")}function St(t,n){const a=new Blob([t],{type:"text/html;charset=utf-8"}),s=URL.createObjectURL(a),r=document.createElement("a");r.href=s,r.download=`${n}-${Qn()}.html`,document.body.appendChild(r),r.click(),r.remove(),window.setTimeout(()=>URL.revokeObjectURL(s),0)}function Xn(t,n={}){const a=new Date().toLocaleString("es-CO",{timeZone:yt,dateStyle:"medium",timeStyle:"short"}),s=n.reportName?.trim()||"Reporte de backtesting",r=Yn(s),o=je(rn(t));return`<!doctype html>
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
          <strong>${a}</strong>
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
    const METRIC_LABELS = ${je(Me)};
    const METRIC_HINTS = ${je(ft)};
    const TREND_METRICS = ${je(dt)};
    const PRIMARY_METRICS = ${je(Ye)};
    const SECONDARY_METRICS = ${je(jt)};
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
</html>`}function Jn(t,n){const a=n.trim()||"Reporte de backtesting";St(Xn(t,{reportName:a}),`dagflow-backtesting-${Zn(a)}`)}function ea(t){const n=new Date().toLocaleString("es-CO",{timeZone:yt,dateStyle:"medium",timeStyle:"short"}),a=je(t);return`<!doctype html>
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
          <strong>${n}</strong>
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
    const REPORT = ${a};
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
</html>`}function ta(t){St(ea(t),"dagflow-psi")}function na(t,n){const a=new Date().toLocaleString("es-CO",{timeZone:yt,dateStyle:"medium",timeStyle:"short"}),s=G(t.summary)?t.summary:{},r=n==="quality"?pe(t.quality_trend):[],o=n==="quality"&&G(t.psi)?t.psi:null,d=o&&G(o.summary)?o.summary:{},m=R(d.mode)==="not_applicable_without_analysis_date",u=!!(o&&!m),b=F(d.max_psi),p=pe(n==="quality"?t.profile_columns:t.columns),y=I(s.rows),k=p.map(V=>{const Y=I(V.missing),le=F(V.missing_pct)??(y?Y/y:0),B=I(V.n_unique);return{column:R(V.column)||"columna",dtype:R(V.dtype)||"",missing:Y,missingPct:le,unique:B,uniqueRatio:y?Math.min(1,B/y):0}}).sort((V,Y)=>Y.missing-V.missing||V.column.localeCompare(Y.column)),S=I(s.columns)||k.length,M=n==="quality"?I(s.missing_cells):k.reduce((V,Y)=>V+Y.missing,0),x=n==="quality"?k.filter(V=>V.missing>0).length:I(s.columns_with_missing)||k.filter(V=>V.missing>0).length,i=I(s.duplicate_rows),_=y?i/y:0,v=y*Math.max(1,S),T=v?M/v:0,h=k[0]??null,C=Array.isArray(s.subset)?s.subset.map(V=>R(V)).filter(Boolean):[],N={quality:"Reporte de calidad de datos",missing:"Reporte de valores faltantes",duplicates:"Reporte de duplicados"},j={quality:"Dagflow \xB7 Data Quality",missing:"Dagflow \xB7 Missing Values",duplicates:"Dagflow \xB7 Duplicate Analysis"},f={quality:"Perfil ejecutivo para revisar faltantes, duplicados, cardinalidad y columnas que requieren atenci\xF3n antes de continuar el flujo.",missing:"Lectura enfocada en la concentraci\xF3n de nulos por variable, con filtros para priorizar limpieza e imputaci\xF3n.",duplicates:"Diagn\xF3stico del volumen de duplicados y del criterio usado para identificarlos."},H=n==="duplicates"?i===0?"stable":_>=.05?"alert":"watch":M===0&&i===0?"stable":T>=.05||_>=.05?"alert":"watch",w=n==="duplicates"?i===0?"Sin duplicados detectados":_>=.05?"Duplicados relevantes detectados":"Duplicados bajos, revisar criterio":H==="stable"?"Dataset sin alertas visibles":H==="alert"?"Calidad con puntos cr\xEDticos":"Calidad con puntos de revisi\xF3n",L=n==="duplicates"?i===0?"El criterio actual no encontr\xF3 duplicados. Puedes continuar, salvo que necesites una llave de negocio m\xE1s estricta.":"Revisa si los duplicados son esperados. Si no lo son, ajusta la llave o agrega Drop Duplicates antes de continuar.":H==="stable"?"No se detectaron celdas faltantes ni filas duplicadas en este reporte.":"Prioriza las columnas con mayor concentraci\xF3n de faltantes y valida los duplicados antes de usar este dataset en nodos posteriores.",D={kind:n,title:N[n],eyebrow:j[n],subtitle:f[n],generatedAt:a,verdictTone:H,verdictTitle:w,verdictBody:L,rowCount:y,totalColumns:S,missingCells:M,missingRatio:T,columnsWithMissing:x,duplicateRows:i,duplicateRatio:_,worstMissing:h,subset:C,rows:k,qualityTrendRows:r,hasApplicablePsi:u,psiNotApplicable:m,showColumns:n!=="quality"||!o,metrics:(n==="duplicates"?[{label:"Filas",value:y.toLocaleString("es-CO"),hint:"Total analizado",tone:"brand"},{label:"Duplicadas",value:i.toLocaleString("es-CO"),hint:`${oe(_)} de filas`,tone:i?H:"stable"},{label:"Llave usada",value:C.length?String(C.length):"Fila completa",hint:C.length?C.join(", "):"Sin subset personalizado",tone:"neutral"}]:[{label:"Filas",value:y.toLocaleString("es-CO"),hint:`${S.toLocaleString("es-CO")} columnas analizadas`,tone:"brand"},{label:"Faltantes",value:M.toLocaleString("es-CO"),hint:`${oe(T)} de celdas`,tone:M?"watch":"stable"},{label:"Columnas con nulos",value:`${x}/${S||k.length}`,hint:h?`Mayor: ${h.column}`:"Sin columnas cr\xEDticas",tone:x?"watch":"stable"},{label:"Duplicados",value:i.toLocaleString("es-CO"),hint:`${oe(_)} de filas`,tone:i?"alert":"stable"}]).concat(n==="quality"&&u?[{label:"PSI m\xE1ximo",value:ee(b),hint:R(d.worst_column)||"Variable m\xE1s inestable",tone:J(b)==="alert"?"alert":J(b)==="watch"?"watch":"stable"},{label:"Variables alerta PSI",value:I(d.alert_columns).toLocaleString("es-CO"),hint:"PSI >= 0.25",tone:I(d.alert_columns)?"alert":"stable"}]:[])},ie=je(D);return`<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${D.title}</title>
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
    const MODEL = ${ie};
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
</html>`}function Ct(t,n){const a={quality:"dagflow-data-quality",missing:"dagflow-missing-values",duplicates:"dagflow-duplicate-analysis"};St(na(t,n),a[n])}function ge(t){return Le(t)||"Sin periodo"}function aa({rows:t,metricKey:n,onMetricKeyChange:a,scopeLabel:s,activePeriodKey:r}){const o=ue(),d=E.useMemo(()=>[...t].filter(w=>F(w[n])!==null).sort((w,L)=>ge(w).localeCompare(ge(L),void 0,{numeric:!0,sensitivity:"base"})),[n,t]),m=d.map(w=>F(w[n])??0),u=m.at(-1),b=m.length>1?m.at(-2):null,p=u!=null&&b!=null?u-b:null,y=m.length?m.reduce((w,L)=>w+L,0)/m.length:null,k=m.length?Math.min(...m):null,S=m.length?Math.max(...m):null,M=Math.max(980,d.length*92+96),x=270,i={left:64,right:30,top:34,bottom:78},_=m.length?Math.min(...m,0):0,v=m.length?Math.max(...m,1):1,T=Math.max(1e-4,v-_),h=Array.from({length:5},(w,L)=>v-L/4*T),C=d.map((w,L)=>{const D=d.length===1?i.left+(M-i.left-i.right)/2:i.left+L/(d.length-1)*(M-i.left-i.right),ie=F(w[n])??0,V=i.top+(1-(ie-_)/T)*(x-i.top-i.bottom);return{x:D,y:V,row:w,number:ie}}),N=C.map((w,L)=>`${L===0?"M":"L"} ${w.x.toFixed(1)} ${w.y.toFixed(1)}`).join(" "),j=C.length>1?`${N} L ${C.at(-1).x.toFixed(1)} ${x-i.bottom} L ${C[0].x.toFixed(1)} ${x-i.bottom} Z`:"",f=d.at(-1)?ge(d.at(-1)):"",H=dt.filter(w=>t.some(L=>F(L[w])!==null));return e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between",children:[e.jsxs("div",{className:"min-w-0",children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(c,{es:"Tendencia por per\xEDodo",en:"Trend by period"})}),e.jsxs("div",{className:"mt-0.5 text-xs text-ink-muted",children:[e.jsx(c,{es:"Evoluci\xF3n de",en:"Evolution of"})," ",e.jsx("span",{className:"font-semibold text-ink-secondary",children:Me[n]??n})," ",e.jsx(c,{es:"para",en:"for"})," ",s.toLowerCase(),"."]})]}),e.jsx("div",{className:"flex flex-wrap gap-1.5",children:H.map(w=>e.jsx("button",{type:"button",className:"rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors "+(n===w?"border-brand-500 bg-brand-500 text-white shadow-sm":"border-line bg-bg-input text-ink-secondary hover:border-brand-300 hover:text-ink-primary"),onClick:()=>a(w),children:Me[w]??w},w))})]}),e.jsxs("div",{className:"mt-4 space-y-3",children:[e.jsx("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:C.length===0?e.jsx("div",{className:"flex h-56 items-center justify-center rounded-lg border border-dashed border-line text-center text-sm text-ink-muted",children:e.jsx(c,{es:"No hay per\xEDodos con la m\xE9trica seleccionada.",en:"There are no periods with the selected metric."})}):e.jsx("div",{className:"overflow-x-auto pb-1",children:e.jsxs("svg",{viewBox:`0 0 ${M} ${x}`,preserveAspectRatio:"xMinYMin meet",className:"h-72 min-w-full max-w-none overflow-visible",style:{width:M},"aria-label":o(`Tendencia de ${Me[n]??n} por per\xEDodo`,`${Me[n]??n} trend by period`),"data-period-count":d.length,"data-series-color":"brand-copper",children:[e.jsx("defs",{children:e.jsxs("linearGradient",{id:"backtesting-trend-fill",x1:"0",x2:"0",y1:"0",y2:"1",children:[e.jsx("stop",{offset:"0%",stopColor:"rgb(168 102 45)",stopOpacity:"0.22"}),e.jsx("stop",{offset:"100%",stopColor:"rgb(168 102 45)",stopOpacity:"0.02"})]})}),h.map(w=>{const L=i.top+(1-(w-_)/T)*(x-i.top-i.bottom);return e.jsxs("g",{children:[e.jsx("line",{x1:i.left,x2:M-i.right,y1:L,y2:L,stroke:"currentColor",className:"text-line",strokeDasharray:"4 8"}),e.jsx("text",{x:i.left-12,y:L+4,textAnchor:"end",fill:"currentColor",className:"text-[10px] font-semibold text-ink-muted",children:K(n,w)})]},w)}),e.jsx("line",{x1:i.left,x2:i.left,y1:i.top,y2:x-i.bottom,stroke:"currentColor",className:"text-line"}),e.jsx("line",{x1:i.left,x2:M-i.right,y1:x-i.bottom,y2:x-i.bottom,stroke:"currentColor",className:"text-line"}),r&&C.filter(w=>te(w.row)===r).map(w=>e.jsx("rect",{x:Math.max(i.left,w.x-34),y:i.top,width:Math.min(68,M-i.right-Math.max(i.left,w.x-34)),height:x-i.top-i.bottom,rx:"8",fill:"rgb(168 102 45)",opacity:"0.08"},`selected-${te(w.row)}`)),j&&e.jsx("path",{d:j,fill:"url(#backtesting-trend-fill)"}),e.jsx("path",{d:N,fill:"none",stroke:"rgb(168 102 45)",strokeLinecap:"round",strokeLinejoin:"round",strokeWidth:"4"}),C.map((w,L)=>{const D=!!(r&&te(w.row)===r);return e.jsxs("g",{"data-backtesting-period":te(w.row),"data-selected":D?"true":"false",children:[e.jsx("line",{x1:w.x,x2:w.x,y1:i.top,y2:x-i.bottom,stroke:"currentColor",className:"text-line opacity-70",strokeDasharray:"2 10"}),e.jsx("circle",{cx:w.x,cy:w.y,r:D?7:5,fill:D?"rgb(124 69 29)":"rgb(168 102 45)",stroke:"white",strokeWidth:"2"}),e.jsx("text",{x:w.x,y:Math.max(14,w.y-11),textAnchor:"middle",fill:"currentColor",className:"text-[10px] font-bold text-ink-secondary",children:K(n,w.number)}),e.jsx("text",{x:w.x,y:x-i.bottom+25,transform:`rotate(-35 ${w.x} ${x-i.bottom+25})`,textAnchor:"end",fill:"currentColor",className:"text-[10px] font-semibold text-ink-muted",children:ge(w.row)}),e.jsxs("title",{children:[ge(w.row)," \xB7 ",K(n,w.number)]})]},`${ge(w.row)}-${L}`)}),e.jsx("text",{x:i.left,y:i.top-14,fill:"currentColor",className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"Valor",en:"Value"})}),e.jsx("text",{x:M-i.right,y:x-8,textAnchor:"end",fill:"currentColor",className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"Per\xEDodo",en:"Period"})})]})})}),e.jsxs("div",{className:"grid gap-2 sm:grid-cols-2 xl:grid-cols-4",children:[e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"\xDAltimo per\xEDodo",en:"Last period"})}),e.jsx("div",{className:"mt-1 font-mono text-xl font-bold text-ink-primary",children:u==null?"NULL":K(n,u)}),e.jsx("div",{className:"mt-1 truncate text-xs text-ink-muted",children:f||o("Sin datos","No data")})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"Cambio reciente",en:"Recent change"})}),e.jsx("div",{className:"mt-1 font-mono text-xl font-bold "+(p==null?"text-ink-primary":p>=0?"text-emerald-600 dark:text-emerald-300":"text-rose-600 dark:text-rose-300"),children:p==null?"NULL":`${p>=0?"+":""}${K(n,p)}`}),e.jsx("div",{className:"mt-1 text-xs text-ink-muted",children:e.jsx(c,{es:"Contra el per\xEDodo anterior.",en:"Against the previous period."})})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"Promedio hist\xF3rico",en:"Historical average"})}),e.jsx("div",{className:"mt-1 font-mono text-xl font-bold text-ink-primary",children:y==null?"NULL":K(n,y)}),e.jsxs("div",{className:"mt-1 text-xs text-ink-muted",children:[e.jsx(c,{es:"Sobre",en:"About"})," ",m.length.toLocaleString()," ",e.jsx(c,{es:"per\xEDodos.",en:"periods."})]})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"Rango observado",en:"Observed range"})}),e.jsx("div",{className:"mt-1 font-mono text-base font-bold text-ink-primary",children:k==null||S==null?"NULL":`${K(n,k)} \u2013 ${K(n,S)}`}),e.jsx("div",{className:"mt-1 text-xs text-ink-muted",children:e.jsx(c,{es:"M\xEDnimo y m\xE1ximo del hist\xF3rico.",en:"Minimum and maximum of the history."})})]})]})]})]})}function sa({rows:t,scopeLabel:n,activePeriodKey:a}){const s=ue(),r=E.useMemo(()=>ln(t).filter(g=>F(g.rows)!==null),[t]);if(!r.length)return null;const o=r.map(g=>Math.max(0,F(g.rows)??0)),d=Math.max(...o,1),m=Math.min(...o),u=o.reduce((g,A)=>g+A,0),b=u/o.length,p=o.indexOf(d),y=d-m,k=y>0?Math.max(y*.16,d*.008):Math.max(d*.04,1),S=Math.max(0,m-k),M=Math.max(S+1,d+k),x=M-S,i=Math.max(980,r.length*92+112),_=260,v={left:74,right:28,top:38,bottom:72},T=_-v.top-v.bottom,h=i-v.left-v.right,C=r.map((g,A)=>{const $=o[A],q=r.length===1?v.left+h/2:v.left+A/(r.length-1)*h,Z=v.top+(1-($-S)/x)*T;return{row:g,value:$,x:q,y:Z,key:te(g),label:ge(g)}}),N=C.map((g,A)=>`${A===0?"M":"L"} ${g.x.toFixed(1)} ${g.y.toFixed(1)}`).join(" "),f=r.filter(g=>F(g.positive_rate)!==null||F(g.negative_rate)!==null).map(g=>{const A=F(g.positive_rate),$=F(g.negative_rate);let q=Math.min(1,Math.max(0,A??($==null?0:1-$))),Z=Math.min(1,Math.max(0,$??1-q));const ae=q+Z;return ae>0&&Math.abs(ae-1)>1e-4&&(q/=ae,Z/=ae),{row:g,key:te(g),label:ge(g),positive:q,negative:Z}}),H=Math.max(940,f.length*96+112),w=300,L={left:60,right:26,top:54,bottom:58},D=w-L.top-L.bottom,V=(H-L.left-L.right)/Math.max(1,f.length),Y=Math.min(54,V*.58),le=f.length?f.reduce((g,A)=>g+A.positive,0)/f.length:0,B=f.length?Math.min(...f.map(g=>g.positive)):0,$e=f.length?Math.max(...f.map(g=>g.positive)):0,Pe=f.findIndex(g=>!!(a&&g.key===a)),Ne=Math.max(0,f.length-1),be=Pe>=0?Pe:Ne,xe=f[be],Ze=be>0?f[be-1]:null,Se=xe&&Ze?(xe.positive-Ze.positive)*100:null,U=f.map((g,A)=>{const $=L.left+A*V+V/2,q=L.top+(1-g.positive)*D;return`${A===0?"M":"L"} ${$.toFixed(1)} ${q.toFixed(1)}`}).join(" ");return e.jsxs("section",{className:"space-y-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(c,{es:"Poblaci\xF3n y estabilidad",en:"Population and stability"})}),e.jsxs("div",{className:"mt-0.5 text-xs text-ink-muted",children:[e.jsx(c,{es:"Volumen y mezcla de clases por per\xEDodo para",en:"Volume and mix of classes per term for"})," ",n.toLowerCase(),"."]})]}),e.jsxs("div",{className:"space-y-4",children:[e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"flex flex-wrap items-start justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(c,{es:"Registros por per\xEDodo",en:"Records by period"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(c,{es:"Detecta cambios de cobertura y ca\xEDdas de poblaci\xF3n.",en:"Detects coverage changes and population drops."})})]}),e.jsxs("div",{className:"flex flex-wrap gap-2 text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:[e.jsxs("span",{className:"rounded-lg border border-line bg-bg-hover/20 px-2 py-1",children:[e.jsx(c,{es:"Total",en:"Total"})," ",K("rows",u)]}),e.jsxs("span",{className:"rounded-lg border border-line bg-bg-hover/20 px-2 py-1",children:[e.jsx(c,{es:"Promedio",en:"Average"})," ",K("rows",b)]})]})]}),e.jsx("div",{className:"mt-3 overflow-x-auto pb-1",children:e.jsxs("svg",{viewBox:`0 0 ${i} ${_}`,preserveAspectRatio:"xMinYMin meet",className:"h-64 min-w-full max-w-none",style:{width:i},"aria-label":s("Registros por per\xEDodo","Records by period"),"data-period-count":r.length,"data-chart-type":"line",children:[[0,.5,1].map(g=>{const A=M-g*x,$=v.top+g*T;return e.jsxs("g",{children:[e.jsx("line",{x1:v.left,x2:i-v.right,y1:$,y2:$,stroke:"currentColor",className:"text-line",strokeDasharray:"4 8"}),e.jsx("text",{x:v.left-10,y:$+4,textAnchor:"end",fill:"currentColor",className:"text-[10px] font-semibold text-ink-muted",children:K("rows",A)})]},g)}),C.map((g,A)=>{const $=!!(a&&g.key===a);return e.jsxs("g",{"data-backtesting-period":g.key,"data-selected":$?"true":"false",children:[$&&e.jsx("rect",{x:Math.max(v.left,g.x-32),y:v.top-16,width:64,height:T+34,rx:"8",fill:"rgb(180 83 9)",opacity:"0.08"}),e.jsx("line",{x1:g.x,x2:g.x,y1:v.top,y2:_-v.bottom,stroke:"currentColor",className:"text-line",strokeDasharray:"2 10"}),e.jsx("text",{x:g.x,y:Math.max(16,g.y-11),textAnchor:"middle",fill:"currentColor",className:"text-[9px] font-bold text-ink-secondary",children:K("rows",g.value)}),e.jsx("text",{x:g.x,y:_-v.bottom+24,transform:`rotate(-35 ${g.x} ${_-v.bottom+24})`,textAnchor:"end",fill:"currentColor",className:`text-[10px] font-semibold ${$?"text-brand-700 dark:text-brand-300":"text-ink-muted"}`,children:g.label}),e.jsx("title",{children:s(`${g.label} \xB7 ${K("rows",g.value)} registros`,`${g.label} ${K("rows",g.value)} records`)})]},`${g.key}-${A}`)}),e.jsx("path",{d:N,fill:"none",stroke:"rgb(14 165 233)",strokeWidth:"3",strokeLinecap:"round",strokeLinejoin:"round",pointerEvents:"none"}),C.map((g,A)=>{const $=!!(a&&g.key===a);return e.jsx("circle",{cx:g.x,cy:g.y,r:$?6:4.5,fill:$?"rgb(180 83 9)":"rgb(14 165 233)",stroke:"white",strokeWidth:"2",pointerEvents:"none"},`volume-point-${g.key}-${A}`)})]})}),e.jsxs("div",{className:"mt-2 text-xs text-ink-muted",children:[e.jsx(c,{es:"Pico:",en:"Peak:"})," ",e.jsx("span",{className:"font-semibold text-ink-secondary",children:ge(r[p])})," ",e.jsx(c,{es:"con",en:"with"})," ",K("rows",d)," ",e.jsx(c,{es:"registros.",en:"records."})]})]}),f.length>0&&xe&&e.jsxs("div",{className:"overflow-hidden rounded-xl border border-line bg-bg-panel","data-backtesting-composition-chart":!0,children:[e.jsxs("div",{className:"flex flex-wrap items-start justify-between gap-3 px-4 pb-3 pt-4",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(c,{es:"Composici\xF3n del target",en:"Target composition"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(c,{es:"Evoluci\xF3n porcentual de clases; cambios persistentes pueden anticipar drift o sesgo de poblaci\xF3n.",en:"Percentage evolution of classes; Persistent changes may anticipate drift or population bias."})})]}),e.jsxs("div",{className:"flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] font-semibold text-ink-muted",children:[e.jsxs("span",{className:"inline-flex items-center gap-1.5",children:[e.jsx("span",{className:"h-2.5 w-2.5 rounded-sm bg-brand-500"})," ",e.jsx(c,{es:"Positivos",en:"Positives"})]}),e.jsxs("span",{className:"inline-flex items-center gap-1.5",children:[e.jsx("span",{className:"h-2.5 w-2.5 rounded-sm bg-slate-400"})," ",e.jsx(c,{es:"Negativos",en:"Negatives"})]}),e.jsxs("span",{className:"rounded-md border border-line bg-bg-hover/20 px-2 py-1 font-mono",children:[e.jsx(c,{es:"Promedio positivo",en:"Positive average"})," ",(le*100).toFixed(1),"%"]})]})]}),e.jsx("div",{className:"overflow-x-auto border-y border-line bg-bg-hover/10 px-2 pb-1 pt-2",children:e.jsxs("svg",{viewBox:`0 0 ${H} ${w}`,preserveAspectRatio:"xMinYMin meet",className:"h-[300px] min-w-full max-w-none",style:{width:H},role:"img","aria-label":s("Composici\xF3n del target por per\xEDodo","Target composition by period"),"data-period-count":f.length,"data-series-color":"brand-copper",children:[[0,.5,1].map(g=>{const A=L.top+g*D,$=Math.round((1-g)*100);return e.jsxs("g",{children:[e.jsx("line",{x1:L.left,x2:H-L.right,y1:A,y2:A,stroke:"currentColor",className:"text-line",strokeDasharray:g===.5?"4 7":void 0}),e.jsxs("text",{x:L.left-10,y:A+4,textAnchor:"end",fill:"currentColor",className:"text-[10px] font-semibold text-ink-muted",children:[$,"%"]})]},g)}),f.map((g,A)=>{const $=L.left+A*V+(V-Y)/2,q=g.positive*D,Z=g.negative*D,ae=L.top+D-q,de=!!(a&&g.key===a),Te=Z>=26,he=q>=26,Qe=Te?L.top+Z/2+3:L.top-10,Xe=he?ae+q/2+3:L.top+D+15;return e.jsxs("g",{"data-composition-period":g.key,"data-selected":de?"true":"false",children:[de&&e.jsx("rect",{x:$-12,y:L.top-20,width:Y+24,height:D+46,rx:"9",fill:"rgb(168 102 45)",opacity:"0.08"}),e.jsx("rect",{x:$,y:L.top,width:Y,height:Z,rx:"5",fill:"rgb(148 163 184)",opacity:de?1:.82}),e.jsx("rect",{x:$,y:ae,width:Y,height:q,rx:"5",fill:de?"rgb(124 69 29)":"rgb(168 102 45)"}),e.jsxs("text",{x:$+Y/2,y:Qe,textAnchor:"middle",fill:Te?"white":"currentColor",className:`text-[8.5px] font-bold ${Te?"":"text-ink-secondary"}`,"data-composition-class":"negative",children:["N ",(g.negative*100).toFixed(1),"%"]}),e.jsxs("text",{x:$+Y/2,y:Xe,textAnchor:"middle",fill:he?"white":"currentColor",className:`text-[8.5px] font-bold ${he?"":"text-brand-700 dark:text-brand-300"}`,"data-composition-class":"positive",children:["P ",(g.positive*100).toFixed(1),"%"]}),e.jsx("text",{x:$+Y/2,y:w-24,textAnchor:"middle",fill:"currentColor",className:`text-[10px] font-semibold ${de?"text-brand-700 dark:text-brand-300":"text-ink-muted"}`,children:g.label}),e.jsx("title",{children:`${g.label} \xB7 ${(g.positive*100).toFixed(1)}% positivos \xB7 ${(g.negative*100).toFixed(1)}% negativos`})]},`${g.key}-${A}`)}),e.jsx("path",{d:U,fill:"none",stroke:"rgb(168 102 45)",strokeWidth:"2",strokeLinecap:"round",strokeLinejoin:"round",opacity:"0.9",pointerEvents:"none"}),f.map((g,A)=>{const $=L.left+A*V+V/2,q=L.top+(1-g.positive)*D,Z=!!(a&&g.key===a);return e.jsx("circle",{cx:$,cy:q,r:Z?5:3.5,fill:Z?"rgb(124 69 29)":"rgb(168 102 45)",stroke:"white",strokeWidth:"2",pointerEvents:"none"},`composition-point-${g.key}-${A}`)})]})}),e.jsxs("div",{className:"grid divide-y divide-line sm:grid-cols-2 sm:divide-x sm:divide-y-0 xl:grid-cols-4","data-backtesting-period":xe.key,"data-selected":a&&xe.key===a?"true":"false",children:[e.jsxs("div",{className:"px-4 py-3",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:a?s("Per\xEDodo seleccionado","Selected period"):s("\xDAltimo per\xEDodo","Last period")}),e.jsx("div",{className:"mt-1 font-mono text-base font-bold text-ink-primary",children:xe.label})]}),e.jsxs("div",{className:"px-4 py-3",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"Composici\xF3n observada",en:"Observed composition"})}),e.jsxs("div",{className:"mt-1 flex flex-wrap gap-x-3 gap-y-1 font-mono text-sm font-bold",children:[e.jsxs("span",{className:"text-brand-700 dark:text-brand-300",children:[(xe.positive*100).toFixed(1),e.jsx(c,{es:"% positivos",en:"% positive"})]}),e.jsxs("span",{className:"text-ink-secondary",children:[(xe.negative*100).toFixed(1),e.jsx(c,{es:"% negativos",en:"% negative"})]})]})]}),e.jsxs("div",{className:"px-4 py-3",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"Cambio vs. anterior",en:"Change vs. former"})}),e.jsx("div",{className:`mt-1 font-mono text-base font-bold ${Se==null?"text-ink-primary":Se>=0?"text-emerald-600 dark:text-emerald-300":"text-rose-600 dark:text-rose-300"}`,children:Se==null?s("Sin referencia","No reference"):`${Se>=0?"+":""}${Se.toFixed(1)} p.p.`})]}),e.jsxs("div",{className:"px-4 py-3",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"Rango positivo",en:"Positive range"})}),e.jsxs("div",{className:"mt-1 font-mono text-base font-bold text-ink-primary",children:[(B*100).toFixed(1),"% \u2013 ",($e*100).toFixed(1),"%"]})]})]})]})]})]})}function oa({report:t,sort:n,onSort:a,initialReportName:s}){const r=ue(),o=E.useMemo(()=>rn(t),[t]),d=s.trim()||"Backtesting del modelo",[m,u]=E.useState(d);E.useEffect(()=>{u(d)},[d]);const b=E.useMemo(()=>ye(o.metrics_by_segment).filter(l=>Object.prototype.hasOwnProperty.call(l,"group")),[o]),p=E.useMemo(()=>Ee(o,o.metrics_by_period,{fallbackToGroup:!0}),[o]),y=E.useMemo(()=>Ee(o,o.metrics_by_period_segment),[o]),k=E.useMemo(()=>ye(o.metrics_by_segment_cascade),[o]),S=E.useMemo(()=>Ee(o,o.metrics_by_period_segment_cascade),[o]),M=E.useMemo(()=>ye(o.metrics_by_segment_breakdown),[o]),x=E.useMemo(()=>Ee(o,o.metrics_by_period_segment_breakdown),[o]),i=E.useMemo(()=>dn(o,[...b,...k,...M,...y,...S,...x]),[x,S,y,o,M,k,b]),_=k.length>0,v=M.length>0,T=v?M:_?k:b,h=E.useMemo(()=>{const l=new Set;return T.flatMap(P=>{const O=re(P,i);return l.has(O)?[]:(l.add(O),[{key:O,label:it(P,i),row:P,count:F(P.rows)}])})},[T,i]),[C,N]=E.useState("__all__"),[j,f]=E.useState({}),[H,w]=E.useState(!1),L=v,D=!_&&!v&&i.length>1&&b.some(l=>i.every(P=>Object.prototype.hasOwnProperty.call(l,P))),ie=E.useMemo(()=>i.map((l,P)=>({column:l,level:P+1,rows:Gn(k,P+1,{},i)})).filter(l=>l.rows.length>0),[k,i]),V=E.useMemo(()=>i.map(l=>({column:l,rows:zn(M,l)})).filter(l=>l.rows.length>0),[M,i]),Y=E.useMemo(()=>i.map((l,P)=>({column:l,options:Hn(b,i,P,{})})),[i,b]),le=E.useMemo(()=>{const l=new Set;return[...p,...y,...S,...x].filter(ot).flatMap(P=>{const O=te(P);return l.has(O)?[]:(l.add(O),[{key:O,label:ge(P)}])}).sort((P,O)=>P.label.localeCompare(O.label,void 0,{numeric:!0,sensitivity:"base"}))},[p,x,S,y]),[B,$e]=E.useState("__all__"),[Pe,Ne]=E.useState(""),be=E.useCallback(()=>{N("__all__"),f({}),Ne("")},[]),xe=E.useCallback((l,P,O)=>{const z={...j,[l]:O},W=b.find(ve=>me(ve,z,i)),ne={...Object.fromEntries(i.slice(0,P).flatMap(ve=>j[ve]?[[ve,j[ve]]]:[])),[l]:O},Oe=b.find(ve=>me(ve,ne,i)),ze=W?z:Oe?ne:{[l]:O},nt=$n(b,i,{...ze,[l]:O}),fe=cn(b,i,nt);f(nt),N(fe?re(fe,i):"__all__"),Ne("")},[i,b,j]),Ze=E.useCallback(l=>{N(re(l,i)),f(Jt(l,i)),Ne("")},[i]),Se=E.useCallback((l,P)=>{const O={...j};O[l]===P?delete O[l]:O[l]=P;const z=Xt(b,k,M,i,O);f(O),N(Object.keys(O).length?z?re(z,i):"__unavailable__":"__all__"),Ne("")},[M,k,i,b,j]);E.useEffect(()=>{if(C==="__all__"||v)return;const l=T.find(P=>re(P,i)===C)??null;if(!l){N("__all__"),f({});return}_?f(Jt(l,i)):D&&f(wt(l,i))},[_,v,D,C,i,T]),E.useEffect(()=>{B!=="__all__"&&(le.some(l=>l.key===B)||$e("__all__"))},[B,le]);const U=v?Xt(b,k,M,i,j):C==="__all__"?null:T.find(l=>re(l,i)===C)??null,g=!!(U&&we(U)),A=!!(!g&&U&&R(U.segment_column)),$=E.useMemo(()=>i.filter(l=>j[l]),[i,j]),q=E.useCallback(l=>$.length?me(l,j,$):C==="__all__"||re(l,i)===C,[i,C,$,j]),Z=E.useMemo(()=>{const l=U?(g?S:A?x:y).filter(q):p,P=new Set(l.filter(ot).map(te));return le.filter(O=>P.has(O.key))},[le,p,x,S,y,A,g,U,q]),ae=B==="__all__"?null:U?(g?S:A?x:y).find(l=>q(l)&&te(l)===B)??null:p.find(l=>te(l)===B)??null,de=B!=="__all__"?ae??{}:U??(G(o.summary)?o.summary:{}),Te=B!=="__all__"?ae&&G(ae.confusion_matrix)?ae.confusion_matrix:null:U&&G(U.confusion_matrix)?U.confusion_matrix:G(o.confusion_matrix)?o.confusion_matrix:null,he=b.map(ke),Qe=k.map(ke),Xe=M.map(ke),ct=p.map(ke),He=y.map(ke),Et=S.map(ke),Lt=x.map(ke),mt=U?(g?Et:A?Lt:He).filter(l=>re(l,i)===C):He,Ft=B==="__all__"?U?(g?Qe:A?Xe:he).filter(l=>re(l,i)===C):he:[],Pt=mt.filter(l=>B==="__all__"?!0:te(l)===B),pt=Pt.length?[...Ft,...Pt]:Ft,Tt=ct.filter(l=>B==="__all__"?!0:te(l)===B),ut=U===null&&B==="__all__"&&ct.length?[{...ke(G(o.summary)?o.summary:{}),period:rt},...Tt]:Tt,Bt=B==="__all__"?Xe:Lt.filter(l=>te(l)===B),pn=B==="__all__"?he:He.filter(l=>te(l)===B),Ot=v?pn.filter(l=>me(l,j,i)):[],It=B==="__all__"?Qe:Et.filter(l=>te(l)===B),Dt=g&&U?we(U):en(j,i),un=Math.min(Math.max(Dt+1,1),Math.max(i.length,1)),xn=i.slice(0,Dt),gn=g?It.filter(l=>re(l,i)===C):[],bn=_?It.filter(l=>we(l)===un&&me(l,j,xn)&&re(l,i)!==C):[],At=_?[...gn,...bn]:[],Ce=ln(U&&mt.length?mt:Object.keys(j).length?[]:ct),Be=U?it(U,i):i.filter(l=>j[l]).map(l=>`${l}: ${j[l]}`).join(" \xB7 "),Je=Be?`Segmento \xB7 ${Be}`:"General",$t=B==="__all__"?"":Z.find(l=>l.key===B)?.label??B,et=$t?`${Je} \xB7 ${$t}`:Je,xt=B==="__all__"?!Object.keys(j).length||!!U:!!ae,tt=On(de),hn=tt.Icon,Ht=Qt(de,Ye),fn=Qt(de,jt),[gt,zt]=E.useState("auc");E.useEffect(()=>{const l=dt.find(P=>Ce.some(O=>F(O[P])!==null));l&&!Ce.some(P=>F(P[gt])!==null)&&zt(l)},[Ce,gt]);const Gt=h.length>0||Z.length>0,vn=!1;h.length>6||h.slice(0,4);const wn=E.useMemo(()=>{const l=Pe.trim().toLowerCase();return l?h.filter(P=>P.label.toLowerCase().includes(l)):h},[h,Pe]),Re=i.filter(l=>j[l]).length,Vt=E.useMemo(()=>new Set(Z.map(l=>l.key)),[Z]),Ut=H&&Re>0?le.filter(l=>Vt.has(l.key)):le,Wt=E.useCallback(l=>{const P=we(l),O=i.slice(0,P),W=en(j,i)>=P&&O.every(ne=>j[ne]===se(l[ne])),X=O.every(ne=>!j[ne]||j[ne]===se(l[ne]));return{active:W,compatible:X}},[i,j]),qt=E.useCallback((l,P)=>b.some(O=>se(O[l])===P&&i.every(z=>z===l||!j[z]||se(O[z])===j[z])),[i,b,j]),Kt=E.useCallback((l,P)=>{const O=se(P.segment_value),z={...j,[l]:O},W=j[l]===O,X=b.filter(fe=>me(fe,z,i)),ne=W||b.length===0||X.length>0,Oe=i.filter(fe=>fe!==l&&j[fe]),ze=Oe.length?X.reduce((fe,ve)=>fe+(F(ve.rows)??0),0):F(P.rows),nt=Oe.length&&ne?`${X.length} ${X.length===1?"combinaci\xF3n compatible":"combinaciones compatibles"}`:void 0;return{active:W,compatible:ne,count:ze,detail:nt}},[i,b,j]),yn=Gt?e.jsxs("aside",{className:"min-w-0 rounded-xl border border-brand-300/55 bg-bg-panel p-3 shadow-sm xl:sticky xl:top-3 xl:max-h-[calc(100vh-2rem)] xl:overflow-y-auto xl:[scrollbar-gutter:stable]","data-testid":"backtesting-filter-sidebar","aria-label":r("Filtros del dashboard de backtesting","Backtesting dashboard filters"),children:[e.jsxs("div",{className:"flex items-start gap-2.5 border-b border-line pb-3",children:[e.jsx("div",{className:"flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-brand-300/70 bg-brand-500/10 text-brand-500",children:e.jsx(Nn,{className:"h-4 w-4"})}),e.jsxs("div",{className:"min-w-0 flex-1",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-[0.16em] text-brand-500",children:e.jsx(c,{es:"Filtros",en:"Filters"})}),e.jsx("div",{className:"mt-0.5 text-sm font-semibold text-ink-primary",children:e.jsx(c,{es:"Explorar resultados",en:"Explore results"})}),e.jsx("div",{className:"mt-1 line-clamp-2 text-[10px] leading-4 text-ink-muted",title:et,children:et})]})]}),e.jsxs("button",{type:"button",className:"mt-3 flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-xs font-bold transition "+(Re===0&&B==="__all__"?"border-brand-500 bg-brand-500 text-white shadow-sm":"border-line bg-bg-input text-ink-secondary hover:border-brand-300 hover:text-ink-primary"),onClick:()=>{be(),$e("__all__")},children:[e.jsx("span",{children:e.jsx(c,{es:"Vista general",en:"Overview"})}),Re===0&&B==="__all__"&&e.jsx(De,{className:"h-3.5 w-3.5"})]}),e.jsxs("button",{type:"button",role:"switch","aria-checked":H,"data-testid":"backtesting-compatible-only-toggle",className:"mt-2.5 flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition "+(H?"border-brand-400 bg-brand-500/10":"border-line bg-bg-input/60 hover:border-brand-300"),onClick:()=>w(l=>!l),children:[e.jsxs("span",{className:"min-w-0",children:[e.jsx("span",{className:"block text-xs font-semibold text-ink-primary",children:e.jsx(c,{es:"Solo coincidentes",en:"Matching only"})}),e.jsx("span",{className:"mt-0.5 block text-[9px] leading-3.5 text-ink-muted",children:e.jsx(c,{es:"Oculta opciones fuera del corte activo.",en:"Hides options outside the active slice."})})]}),e.jsx("span",{className:"relative h-5 w-9 shrink-0 rounded-full border transition "+(H?"border-brand-500 bg-brand-500":"border-line bg-bg-panel"),"aria-hidden":"true",children:e.jsx("span",{className:"absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform "+(H?"translate-x-[17px]":"translate-x-0.5")})})]}),e.jsxs("div",{className:"mt-3 space-y-2.5",children:[le.length>0&&e.jsx(Ve,{title:r("Per\xEDodo","Period"),eyebrow:"Tiempo",count:Ut.length,children:e.jsxs("select",{"aria-label":r("Per\xEDodo del reporte","Reporting period"),className:"h-10 w-full rounded-lg border border-line bg-bg-input px-2.5 text-xs font-semibold text-ink-primary outline-none focus:border-brand-400",value:B,onChange:l=>$e(l.target.value||"__all__"),children:[e.jsx("option",{value:"__all__",children:e.jsx(c,{es:"Todos los per\xEDodos",en:"All periods"})}),Ut.map(l=>e.jsx("option",{value:l.key,"data-compatible":Vt.has(l.key)?"true":"false",children:l.label},l.key))]})}),h.length>0&&e.jsxs("section",{className:"rounded-xl border border-line bg-bg-panel/80 p-2.5",children:[e.jsxs("div",{className:"flex items-center justify-between gap-2 px-1",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-[9px] font-bold uppercase tracking-[0.16em] text-ink-muted",children:e.jsx(c,{es:"Poblaci\xF3n",en:"Population"})}),e.jsx("div",{className:"mt-0.5 text-[11px] font-semibold text-ink-primary",children:e.jsx(c,{es:"Segmentos",en:"Segments"})})]}),e.jsxs("span",{className:"rounded-md border border-line bg-bg-input px-1.5 py-0.5 font-mono text-[9px] font-semibold text-ink-muted",children:[Re,"/",i.length]})]}),e.jsx("div",{className:"mt-2",children:e.jsx(Ue,{label:r("Todos los segmentos","All segments"),active:Re===0,onClick:be,optionKey:"__all_segments__"})})]}),!v&&_&&ie.map((l,P)=>{const O=H?l.rows.filter(z=>Wt(z).compatible):l.rows;return e.jsx(Ve,{title:l.column,eyebrow:`Segmento ${P+1}`,count:O.length,children:O.map(z=>{const W=re(z,i),X=Wt(z),ne=we(z),Oe=Nt(z,i).slice(0,Math.max(0,ne-1)).map(ze=>ze.value).join(" \u203A ");return e.jsx(Ue,{label:Fe(z.segment_value),detail:Oe||void 0,count:F(z.rows),active:X.active,compatible:X.compatible,onClick:()=>{if(X.active){be();return}Ze(z)},optionKey:W},W)})},l.column)}),v&&V.map((l,P)=>{const O=H?l.rows.filter(z=>Kt(l.column,z).compatible):l.rows;return e.jsx(Ve,{title:l.column,eyebrow:`Segmento ${P+1}`,count:O.length,children:O.map(z=>{const W=se(z.segment_value),X=Kt(l.column,z);return e.jsx(Ue,{label:Fe(z.segment_value),detail:X.detail,count:X.count,active:X.active,compatible:X.compatible,onClick:()=>Se(l.column,W),optionKey:W},`${l.column}:${W}`)})},l.column)}),D&&Y.map((l,P)=>{const O=j[l.column]??"",z=H?l.options.filter(W=>qt(l.column,W.key)):l.options;return e.jsx(Ve,{title:l.column,eyebrow:`Segmento ${P+1}`,count:z.length,children:z.map(W=>e.jsx(Ue,{label:W.label,count:W.count,active:O===W.key,compatible:qt(l.column,W.key),onClick:()=>{if(O===W.key){be();return}xe(l.column,P,W.key)},optionKey:W.key},W.key))},l.column)}),!_&&!v&&!D&&h.length>0&&e.jsxs(Ve,{title:i[0]??"Segmento",eyebrow:"Segmento",count:h.length,children:[h.length>8&&e.jsxs("label",{className:"mb-2 flex h-9 items-center gap-2 rounded-lg border border-line bg-bg-input px-2.5",children:[e.jsx(nn,{className:"h-3.5 w-3.5 shrink-0 text-ink-muted"}),e.jsx("input",{className:"min-w-0 flex-1 bg-transparent text-xs text-ink-primary outline-none placeholder:text-ink-muted",value:Pe,onChange:l=>Ne(l.target.value),placeholder:r("Buscar...","Search..."),"aria-label":r("Buscar segmento","Search segment")})]}),wn.map(l=>e.jsx(Ue,{label:l.label,count:l.count,active:C===l.key,onClick:()=>{if(C===l.key){be();return}N(l.key),f(wt(l.row,i))},optionKey:l.key},l.key))]})]}),e.jsx("div",{className:"mt-3 rounded-lg border border-line bg-bg-input/60 px-2.5 py-2 text-[9px] leading-4 text-ink-muted",children:H?r("Solo se muestran posibilidades compatibles con el corte activo.","Only possibilities compatible with active cutting are shown."):r("Todas las posibilidades permanecen visibles. Las compatibles conservan contraste y la ruta activa se resalta.","All possibilities remain visible. Compatible ones retain contrast and the active route is highlighted.")})]}):null;return e.jsxs("div",{className:"space-y-4",children:[e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4 shadow-sm",children:[e.jsxs("div",{className:"flex flex-col gap-3 md:flex-row md:items-start md:justify-between",children:[e.jsxs("div",{className:"flex min-w-0 items-start gap-3",children:[e.jsx("div",{className:"flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-brand-300 bg-brand-500/10 text-brand-500",children:e.jsx(an,{className:"h-5 w-5"})}),e.jsxs("div",{className:"min-w-0",children:[e.jsx("div",{className:"text-base font-semibold text-ink-primary",children:e.jsx(c,{es:"Backtesting del modelo",en:"Model backtesting"})}),e.jsxs("label",{className:"mt-2 block max-w-xl",children:[e.jsx("span",{className:"mb-1 block text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"Nombre del reporte",en:"Report name"})}),e.jsx("input",{type:"text",value:m,maxLength:120,"aria-label":r("Nombre del reporte de backtesting","Backtesting report name"),placeholder:r("Ej. Backtesting originaci\xF3n cartera julio","E.g. July portfolio origination backtesting"),className:"h-9 w-full rounded-lg border border-line bg-bg-input px-3 text-sm font-semibold text-ink-primary outline-none transition-colors placeholder:text-ink-muted focus:border-brand-400 focus:ring-2 focus:ring-brand-500/10",onChange:l=>u(l.target.value)}),e.jsx("span",{className:"mt-1 block text-[10px] leading-4 text-ink-muted",children:e.jsx(c,{es:"Se usar\xE1 como t\xEDtulo y para identificar el archivo HTML.",en:"It will be used as a title and to identify the HTML file."})})]}),e.jsxs("div",{className:"mt-1 text-sm text-ink-muted",children:[e.jsx(c,{es:"Vista activa:",en:"Active view:"})," ",e.jsx("span",{className:"font-semibold text-ink-secondary",children:et})]}),e.jsxs("div",{className:`mt-3 inline-flex max-w-full items-start gap-2 rounded-xl border px-3 py-2 text-xs ${tt.className}`,children:[e.jsx(hn,{className:"mt-0.5 h-4 w-4 shrink-0"}),e.jsxs("span",{children:[e.jsx("span",{className:"font-semibold",children:tt.label}),e.jsx("span",{className:"ml-1 opacity-80",children:tt.detail})]})]})]})]}),e.jsxs("button",{type:"button",className:"inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg border border-brand-300 bg-brand-500/10 px-3 text-xs font-bold text-brand-600 shadow-sm transition-colors hover:border-brand-500 hover:bg-brand-500 hover:text-white dark:border-brand-500/40 dark:text-brand-300",onClick:()=>Jn(o,m),children:[e.jsx(Ke,{className:"h-4 w-4"}),e.jsx(c,{es:"Descargar HTML",en:"Download HTML"})]})]}),vn,!xt&&e.jsx("div",{className:"mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100",children:e.jsx(c,{es:"No hay m\xE9tricas calculadas para el corte seleccionado. Dagflow no reemplazar\xE1 este resultado con el agregado general.",en:"There are no metrics calculated for the selected slice. Dagflow will not replace this result with the general aggregate."})}),xt&&Ht.length>0&&e.jsx("div",{className:"mt-4 grid gap-3 md:grid-cols-3",children:Ht.map(l=>e.jsx(tn,{metricKey:l,value:de[l],prominent:!0},l))})]}),e.jsxs("div",{className:`grid items-start gap-4 ${Gt?"xl:grid-cols-[minmax(0,1fr)_280px] 2xl:grid-cols-[minmax(0,1fr)_300px]":""}`,"data-testid":"backtesting-dashboard-layout",children:[e.jsxs("div",{className:"min-w-0 space-y-4",children:[xt&&e.jsxs("div",{className:"grid gap-4 xl:grid-cols-[1fr_1.08fr]",children:[e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsx("div",{className:"flex items-center justify-between gap-3",children:e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(c,{es:"Indicadores operativos",en:"Operational indicators"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(c,{es:"M\xE9tricas del corte seleccionado para tomar acci\xF3n.",en:"Metrics of the selected cut to take action."})})]})}),e.jsx("div",{className:"mt-3 grid grid-cols-2 gap-2",children:fn.map(l=>e.jsx(tn,{metricKey:l,value:de[l]},l))})]}),Te&&e.jsx(Wn,{confusion:Te,scopeLabel:et})]}),Ce.length>0&&e.jsx(aa,{rows:Ce,metricKey:gt,onMetricKeyChange:zt,scopeLabel:Je,activePeriodKey:B==="__all__"?void 0:B}),Ce.length>0&&e.jsx(sa,{rows:Ce,scopeLabel:Je,activePeriodKey:B==="__all__"?void 0:B}),v&&Re>0&&Ot.length>0&&e.jsx(Ge,{title:B==="__all__"?"Combinaciones del corte activo":r("Combinaciones del corte por per\xEDodo","Cut combinations per period"),subtitle:r("Muestra las combinaciones completas que sustentan el agregado seleccionado, sin duplicar valores en los filtros.","Shows the complete combinations that support the selected aggregate, without duplicating values \u200B\u200Bin the filters."),rows:Ot,segmentColumns:i,sort:n,onSort:a,maxHeightClass:"max-h-96"}),!v&&_&&At.length>0&&e.jsx(Ge,{title:B==="__all__"?"Cascada de segmentos":r("Cascada de segmentos por per\xEDodo","Segment Cascade by Period"),subtitle:U?r("Muestra el corte agregado seleccionado y el siguiente nivel disponible dentro de esa poblaci\xF3n.","Shows the selected aggregate cutoff and the next available level within that population."):r("Muestra el primer nivel de segmentos; al elegir uno, la tabla se acota al siguiente nivel.","Shows the first level of segments; Choosing one narrows the table to the next level."),rows:At,segmentColumns:i,sort:n,onSort:a,maxHeightClass:"max-h-80"}),v&&Re===0&&Bt.length>0&&e.jsx(Ge,{title:B==="__all__"?r("Desagregaci\xF3n por segmento","Disaggregation by segment"):r("Desagregaci\xF3n por segmento y per\xEDodo","Disaggregation by segment and period"),subtitle:B==="__all__"?r("Cada bloque muestra el desempe\xF1o marginal de una columna de segmento, sin mezclar combinaciones.","Each block shows the marginal performance of a segment column, without mixing combinations."):r("Corte marginal para el per\xEDodo seleccionado.","Marginal cut for the selected period."),rows:Bt,segmentColumns:i,sort:n,onSort:a,maxHeightClass:"max-h-80"}),!_&&!v&&pt.length>0?e.jsx(Ge,{title:He.length?B==="__all__"?U?r(`Comparativo general y por per\xEDodo \xB7 ${Be}`,`General comparison and by period \xB7 ${Be}`):L?"Combinaciones completas":r("Comparativo general, per\xEDodo y segmento","General comparison, period and segment"):U?r(`Comparativo por per\xEDodo \xB7 ${Be}`,`Comparison by period \xB7 ${Be}`):L?r("Combinaciones completas por per\xEDodo","Complete combinations per period"):r("Comparativo por per\xEDodo y segmento","Comparison by period and segment"):"Comparativo por segmento",subtitle:He.length?B==="__all__"?L&&U===null?r("Cruce completo de todas las columnas de segmento, separado de la lectura marginal.","Complete crossover of all segment columns, separate from the marginal reading."):r("General resume todos los per\xEDodos; los dem\xE1s cortes muestran el detalle temporal.","General summarizes all periods; The other cuts show the temporal detail."):r("Detalle del per\xEDodo seleccionado por segmento.","Detail of the selected period by segment."):r("General resume todos los per\xEDodos por segmento.","General summarizes all periods by segment."),rows:pt,segmentColumns:i,sort:n,onSort:a,maxHeightClass:"max-h-96"}):!_&&!v&&U===null&&he.length>0?e.jsx(Ge,{title:r("Comparativo por segmento","Comparison by segment"),rows:he,segmentColumns:i,sort:n,onSort:a,maxHeightClass:"max-h-80"}):null,!_&&!v&&U===null&&!pt.length&&ut.length>0&&e.jsx(kt,{title:B==="__all__"?r("M\xE9tricas generales y por per\xEDodo","General and period metrics"):r("M\xE9tricas por per\xEDodo","Metrics by period"),columns:Tn(ut),rows:ut,sort:n,onSort:a,maxHeightClass:"max-h-80"})]}),yn]})]})}function I(t){const n=F(t);return n===null?0:Math.max(0,Math.round(n))}function oe(t){return typeof t!="number"||!Number.isFinite(t)?"0.00%":`${(t*100).toFixed(2)}%`}function pe(t){return Array.isArray(t)?ye(t):[]}function Q({label:t,value:n,hint:a,tone:s="neutral"}){const r=s==="good"?"border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10":s==="warn"?"border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10":s==="bad"?"border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10":s==="brand"?"border-brand-300 bg-brand-500/10":"border-line bg-bg-hover/25";return e.jsxs("div",{className:`rounded-xl border px-4 py-3 ${r}`,children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:t}),e.jsx("div",{className:"mt-2 font-mono text-2xl font-semibold text-ink-primary",children:n}),a&&e.jsx("div",{className:"mt-1 text-xs leading-5 text-ink-secondary",children:a})]})}function lt(t){return R(t.period??t.fecha??t.date??t.group)||"Base completa"}function at({rows:t,metric:n,title:a,format:s="number",tone:r="brand"}){const o=t.map(h=>({row:h,value:F(h[n])})).filter(h=>h.value!==null),d=h=>s==="percent"?oe(h):s==="psi"?ee(h):Math.round(h).toLocaleString(),m={brand:"#2563eb",warn:"#d97706",bad:"#dc2626",good:"#059669"};if(!o.length)return null;const u=Math.max(420,o.length*84),b=210,p={top:28,right:24,bottom:58,left:64},y=o.map(h=>h.value),k=Math.max(...y,s==="percent"?.01:1),S=Math.min(...y,0),M=Math.max(1e-4,k-S),x=o.map((h,C)=>{const N=p.left+(o.length===1?(u-p.left-p.right)/2:C/Math.max(1,o.length-1)*(u-p.left-p.right)),j=p.top+(1-(h.value-S)/M)*(b-p.top-p.bottom);return{...h,x:N,y:j}}),i=x.map((h,C)=>`${C===0?"M":"L"} ${h.x.toFixed(1)} ${h.y.toFixed(1)}`).join(" "),_=`${i} L ${x[x.length-1].x.toFixed(1)} ${b-p.bottom} L ${x[0].x.toFixed(1)} ${b-p.bottom} Z`,v=[k,S+M/2,S],T=m[r];return e.jsxs("div",{className:"min-w-0 rounded-xl border border-line bg-bg-panel p-3",children:[e.jsxs("div",{className:"flex items-start justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-bold text-ink-primary",children:a}),e.jsxs("div",{className:"mt-0.5 text-xs text-ink-muted",children:[e.jsx(c,{es:"\xDAltimo corte:",en:"Last cut:"})," ",e.jsx("span",{className:"font-mono font-semibold text-ink-secondary",children:d(x[x.length-1].value)})]})]}),e.jsx("span",{className:"rounded-md border border-line bg-bg-input px-2 py-1 text-[10px] font-bold uppercase text-ink-muted",children:n.replace(/_/g," ")})]}),e.jsx("div",{className:"mt-3 overflow-x-auto",children:e.jsxs("svg",{viewBox:`0 0 ${u} ${b}`,width:u,height:b,className:"max-w-none",children:[e.jsx("path",{d:_,fill:T,opacity:"0.1"}),v.map(h=>{const C=p.top+(1-(h-S)/M)*(b-p.top-p.bottom);return e.jsxs("g",{children:[e.jsx("line",{x1:p.left,x2:u-p.right,y1:C,y2:C,stroke:"#cbd5e1",strokeDasharray:"4 7",opacity:"0.6"}),e.jsx("text",{x:p.left-10,y:C+4,textAnchor:"end",className:"fill-ink-muted text-[10px] font-bold",children:d(h)})]},h)}),e.jsx("path",{d:i,fill:"none",stroke:T,strokeWidth:3.5,strokeLinecap:"round",strokeLinejoin:"round"}),x.map((h,C)=>e.jsxs("g",{children:[e.jsx("circle",{cx:h.x,cy:h.y,r:4.5,fill:T,stroke:"white",strokeWidth:2}),e.jsx("text",{x:h.x,y:b-p.bottom+24,transform:`rotate(-28 ${h.x} ${b-p.bottom+24})`,textAnchor:"end",className:"fill-ink-muted text-[10px] font-bold",children:lt(h.row)})]},`${lt(h.row)}-${C}`))]})})]})}function ra({rows:t}){const n=t.some(a=>F(a.psi_max)!==null||R(a.psi_worst_column));return e.jsx("div",{className:"overflow-auto rounded-lg border border-line",children:e.jsxs("table",{className:"min-w-full text-left text-xs",children:[e.jsx("thead",{className:"bg-bg-hover/60 text-[10px] uppercase tracking-wider text-ink-muted",children:e.jsxs("tr",{children:[e.jsx("th",{className:"px-3 py-2",children:e.jsx(c,{es:"Fecha",en:"Date"})}),e.jsx("th",{className:"px-3 py-2",children:e.jsx(c,{es:"Filas",en:"Rows"})}),e.jsx("th",{className:"px-3 py-2",children:e.jsx(c,{es:"Faltantes",en:"Missing"})}),e.jsx("th",{className:"px-3 py-2",children:e.jsx(c,{es:"% faltantes",en:"% missing"})}),e.jsx("th",{className:"px-3 py-2",children:e.jsx(c,{es:"Duplicados",en:"Duplicates"})}),e.jsx("th",{className:"px-3 py-2",children:e.jsx(c,{es:"% duplicados",en:"% duplicates"})}),n&&e.jsx("th",{className:"px-3 py-2",children:e.jsx(c,{es:"PSI m\xE1ximo",en:"maximum PSI"})}),n&&e.jsx("th",{className:"px-3 py-2",children:e.jsx(c,{es:"Mayor PSI",en:"Higher PSI"})})]})}),e.jsx("tbody",{className:"divide-y divide-line bg-bg-input/40",children:t.slice(0,40).map((a,s)=>e.jsxs("tr",{children:[e.jsx("td",{className:"px-3 py-2 font-mono font-semibold text-ink-primary",children:lt(a)}),e.jsx("td",{className:"px-3 py-2 text-ink-secondary",children:I(a.rows).toLocaleString()}),e.jsx("td",{className:"px-3 py-2 text-ink-secondary",children:I(a.missing_cells).toLocaleString()}),e.jsx("td",{className:"px-3 py-2 text-ink-secondary",children:oe(F(a.missing_pct)??0)}),e.jsx("td",{className:"px-3 py-2 text-ink-secondary",children:I(a.duplicate_rows).toLocaleString()}),e.jsx("td",{className:"px-3 py-2 text-ink-secondary",children:oe(F(a.duplicate_pct)??0)}),n&&e.jsx("td",{className:"px-3 py-2 text-ink-secondary",children:F(a.psi_max)===null?"N/A":ee(a.psi_max)}),n&&e.jsx("td",{className:"px-3 py-2 font-mono text-ink-secondary",children:R(a.psi_worst_column)||"N/A"})]},`${lt(a)}-${s}`))})]})})}function ia({row:t,totalRows:n}){const a=R(t.column)||"columna",s=R(t.dtype)||"Unknown",r=I(t.missing),o=F(t.missing_pct)??(n?r/n:0),d=I(t.n_unique),m=n?Math.min(1,d/n):0,u=o>=.2?"border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10":o>0?"border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10":"border-line bg-bg-panel";return e.jsxs("div",{className:`rounded-xl border p-3 ${u}`,children:[e.jsxs("div",{className:"flex min-w-0 items-start justify-between gap-3",children:[e.jsxs("div",{className:"min-w-0",children:[e.jsx("div",{className:"truncate font-mono text-sm font-semibold text-ink-primary",title:a,children:a}),e.jsx("div",{className:"mt-1 inline-flex rounded-md border border-line bg-bg-input px-2 py-0.5 font-mono text-[10px] font-semibold text-ink-muted",children:s})]}),e.jsxs("span",{className:"rounded-md border border-line bg-bg-input px-2 py-1 font-mono text-xs font-semibold text-ink-secondary",children:[d.toLocaleString()," ",e.jsx(c,{es:"\xFAnicos",en:"unique"})]})]}),e.jsxs("div",{className:"mt-3 space-y-2",children:[e.jsxs("div",{children:[e.jsxs("div",{className:"flex items-center justify-between gap-2 text-[11px] font-semibold text-ink-secondary",children:[e.jsx("span",{children:e.jsx(c,{es:"Faltantes",en:"Missing"})}),e.jsxs("span",{className:"font-mono",children:[r.toLocaleString()," \xB7 ",oe(o)]})]}),e.jsx("div",{className:"mt-1 h-2 overflow-hidden rounded-full bg-bg-input",children:e.jsx("div",{className:"h-full rounded-full bg-rose-400",style:{width:qe(o)}})})]}),e.jsxs("div",{children:[e.jsxs("div",{className:"flex items-center justify-between gap-2 text-[11px] font-semibold text-ink-secondary",children:[e.jsx("span",{children:e.jsx(c,{es:"Cardinalidad",en:"Cardinality"})}),e.jsx("span",{className:"font-mono",children:oe(m)})]}),e.jsx("div",{className:"mt-1 h-2 overflow-hidden rounded-full bg-bg-input",children:e.jsx("div",{className:"h-full rounded-full bg-brand-500",style:{width:qe(m)}})})]})]})]})}function la({report:t}){const n=ue(),a=G(t.summary)?t.summary:{},s=pe(t.profile_columns),r=s.length?s:pe(t.missing_by_column),o=I(a.rows),d=I(a.columns)||s.length,m=I(a.missing_cells),u=I(a.duplicate_rows),b=o*d,p=b?m/b:0,y=o?u/o:0,k=I(a.columns_with_missing),S=r.length?r.filter(j=>I(j.missing)>0).length:k,M=[...r].sort((j,f)=>I(f.missing)-I(j.missing))[0],x=pe(t.quality_trend),i=G(t.psi)?t.psi:null,_=i&&G(i.summary)?i.summary:{},v=R(_.mode)==="not_applicable_without_analysis_date",T=F(_.max_psi),h=I(_.alert_columns),C=s.length>0&&!i,N=m===0&&u===0;return e.jsxs("div",{className:"space-y-4",children:[e.jsx("div",{className:"rounded-2xl border p-4 "+(N?"border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10":"border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10"),children:e.jsxs("div",{className:"flex flex-wrap items-start justify-between gap-3",children:[e.jsxs("div",{className:"flex items-start gap-3",children:[e.jsx("div",{className:"rounded-xl border border-current/20 bg-white/50 p-2 dark:bg-white/10",children:N?e.jsx(De,{className:"h-5 w-5 text-emerald-600 dark:text-emerald-200"}):e.jsx(We,{className:"h-5 w-5 text-amber-700 dark:text-amber-200"})}),e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-bold text-ink-primary",children:N?n("Dataset sin alertas visibles","Dataset without visible alerts"):n("Perfil de calidad con puntos de revisi\xF3n","Quality profile with review points")}),e.jsx("p",{className:"mt-1 max-w-3xl text-xs leading-5 text-ink-secondary",children:N?n("No se detectaron celdas faltantes ni filas duplicadas en este reporte.","No missing cells or duplicate rows were detected in this report."):n("Revisa las columnas con faltantes y las filas duplicadas antes de usar este dataset en nodos posteriores.","Check for missing columns and duplicate rows before using this dataset in subsequent nodes.")})]})]}),e.jsxs("div",{className:"flex shrink-0 flex-col items-stretch gap-2 sm:items-end",children:[e.jsx("span",{className:"rounded-lg border border-current/20 bg-white/50 px-3 py-1 text-xs font-bold text-ink-secondary dark:bg-white/10",children:e.jsx(c,{es:"Calidad de datos",en:"Data quality"})}),e.jsxs("button",{type:"button",className:"inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-brand-300 bg-white/60 px-3 text-xs font-black text-brand-700 shadow-sm transition hover:border-brand-500 hover:bg-brand-500 hover:text-white dark:border-brand-500/40 dark:bg-white/10 dark:text-brand-100",onClick:()=>Ct(t,"quality"),children:[e.jsx(Ke,{className:"h-4 w-4"}),e.jsx(c,{es:"Descargar HTML",en:"Download HTML"})]})]})]})}),e.jsxs("div",{className:"grid grid-cols-1 gap-3 md:grid-cols-4",children:[e.jsx(Q,{label:n("Filas","Rows"),value:o.toLocaleString(),hint:`${d.toLocaleString()} columnas analizadas`,tone:"brand"}),e.jsx(Q,{label:n("Faltantes","Missing"),value:m.toLocaleString(),hint:`${oe(p)} de celdas`,tone:m?"warn":"good"}),e.jsx(Q,{label:n("Columnas con nulos","Columns with nulls"),value:`${S}/${d||s.length}`,hint:M?`Mayor: ${R(M.column)}`:"Sin columnas cr\xEDticas",tone:S?"warn":"good"}),e.jsx(Q,{label:n("Duplicados","Duplicates"),value:u.toLocaleString(),hint:`${oe(y)} de filas`,tone:u?"bad":"good"})]}),(x.length>0||i)&&e.jsxs("div",{className:"grid grid-cols-1 gap-3 md:grid-cols-3",children:[x.length>0&&e.jsx(Q,{label:n("Cortes analizados","Cutoffs analyzed"),value:x.length.toLocaleString(),hint:n("Tendencia por fecha de an\xE1lisis","Trend by analysis date"),tone:"brand"}),i&&e.jsxs(e.Fragment,{children:[e.jsx(Q,{label:n("PSI m\xE1ximo","maximum PSI"),value:ee(T),hint:R(_.worst_column)||"Variable m\xE1s inestable",tone:J(T)==="alert"?"bad":J(T)==="watch"?"warn":"good"}),e.jsx(Q,{label:n("Variables en alerta PSI","Variables in PSI alert"),value:h.toLocaleString(),hint:"PSI >= 0.25",tone:h?"bad":"good"})]})]}),x.length>0&&e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"flex flex-wrap items-center justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(c,{es:"Resumen por fecha de an\xE1lisis",en:"Summary by analysis date"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(c,{es:"Cada fila refleja las m\xE9tricas calculadas para ese corte. Si no configuraste fecha, Dagflow resume la base completa.",en:"Each row reflects the metrics calculated for that slice. If you didn't set a date, Dagflow summarizes the entire database."})})]}),e.jsxs("span",{className:"rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary",children:[x.length," ",e.jsx(c,{es:"corte(s)",en:"courteous)"})]})]}),x.length>1&&e.jsxs("div",{className:"mt-4 grid grid-cols-1 gap-3 xl:grid-cols-2",children:[e.jsx(at,{rows:x,metric:"rows",title:n("Volumen en el tiempo","Volume over time"),tone:"brand"}),e.jsx(at,{rows:x,metric:"missing_pct",title:n("Tasa de faltantes","Missing rate"),format:"percent",tone:"warn"}),e.jsx(at,{rows:x,metric:"duplicate_pct",title:n("Tasa de duplicados","Duplicate rate"),format:"percent",tone:"bad"}),x.some(j=>F(j.psi_max)!==null)&&e.jsx(at,{rows:x,metric:"psi_max",title:n("PSI m\xE1ximo por corte","Maximum PSI by cutoff"),format:"psi",tone:"bad"})]}),e.jsx("div",{className:"mt-4",children:e.jsx(ra,{rows:x})})]}),v&&e.jsxs("div",{className:"rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100",children:[e.jsx("div",{className:"font-bold",children:e.jsx(c,{es:"PSI omitido en este reporte",en:"PSI omitted from this report"})}),e.jsx("div",{className:"mt-1 text-xs leading-5",children:e.jsx(c,{es:"PSI necesita una fecha de an\xE1lisis para comparar periodos. El resto de m\xE9tricas se calcul\xF3 sobre toda la base.",en:"PSI needs an analysis date to compare periods. The rest of the metrics were calculated on the entire basis."})})]}),i&&!v&&e.jsx(mn,{report:i}),C&&e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"flex flex-wrap items-center justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(c,{es:"Perfil visual por columna",en:"Visual profile by column"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(c,{es:"Faltantes y cardinalidad por variable, priorizado para lectura r\xE1pida.",en:"Missing and cardinality by variable, prioritized for quick reading."})})]}),e.jsxs("span",{className:"rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary",children:[s.length," ",e.jsx(c,{es:"columnas",en:"columns"})]})]}),e.jsx("div",{className:"mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2",children:s.slice().sort((j,f)=>I(f.missing)-I(j.missing)||R(j.column).localeCompare(R(f.column))).slice(0,12).map((j,f)=>e.jsx(ia,{row:j,totalRows:o},`${R(j.column)}-${f}`))})]})]})}function da({report:t}){const n=ue(),a=G(t.summary)?t.summary:{},s=pe(t.columns),r=I(a.rows),o=I(a.columns_with_missing),d=s.slice().sort((b,p)=>I(p.missing)-I(b.missing)||R(b.column).localeCompare(R(p.column))),m=d[0]?I(d[0].missing):0,u=d[0]?F(d[0].missing_pct)??0:0;return e.jsxs("div",{className:"space-y-4",children:[e.jsx("div",{className:"rounded-2xl border p-4 "+(o?"border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10":"border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10"),children:e.jsxs("div",{className:"flex flex-wrap items-start justify-between gap-3",children:[e.jsxs("div",{className:"flex items-start gap-3",children:[e.jsx("div",{className:"rounded-xl border border-current/20 bg-white/50 p-2 dark:bg-white/10",children:o?e.jsx(We,{className:"h-5 w-5 text-amber-700 dark:text-amber-200"}):e.jsx(De,{className:"h-5 w-5 text-emerald-600 dark:text-emerald-200"})}),e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-bold text-ink-primary",children:o?"Faltantes detectados":n("Sin faltantes visibles","No visible missing")}),e.jsx("p",{className:"mt-1 max-w-3xl text-xs leading-5 text-ink-secondary",children:o?n("Prioriza las columnas con mayor concentraci\xF3n de nulos antes de entrenar, puntuar o publicar este dataset.","Prioritize columns with the highest concentration of nulls before training, scoring, or publishing this dataset."):n("El reporte no encontr\xF3 valores nulos en las columnas evaluadas.","The report did not find null values \u200B\u200Bin the evaluated columns.")})]})]}),e.jsxs("button",{type:"button",className:"inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-brand-300 bg-white/60 px-3 text-xs font-black text-brand-700 shadow-sm transition hover:border-brand-500 hover:bg-brand-500 hover:text-white dark:border-brand-500/40 dark:bg-white/10 dark:text-brand-100",onClick:()=>Ct(t,"missing"),children:[e.jsx(Ke,{className:"h-4 w-4"}),e.jsx(c,{es:"Descargar HTML",en:"Download HTML"})]})]})}),e.jsxs("div",{className:"grid grid-cols-1 gap-3 md:grid-cols-3",children:[e.jsx(Q,{label:n("Filas evaluadas","Evaluated rows"),value:r.toLocaleString(),hint:"Base del c\xE1lculo de faltantes",tone:"brand"}),e.jsx(Q,{label:n("Columnas con faltantes","Columns with missing"),value:`${o}/${s.length}`,hint:o?"Requieren limpieza o imputaci\xF3n":"Sin faltantes detectados",tone:o?"warn":"good"}),e.jsx(Q,{label:n("Mayor concentraci\xF3n","Greater concentration"),value:oe(u),hint:d[0]?`${R(d[0].column)} \xB7 ${m.toLocaleString()} nulos`:"Sin columnas cr\xEDticas",tone:m?"bad":"good"})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"flex flex-wrap items-center justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(c,{es:"Mapa visual de faltantes",en:"Visual map of missing items"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(c,{es:"Las columnas m\xE1s cr\xEDticas aparecen primero.",en:"The most critical columns appear first."})})]}),e.jsxs("span",{className:"rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary",children:[s.length," ",e.jsx(c,{es:"columnas",en:"columns"})]})]}),d.length===0?e.jsx("div",{className:"mt-4 rounded-lg border border-dashed border-line px-4 py-8 text-center text-sm text-ink-muted",children:e.jsx(c,{es:"No hay columnas para mostrar.",en:"There are no columns to display."})}):e.jsx("div",{className:"mt-4 space-y-2",children:d.slice(0,18).map((b,p)=>{const y=R(b.column)||`columna ${p+1}`,k=I(b.missing),S=F(b.missing_pct)??(r?k/r:0),M=S>=.2?"bg-rose-500":S>0?"bg-amber-500":"bg-emerald-500";return e.jsxs("div",{className:"grid grid-cols-[minmax(130px,0.8fr)_minmax(160px,1.4fr)_92px] items-center gap-3 rounded-lg border border-line bg-bg-hover/20 px-3 py-2",children:[e.jsx("div",{className:"min-w-0 truncate font-mono text-xs font-semibold text-ink-primary",title:y,children:y}),e.jsx("div",{className:"h-2 overflow-hidden rounded-full bg-bg-input",children:e.jsx("div",{className:`h-full rounded-full ${M}`,style:{width:qe(S)}})}),e.jsxs("div",{className:"text-right font-mono text-xs text-ink-secondary",children:[k.toLocaleString()," \xB7 ",oe(S)]})]},`${y}-${p}`)})})]})]})}function ca({report:t}){const n=ue(),a=G(t.summary)?t.summary:{},s=I(a.rows),r=I(a.duplicate_rows),o=s?r/s:0,d=Array.isArray(a.subset)?a.subset.map(b=>R(b)).filter(Boolean):[],m=r===0?"good":o>=.05?"bad":"warn",u=r===0?"No se detectaron duplicados":o>=.05?"Duplicados relevantes detectados":"Duplicados bajos, revisar criterio";return e.jsx("div",{className:"space-y-4",children:e.jsxs("div",{className:"rounded-2xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"mb-4 flex flex-wrap items-start justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-bold text-ink-primary",children:e.jsx(c,{es:"Diagn\xF3stico de duplicados",en:"Duplicate diagnosis"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(c,{es:"Volumen, proporci\xF3n y criterio usado para marcar filas repetidas.",en:"Volume, proportion and criteria used to mark repeated rows."})})]}),e.jsxs("button",{type:"button",className:"inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-brand-300 bg-brand-500/10 px-3 text-xs font-black text-brand-700 shadow-sm transition hover:border-brand-500 hover:bg-brand-500 hover:text-white dark:border-brand-500/40 dark:text-brand-100",onClick:()=>Ct(t,"duplicates"),children:[e.jsx(Ke,{className:"h-4 w-4"}),e.jsx(c,{es:"Descargar HTML",en:"Download HTML"})]})]}),e.jsxs("div",{className:"grid grid-cols-1 gap-4 lg:grid-cols-[260px_1fr]",children:[e.jsxs("div",{className:"flex flex-col items-center justify-center rounded-xl border border-line bg-bg-hover/20 p-4 text-center",children:[e.jsxs("div",{className:"relative h-40 w-40 rounded-full border-[14px] border-bg-input",children:[e.jsx("div",{className:"absolute inset-[-14px] rounded-full border-[14px] "+(m==="good"?"border-emerald-400":m==="bad"?"border-rose-400":"border-amber-400"),style:{clipPath:`inset(${100-Math.max(2,Math.min(100,o*100))}% 0 0 0)`}}),e.jsxs("div",{className:"absolute inset-0 flex flex-col items-center justify-center",children:[e.jsx("div",{className:"font-mono text-3xl font-semibold text-ink-primary",children:oe(o)}),e.jsx("div",{className:"mt-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"duplicado",en:"duplicate"})})]})]}),e.jsx("div",{className:"mt-4 text-sm font-semibold text-ink-primary",children:u})]}),e.jsxs("div",{className:"space-y-3",children:[e.jsxs("div",{className:"grid grid-cols-1 gap-3 md:grid-cols-3",children:[e.jsx(Q,{label:n("Filas","Rows"),value:s.toLocaleString(),hint:"Total analizado",tone:"brand"}),e.jsx(Q,{label:n("Duplicadas","Duplicates"),value:r.toLocaleString(),hint:"Filas marcadas como duplicadas",tone:m}),e.jsx(Q,{label:n("Llave usada","Key used"),value:d.length?`${d.length}`:"Fila completa",hint:d.length?d.slice(0,3).join(", ")+(d.length>3?` +${d.length-3}`:""):"Sin subset custom",tone:"neutral"})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"Criterio de duplicado",en:"Duplicate criterion"})}),e.jsx("div",{className:"mt-2 flex flex-wrap gap-2",children:d.length?d.map(b=>e.jsx("span",{className:"rounded-full border border-brand-300/50 bg-brand-500/10 px-2.5 py-1 font-mono text-xs font-semibold text-brand-700 dark:text-brand-100",children:b},b)):e.jsx("span",{className:"rounded-full border border-line bg-bg-input px-2.5 py-1 text-xs font-semibold text-ink-secondary",children:e.jsx(c,{es:"Toda la fila",en:"the whole row"})})}),e.jsx("p",{className:"mt-3 text-xs leading-5 text-ink-secondary",children:r===0?n("El criterio actual no encontr\xF3 duplicados. Este resultado es apto para continuar, salvo que necesites una llave de negocio m\xE1s estricta.","The current criteria found no duplicates. This result is suitable to continue, unless you need a stricter business key."):n("Si estos duplicados son inesperados, ajusta la llave o agrega un nodo Drop Duplicates antes de continuar el flujo.","If these duplicates are unexpected, adjust the key or add a Drop Duplicates node before continuing the flow.")})]})]})]})]})})}function ce(t,n="psi"){return Math.max(0,F(t[n])??0)}function ee(t){const n=F(t);return n===null?"0.0000":n>=10?n.toFixed(2):n>=1?n.toFixed(3):n.toFixed(4)}function J(t){const n=F(t)??0;return n>=.25?"alert":n>=.1?"watch":"stable"}function Rt(t){return t==="alert"?"Alerta":t==="watch"?"Revisar":"Estable"}function ma(t){return t==="alert"?"Cambio fuerte de distribuci\xF3n. Prioriza estas variables antes de continuar.":t==="watch"?"Movimiento moderado. Conviene revisar tendencia y negocio.":"Distribuci\xF3n dentro del rango esperado."}function st(t){return t==="alert"?"border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-100":t==="watch"?"border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100":"border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100"}function pa(t){return t==="alert"?"bg-rose-500":t==="watch"?"bg-amber-500":"bg-emerald-500"}function Ie(t){return R(t)||"Sin periodo"}function ua(t,n,a,s){const r=new Map;return n.length?n.forEach(o=>{const d=Ie(o.period??o.actual_period),m=Ie(o.expected_period??o.reference_period);pe(o.columns).forEach(u=>{const b=R(u.column);if(!b)return;const p=r.get(b)??[];p.push({period:d,reference:m,value:ce(u)}),r.set(b,p)})}):t.forEach(o=>{const d=R(o.column);d&&r.set(d,[{period:a,reference:s,value:ce(o)}])}),Array.from(r.entries()).map(([o,d])=>{const m=d.length?d:[{period:a,reference:s,value:0}],u=m[m.length-1],b=m.reduce((y,k)=>k.value>y.value?k:y,m[0]),p=m.reduce((y,k)=>y+k.value,0)/m.length;return{column:o,latest:u.value,latestPeriod:u.period,peak:b.value,peakPeriod:b.period,average:p,points:m}}).sort((o,d)=>d.peak-o.peak||d.latest-o.latest||o.column.localeCompare(d.column))}function xa(t){return t==="alert"?"border-rose-200 bg-rose-500 text-white shadow-sm shadow-rose-500/15":t==="watch"?"border-amber-200 bg-amber-400 text-amber-950 shadow-sm shadow-amber-500/15":"border-emerald-200 bg-emerald-500 text-white shadow-sm shadow-emerald-500/15"}function ga({points:t}){const s=Math.max(.3,...t.map(m=>m.value)),r=m=>t.length===1?112/2:m/(t.length-1)*104+4,o=m=>4+(1-Math.min(1,m/s))*26,d=t.map((m,u)=>`${u===0?"M":"L"} ${r(u)} ${o(m.value)}`).join(" ");return e.jsxs("svg",{viewBox:"0 0 112 34",className:"h-9 w-28","aria-hidden":"true",children:[e.jsx("path",{d,fill:"none",stroke:"#2563eb",strokeWidth:"3",strokeLinecap:"round",strokeLinejoin:"round"}),t.map((m,u)=>{const b=J(m.value),p=b==="alert"?"#f43f5e":b==="watch"?"#f59e0b":"#10b981";return e.jsx("circle",{cx:r(u),cy:o(m.value),r:"3.5",fill:p,stroke:"white",strokeWidth:"1.5"},`${m.period}-${u}`)})]})}function ba({trend:t}){const n=ue();if(!t||t.points.length===0)return e.jsx("div",{className:"flex min-h-[250px] items-center justify-center rounded-xl border border-dashed border-line bg-bg-hover/20 px-4 text-center text-sm text-ink-muted",children:e.jsx(c,{es:"Ejecuta el PSI con columna de periodo para ver la evoluci\xF3n por variable.",en:"Run the PSI with period column to see the evolution by variable."})});const a=t.points,s=760,r=260,o={top:28,right:34,bottom:52,left:76},d=s-o.left-o.right,m=r-o.top-o.bottom,u=Math.max(.3,t.peak)*1.1,b=x=>o.left+(a.length===1?d/2:x/(a.length-1)*d),p=x=>o.top+(1-Math.min(1,x/u))*m,y=a.map((x,i)=>`${i===0?"M":"L"} ${b(i)} ${p(x.value)}`).join(" "),k=[.1,.25].filter(x=>x<u),S=u<=2,M=[0,u].filter((x,i,_)=>i===0||Math.abs(x-_[i-1])>.02);return e.jsx("div",{className:"rounded-xl border border-line bg-bg-panel p-3",children:e.jsxs("svg",{viewBox:`0 0 ${s} ${r}`,className:"h-72 w-full overflow-visible",role:"img","aria-label":`Tendencia PSI de ${t.column}`,children:[e.jsx("rect",{x:"0",y:"0",width:s,height:r,rx:"16",className:"fill-bg-hover/20"}),k.map(x=>{const i=p(x),_=x>=.25?"#f43f5e":"#f59e0b";return e.jsxs("g",{children:[e.jsx("line",{x1:o.left,x2:s-o.right,y1:i,y2:i,stroke:_,strokeDasharray:"5 8",opacity:"0.3"}),S&&e.jsx("text",{x:s-o.right+8,y:i+4,className:"fill-ink-muted text-[10px] font-bold",children:x>=.25?"alerta":n("revisar","review")})]},`threshold-${x}`)}),M.map(x=>{const i=p(x);return e.jsxs("g",{children:[e.jsx("line",{x1:o.left,x2:s-o.right,y1:i,y2:i,stroke:"#cbd5e1",strokeDasharray:x===0?"0":"5 8",opacity:"0.55"}),e.jsx("text",{x:o.left-12,y:i+4,textAnchor:"end",className:"fill-ink-muted text-[11px] font-bold",children:ee(x)})]},`tick-${x}`)}),a.length>1&&e.jsx("path",{d:y,fill:"none",stroke:"#2563eb",strokeWidth:"4",strokeLinecap:"round",strokeLinejoin:"round"}),a.map((x,i)=>{const _=b(i),v=p(x.value),T=J(x.value),h=T==="alert"?"#f43f5e":T==="watch"?"#f59e0b":"#10b981",C=i===0?_+28:i===a.length-1?_-10:_,N=i===0?"start":i===a.length-1?"end":"middle";return e.jsxs("g",{children:[e.jsx("line",{x1:_,x2:_,y1:o.top,y2:r-o.bottom,stroke:"#cbd5e1",strokeDasharray:"2 10",opacity:"0.6"}),e.jsx("circle",{cx:_,cy:v,r:"8",fill:h,stroke:"white",strokeWidth:"3"}),e.jsx("text",{x:C,y:Math.max(18,v-14),textAnchor:N,className:"fill-ink-primary text-[12px] font-black",children:ee(x.value)}),e.jsx("text",{x:_,y:r-o.bottom+22,textAnchor:"middle",className:"fill-ink-secondary text-[11px] font-bold",children:x.period}),e.jsxs("text",{x:_,y:r-o.bottom+38,textAnchor:"middle",className:"fill-ink-muted text-[10px] font-semibold",children:["vs ",x.reference]})]},`${x.period}-${i}`)})]})})}function ha({trends:t,selectedColumn:n,onSelectColumn:a}){const s=Array.from(new Set(t.flatMap(d=>d.points.map(m=>m.period)))),r=t.slice(0,14),o=`minmax(180px, 1.4fr) repeat(${Math.max(1,s.length)}, minmax(96px, 1fr))`;return!r.length||!s.length?e.jsx("div",{className:"flex min-h-[260px] items-center justify-center rounded-xl border border-dashed border-line bg-bg-hover/20 px-4 text-center text-sm text-ink-muted",children:e.jsx(c,{es:"No hay periodos suficientes para construir el mapa de calor.",en:"There are not enough periods to build the heat map."})}):e.jsx("div",{className:"overflow-x-auto rounded-xl border border-line bg-bg-panel",children:e.jsxs("div",{className:"min-w-[720px]",children:[e.jsxs("div",{className:"grid border-b border-line bg-bg-hover/30 text-[11px] font-black uppercase tracking-wider text-ink-muted",style:{gridTemplateColumns:o},children:[e.jsx("div",{className:"px-3 py-2",children:e.jsx(c,{es:"Variable",en:"Variable"})}),s.map(d=>e.jsx("div",{className:"px-3 py-2 text-center",children:d},d))]}),e.jsx("div",{className:"divide-y divide-line",children:r.map(d=>{const m=d.column===n;return e.jsxs("button",{type:"button",className:`grid w-full items-center text-left transition ${m?"bg-blue-50/80 ring-1 ring-inset ring-blue-300 dark:bg-blue-500/10 dark:ring-blue-500/30":"hover:bg-bg-hover/50"}`,style:{gridTemplateColumns:o},onClick:()=>a(d.column),children:[e.jsxs("div",{className:"min-w-0 px-3 py-2",children:[e.jsx("div",{className:"truncate font-mono text-xs font-bold text-ink-primary",title:d.column,children:d.column}),e.jsxs("div",{className:"mt-0.5 text-[10px] font-semibold text-ink-muted",children:[e.jsx(c,{es:"pico",en:"peak"})," ",ee(d.peak)," \xB7 ",Rt(J(d.latest))]})]}),s.map(u=>{const b=d.points.find(y=>y.period===u),p=J(b?.value??0);return e.jsx("div",{className:"px-2 py-2",children:b?e.jsx("div",{className:`rounded-lg border px-2 py-2 text-center font-mono text-xs font-black ${xa(p)}`,children:ee(b.value)}):e.jsx("div",{className:"rounded-lg border border-dashed border-line bg-bg-hover/20 px-2 py-2 text-center text-xs text-ink-muted",children:"-"})},`${d.column}-${u}`)})]},d.column)})})]})})}function fa({trend:t,selected:n,onSelect:a}){const s=J(t.latest),r=t.points.length>1?t.points[t.points.length-2].value:null,o=r===null?null:t.latest-r,d=o===null?"sin hist\xF3rico previo":`${o>=0?"+":""}${ee(o)}`;return e.jsxs("button",{type:"button",className:`rounded-xl border p-3 text-left transition ${n?"border-blue-400 bg-blue-50 shadow-sm dark:border-blue-500/40 dark:bg-blue-500/10":"border-line bg-bg-panel hover:border-blue-300 hover:bg-bg-hover/40"}`,onClick:a,children:[e.jsxs("div",{className:"flex items-start justify-between gap-3",children:[e.jsxs("div",{className:"min-w-0",children:[e.jsx("div",{className:"truncate font-mono text-sm font-bold text-ink-primary",title:t.column,children:t.column}),e.jsxs("div",{className:"mt-1 text-xs text-ink-muted",children:[e.jsx(c,{es:"\xFAltimo",en:"last"})," ",t.latestPeriod," ",e.jsx(c,{es:"\xB7 cambio",en:"\xB7 change"})," ",d]})]}),e.jsx("span",{className:`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-bold ${st(s)}`,children:Rt(s)})]}),e.jsxs("div",{className:"mt-3 flex items-center justify-between gap-3",children:[e.jsx(ga,{points:t.points}),e.jsxs("div",{className:"text-right",children:[e.jsx("div",{className:"font-mono text-lg font-black text-ink-primary",children:ee(t.latest)}),e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"PSI actual",en:"Current PSI"})})]})]})]})}function mn({report:t}){const n=ue(),a=G(t.summary)?t.summary:{},s=pe(t.columns).filter(f=>"psi"in f),r=s.slice().sort((f,H)=>ce(H)-ce(f)||R(f.column).localeCompare(R(H.column))),o=pe(t.period_trend),d=F(a.max_psi)??(r[0]?ce(r[0]):0),m=F(a.mean_psi)??(s.length?s.reduce((f,H)=>f+ce(H),0)/s.length:0),u=I(a.alert_columns)||s.filter(f=>J(ce(f))==="alert").length,b=I(a.warning_columns)||s.filter(f=>J(ce(f))==="watch").length,p=Math.max(0,s.length-u-b),y=J(d),k=R(a.worst_column)||R(r[0]?.column)||"Sin columna",S=Ie(a.expected_period??a.reference_period),M=Ie(a.actual_period),x=!!(R(a.actual_period)||o.length),i=E.useMemo(()=>ua(s,o,M,S),[M,S,s,o]),_=i[0]?.column||k,[v,T]=E.useState(_);E.useEffect(()=>{T(_)},[_]);const h=i.find(f=>f.column===v)??i[0]??null,C=J(h?.latest??d),N=h&&h.points.length>1?h.points[h.points.length-2].value:null,j=h&&N!==null?h.latest-N:null;return e.jsxs("div",{className:"space-y-4",children:[e.jsx("div",{className:`rounded-2xl border p-4 ${st(y)}`,children:e.jsxs("div",{className:"flex flex-wrap items-start justify-between gap-4",children:[e.jsxs("div",{className:"flex items-start gap-3",children:[e.jsx("div",{className:"rounded-xl border border-current/20 bg-white/60 p-2 dark:bg-white/10",children:y==="stable"?e.jsx(De,{className:"h-5 w-5"}):e.jsx(We,{className:"h-5 w-5"})}),e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-black text-ink-primary",children:y==="alert"?"Deriva fuerte detectada":y==="watch"?n("Deriva moderada en observaci\xF3n","Moderate drift under observation"):n("Distribuci\xF3n estable","Stable distribution")}),e.jsx("p",{className:"mt-1 max-w-3xl text-xs leading-5 text-ink-secondary",children:y==="alert"?n(`La variable ${k} supera el umbral de alerta. Revisa cambios de poblaci\xF3n, definici\xF3n o fuente antes de usar este resultado.`,`The variable ${k} exceeds the alert threshold. Review population, definition, or source changes before using this result.`):y==="watch"?n(`La variable ${k} muestra movimiento moderado. Conviene mirar la tendencia y confirmar si es esperado por negocio.`,`The ${k} variable shows moderate movement. It is advisable to look at the trend and confirm if it is expected by business.`):n("No hay variables por encima de los umbrales principales de PSI en esta comparaci\xF3n.","There are no variables above the main PSI thresholds in this comparison.")})]})]}),e.jsxs("div",{className:"flex shrink-0 flex-col items-stretch gap-2",children:[e.jsxs("div",{className:"rounded-xl border border-current/20 bg-white/60 px-4 py-3 text-right dark:bg-white/10",children:[e.jsx("div",{className:"text-[10px] font-black uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"PSI m\xE1ximo",en:"maximum PSI"})}),e.jsx("div",{className:"mt-1 font-mono text-3xl font-black text-ink-primary",children:ee(d)}),e.jsx("div",{className:"mt-1 text-xs font-semibold text-ink-secondary",children:k})]}),e.jsxs("button",{type:"button",className:"inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-blue-300 bg-blue-50 px-3 text-xs font-black text-blue-700 shadow-sm transition hover:border-blue-500 hover:bg-blue-600 hover:text-white dark:border-blue-500/40 dark:bg-blue-500/10 dark:text-blue-200",onClick:()=>ta(t),children:[e.jsx(Ke,{className:"h-4 w-4"}),e.jsx(c,{es:"Descargar HTML",en:"Download HTML"})]})]})]})}),e.jsxs("div",{className:"grid grid-cols-1 gap-3 md:grid-cols-4",children:[e.jsx(Q,{label:n("Variables","Variables"),value:s.length.toLocaleString(),hint:"Columnas evaluadas",tone:"brand"}),e.jsx(Q,{label:n("En alerta","Alert"),value:u.toLocaleString(),hint:"PSI >= 0.25",tone:u?"bad":"good"}),e.jsx(Q,{label:n("Por revisar","Needs review"),value:b.toLocaleString(),hint:"0.10 <= PSI < 0.25",tone:b?"warn":"good"}),e.jsx(Q,{label:n("PSI promedio","Average PSI"),value:ee(m),hint:x?`${S} \u2192 ${M}`:"Comparaci\xF3n de datasets",tone:J(m)==="alert"?"bad":J(m)==="watch"?"warn":"good"})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"flex flex-wrap items-center justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-bold text-ink-primary",children:e.jsx(c,{es:"Diagn\xF3stico por variable",en:"Diagnosis by variable"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(c,{es:"Elige una variable y revisa c\xF3mo cambia su PSI periodo a periodo.",en:"Choose a variable and check how its PSI changes period by period."})})]}),e.jsxs("div",{className:"flex flex-wrap gap-2 text-[11px] font-bold",children:[e.jsx("span",{className:"rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100",children:e.jsx(c,{es:"Bueno < 0,10",en:"Good < 0.10"})}),e.jsx("span",{className:"rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100",children:e.jsx(c,{es:"Revisar 0.10-0.25",en:"Review 0.10-0.25"})}),e.jsx("span",{className:"rounded-full border border-rose-300 bg-rose-50 px-2.5 py-1 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-100",children:e.jsx(c,{es:"Alerta &gt;= 0.25",en:"Alert >= 0.25"})})]})]}),e.jsxs("div",{className:"mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[320px_1fr]",children:[e.jsxs("div",{className:"space-y-3",children:[e.jsxs("label",{className:"block",children:[e.jsx("span",{className:"text-[10px] font-black uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"Variable en foco",en:"Variable in focus"})}),e.jsx("select",{className:"mt-1 w-full rounded-lg border border-line bg-bg-input px-3 py-2 text-sm font-semibold text-ink-primary outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-500/20",value:h?.column??"",onChange:f=>T(f.target.value),children:i.map(f=>e.jsx("option",{value:f.column,children:f.column},f.column))})]}),e.jsxs("div",{className:"grid grid-cols-2 gap-3",children:[e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsx("div",{className:"text-[10px] font-black uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"Estado",en:"Status"})}),e.jsx("div",{className:`mt-2 inline-flex rounded-full border px-2.5 py-1 text-xs font-bold ${st(C)}`,children:Rt(C)})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsx("div",{className:"text-[10px] font-black uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"PSI actual",en:"Current PSI"})}),e.jsx("div",{className:"mt-1 font-mono text-xl font-black text-ink-primary",children:ee(h?.latest??0)})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsx("div",{className:"text-[10px] font-black uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"pico",en:"beak"})}),e.jsx("div",{className:"mt-1 font-mono text-xl font-black text-ink-primary",children:ee(h?.peak??0)}),e.jsx("div",{className:"mt-0.5 truncate text-xs text-ink-muted",children:h?.peakPeriod??"N/A"})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsx("div",{className:"text-[10px] font-black uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"Cambio",en:"Change"})}),e.jsx("div",{className:"mt-1 font-mono text-xl font-black text-ink-primary",children:j===null?"N/A":`${j>=0?"+":""}${ee(j)}`}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(c,{es:"vs periodo previo",en:"vs previous period"})})]})]})]}),e.jsx("div",{className:"min-w-0",children:e.jsx(ba,{trend:h})})]})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"flex flex-wrap items-center justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-bold text-ink-primary",children:e.jsx(c,{es:"Mapa de calor variable-periodo",en:"Variable-period heat map"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(c,{es:"Cada celda muestra el PSI de la variable en ese corte; al seleccionar una fila cambia la tendencia superior.",en:"Each cell shows the PSI of the variable in that slice; Selecting a row changes the top trend."})})]}),e.jsxs("span",{className:"rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary",children:[i.length," ",e.jsx(c,{es:"variables",en:"variables"})," \xB7 ",o.length||1," ",e.jsx(c,{es:"cortes",en:"cutoffs"})]})]}),e.jsx("div",{className:"mt-4",children:e.jsx(ha,{trends:i,selectedColumn:h?.column??"",onSelectColumn:T})})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"flex flex-wrap items-center justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-bold text-ink-primary",children:e.jsx(c,{es:"Variables prioritarias",en:"Priority variables"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(c,{es:"Ranking con mini-tendencia y cambio frente al periodo anterior.",en:"Ranking with mini-trend and change compared to the previous period."})})]}),e.jsxs("span",{className:"rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary",children:[i.length," ",e.jsx(c,{es:"variables",en:"variables"})]})]}),i.length===0?e.jsx("div",{className:"mt-4 rounded-lg border border-dashed border-line px-4 py-8 text-center text-sm text-ink-muted",children:e.jsx(c,{es:"El reporte no contiene variables PSI para mostrar.",en:"The report does not contain PSI variables to display."})}):e.jsx("div",{className:"mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2",children:i.slice(0,12).map(f=>e.jsx(fa,{trend:f,selected:f.column===h?.column,onSelect:()=>T(f.column)},f.column))})]}),e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsxs("div",{className:"flex flex-wrap items-center justify-between gap-3",children:[e.jsxs("div",{children:[e.jsx("div",{className:"text-sm font-bold text-ink-primary",children:e.jsx(c,{es:"Sem\xE1foro actual",en:"Current traffic light"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(c,{es:"Estado de las variables en la comparaci\xF3n m\xE1s reciente.",en:"Status of the variables in the most recent comparison."})})]}),e.jsxs("div",{className:"rounded-lg border border-line bg-bg-hover/30 px-2.5 py-1 text-xs font-semibold text-ink-secondary",children:[S," \u2192 ",M]})]}),e.jsx("div",{className:"mt-4 grid grid-cols-1 gap-3 md:grid-cols-3",children:[{label:"Estables",count:p,risk:"stable"},{label:n("Por revisar","To review"),count:b,risk:"watch"},{label:"En alerta",count:u,risk:"alert"}].map(f=>e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsxs("div",{className:"flex items-center justify-between gap-3",children:[e.jsx("div",{className:"text-sm font-bold text-ink-primary",children:f.label}),e.jsxs("div",{className:"font-mono text-sm font-black text-ink-primary",children:[f.count,"/",s.length||f.count]})]}),e.jsx("div",{className:"mt-3 h-3 overflow-hidden rounded-full bg-bg-input",children:e.jsx("div",{className:`h-full rounded-full ${pa(f.risk)}`,style:{width:`${s.length?Math.max(2,f.count/s.length*100):0}%`}})}),e.jsx("div",{className:"mt-2 text-xs text-ink-muted",children:ma(f.risk)})]},f.label))})]}),o.length>1&&e.jsxs("div",{className:"rounded-xl border border-line bg-bg-panel p-4",children:[e.jsx("div",{className:"text-sm font-bold text-ink-primary",children:e.jsx(c,{es:"Periodos con mayor deriva",en:"Periods with greater drift"})}),e.jsx("div",{className:"mt-0.5 text-xs text-ink-muted",children:e.jsx(c,{es:"Resumen de los cortes que concentran m\xE1s variables en alerta.",en:"Summary of the cuts that concentrate the most variables on alert."})}),e.jsx("div",{className:"mt-4 grid grid-cols-1 gap-2 lg:grid-cols-3",children:o.slice().sort((f,H)=>ce(H,"max_psi")-ce(f,"max_psi")).slice(0,6).map((f,H)=>{const w=ce(f,"max_psi"),L=J(w),D=Ie(f.period),ie=Ie(f.expected_period);return e.jsxs("div",{className:"rounded-xl border border-line bg-bg-hover/20 p-3",children:[e.jsxs("div",{className:"flex items-start justify-between gap-3",children:[e.jsxs("div",{className:"min-w-0",children:[e.jsx("div",{className:"truncate font-mono text-sm font-bold text-ink-primary",children:D}),e.jsxs("div",{className:"mt-0.5 text-xs text-ink-muted",children:[e.jsx(c,{es:"contra",en:"vs"})," ",ie]})]}),e.jsx("span",{className:`rounded-full border px-2.5 py-1 text-[11px] font-bold ${st(L)}`,children:ee(w)})]}),e.jsxs("div",{className:"mt-3 text-xs text-ink-muted",children:[e.jsx(c,{es:"Mayor movimiento:",en:"Greater movement:"})," ",e.jsx("span",{className:"font-mono font-semibold text-ink-secondary",children:R(f.worst_column)||"N/A"})]}),e.jsxs("div",{className:"mt-2 text-xs font-semibold text-ink-secondary",children:[I(f.alert_columns)," ",e.jsx(c,{es:"variables en alerta \xB7",en:"variables on alert \xB7"})," ",I(f.warning_columns)," ",e.jsx(c,{es:"por revisar",en:"to review"})]})]},`${D}-${H}`)})})]})]})}function Mt(t){const n=G(t.summary)?t.summary:{},a=R(n.report).toLowerCase(),s=R(n.mode).toLowerCase();return a==="data_quality_profile"||Array.isArray(t.profile_columns)?"quality":a==="psi"||a==="population_stability_index"||s.includes("single_dataset_period")||s.includes("legacy_two_datasets")||Array.isArray(t.columns)&&pe(t.columns).some(r=>"psi"in r)&&"max_psi"in n?"psi":a==="missing_values"||Array.isArray(t.columns)&&"columns_with_missing"in n?"missing":a==="duplicate_analysis"||"duplicate_rows"in n?"duplicates":null}function va({report:t}){const n=Mt(t);return n==="quality"?e.jsx(la,{report:t}):n==="missing"?e.jsx(da,{report:t}):n==="duplicates"?e.jsx(ca,{report:t}):n==="psi"?e.jsx(mn,{report:t}):null}function wa(t){return G(t)?sn(t)||Mt(t)!==null:!1}function ya({report:t,sort:n,onSort:a,reportName:s=""}){if(!G(t))return null;if(sn(t))return e.jsx(oa,{report:t,sort:n,onSort:a,initialReportName:s});if(Mt(t))return e.jsx(va,{report:t});const r=G(t.summary)?t.summary:null,o=G(t.confusion_matrix)?t.confusion_matrix:null,d=Ln(t);return!r&&!o&&d.length===0?null:e.jsxs("div",{className:"space-y-4",children:[r&&e.jsxs("div",{className:"rounded-lg border border-line bg-bg-panel p-3",children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(c,{es:"Resumen del reporte",en:"Report summary"})}),e.jsx("div",{className:"mt-3 grid grid-cols-2 gap-2 md:grid-cols-4",children:Object.entries(r).map(([m,u])=>e.jsxs("div",{className:"rounded-lg border border-line bg-bg-hover/30 px-3 py-2",children:[e.jsx("div",{className:"truncate text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:m.replace(/_/g," ")}),e.jsx("div",{className:"mt-1 truncate font-mono text-sm font-semibold text-ink-primary",children:K(m,u)})]},m))})]}),o&&e.jsxs("div",{className:"rounded-lg border border-line bg-bg-panel p-3",children:[e.jsx("div",{className:"text-sm font-semibold text-ink-primary",children:e.jsx(c,{es:"Matriz de confusi\xF3n",en:"confusion matrix"})}),e.jsx("div",{className:"mt-3 grid grid-cols-2 gap-2 md:max-w-md",children:["tp","fp","tn","fn"].map(m=>e.jsxs("div",{className:"rounded-lg border border-line bg-bg-hover/30 px-3 py-2",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:m}),e.jsx("div",{className:"mt-1 font-mono text-lg font-semibold text-ink-primary",children:K(m,o[m])})]},m))})]}),d.map(m=>e.jsx(kt,{title:m.title,columns:En(m.rows),rows:m.rows,sort:n,onSort:a,maxHeightClass:"max-h-80"},m.key))]})}function Da({ctx:t}){const n=ue(),{columnFilters:a,columnOffset:s,errorMessage:r,formatLabel:o,globalFilter:d,isError:m,isPending:u,nodeLabel:b,onClear:p,onClose:y,onColumnFiltersChange:k,onColumnPage:S,onGlobalFilterChange:M,onPage:x,onProfileToggle:i,onRefresh:_,onSort:v,open:T,offset:h,pageSize:C,preview:N,profileEnabled:j,refreshDisabled:f,sourceLabel:H,sort:w,title:L}=t;return e.jsx(kn,{open:T,onClose:y,title:L,widthClassName:"max-w-[calc(100vw-1.5rem)] 2xl:max-w-[calc(100vw-4rem)]",overlayClassName:"px-4 pb-4 pt-2 sm:px-8 sm:pb-8 sm:pt-3",panelOffsetClassName:"mt-0",panelClassName:"flex h-[calc(100vh-2rem)] max-h-[calc(100vh-2rem)] flex-col sm:h-[calc(100vh-4rem)] sm:max-h-[calc(100vh-4rem)]",bodyClassName:"min-h-0 flex-1 overflow-hidden px-4 py-3",footer:e.jsxs(e.Fragment,{children:[e.jsxs("button",{type:"button",className:"btn-secondary",disabled:f,onClick:_,children:[u?e.jsx(Yt,{className:"h-4 w-4 animate-spin"}):e.jsx(Rn,{className:"h-4 w-4"}),e.jsx(c,{es:"Actualizar",en:"Refresh"})]}),e.jsx("button",{type:"button",className:"btn-primary",onClick:y,children:e.jsx(c,{es:"Cerrar",en:"Close"})})]}),children:e.jsxs("div",{className:"flex h-full min-h-0 flex-col gap-3 overflow-y-auto pr-1 [scrollbar-gutter:stable]",children:[u&&e.jsx("div",{className:"flex min-h-[260px] items-center justify-center rounded-lg border border-line bg-bg-hover/25",children:e.jsxs("div",{className:"flex items-center gap-3 text-sm font-medium text-ink-secondary",children:[e.jsx(Yt,{className:"h-5 w-5 animate-spin text-brand-500"}),e.jsx(c,{es:"Leyendo muestra de datos...",en:"Reading sample data..."})]})}),!u&&m&&e.jsx("div",{className:"rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200",children:r}),!u&&N&&e.jsxs(e.Fragment,{children:[e.jsxs("div",{className:"grid grid-cols-1 gap-3 md:grid-cols-4",children:[e.jsxs("div",{className:"rounded-lg border border-line bg-bg-hover/30 px-3 py-2",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"Tipo",en:"Type"})}),e.jsx("div",{className:"mt-1 text-xs font-semibold text-ink-primary",children:o(N.format)})]}),e.jsxs("div",{className:"rounded-lg border border-line bg-bg-hover/30 px-3 py-2",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"Filas",en:"Rows"})}),e.jsx("div",{className:"mt-1 font-mono text-xs text-ink-primary",children:N.total_rows==null?`${N.rows.length}+`:N.total_rows})]}),e.jsxs("div",{className:"rounded-lg border border-line bg-bg-hover/30 px-3 py-2",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"fuente",en:"fountain"})}),e.jsx("div",{className:"mt-1 truncate text-xs font-semibold text-ink-primary",children:H(N.source)})]}),e.jsxs("div",{className:"rounded-lg border border-line bg-bg-hover/30 px-3 py-2",children:[e.jsx("div",{className:"text-[10px] font-bold uppercase tracking-wider text-ink-muted",children:e.jsx(c,{es:"Ejecuci\xF3n",en:"Execution"})}),e.jsx("div",{className:"mt-1 font-mono text-xs text-ink-primary",children:N.execution_id?`#${N.execution_id}`:n("sin ejecutar","not run")})]})]}),e.jsx(ya,{report:N.report,sort:w,onSort:v,reportName:b}),!(N.format==="json"&&wa(N.report))&&e.jsx(kt,{title:N.format==="json"&&N.section?n(`Secci\xF3n principal \xB7 ${N.section}`,`Main section ${N.section}`):n("Muestra de datos","Data sample"),subtitle:N.path,columns:N.columns,schema:N.schema,rows:N.rows,sort:w,onSort:D=>{x(0),v(D)},remote:{globalFilter:d,columnFilters:a,availableColumns:N.available_columns??N.columns,columnOffset:N.column_offset??s,columnLimit:N.column_limit??N.columns.length,offset:N.offset??h,limit:N.limit??C,totalRows:N.total_rows,filteredRows:N.filtered_rows??null,hasMore:N.has_more,loading:u,profileEnabled:j,profile:N.profile,onGlobalFilterChange:D=>{x(0),M(D)},onColumnFilterChange:(D,ie)=>{x(0),k({...a,[D]:ie})},onColumnFiltersChange:D=>{x(0),k(D)},onColumnPage:S,onClearFilters:()=>{x(0),p()},onPage:x,onProfileToggle:D=>{x(0),i(D)}},containerClassName:"flex-1",maxHeightClass:"min-h-[448px] flex-1"})]})]})})}export{Da as EtlPreviewModal};
