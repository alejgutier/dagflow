import { T, useTr } from "../../lib/i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  GitBranch,
  HelpCircle,
  ListFilter,
  MousePointer2,
  Play,
  Sparkles,
  X,
} from "lucide-react";

import {
  FIRST_FLOW_GUIDE_OPEN_EVENT,
  FIRST_FLOW_GUIDE_OPEN_NEXT_KEY,
} from "../../lib/firstFlowGuide";
import type { EdgeIn, NodeIn, WorkflowDetail } from "../../lib/types";

const FIRST_FLOW_GUIDE_DISABLED_KEY = "dagflow:first-flow-guide:disabled";
const FIRST_FLOW_GUIDE_COMPLETED_KEY = "dagflow:first-flow-guide:completed";

function flowDismissedKey(workflowId: number) {
  return `dagflow:first-flow-guide:flow:${workflowId}:dismissed`;
}

function readStorageFlag(key: string) {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(key) === "1";
}

function writeStorageFlag(key: string, value: boolean) {
  if (typeof window === "undefined") return;
  if (value) window.localStorage.setItem(key, "1");
  else window.localStorage.removeItem(key);
}

function makeStarterNode(
  node_key: string,
  name: string,
  type: NodeIn["type"],
  position_x: number,
  position_y: number,
  config: Record<string, unknown>,
  description: string,
): NodeIn {
  return {
    node_key,
    name,
    type,
    config,
    position_x,
    position_y,
    max_retries: 0,
    retry_delay_seconds: 0,
    retry_backoff_multiplier: 1,
    retry_max_delay_seconds: 0,
    retry_jitter_seconds: 0,
    pool_id: null,
    pool_slots: 1,
    queue_id: null,
    timeout_seconds: 0,
    sla_seconds: 0,
    deadline_seconds: 0,
    description,
  };
}

export function buildFirstFlowExample(): { nodes: NodeIn[]; edges: EdgeIn[] } {
  const readKey = "n_primer_csv";
  const qualityKey = "n_calidad_datos";
  const writeKey = "n_exportar_excel";
  const filterKey = "n_filtrar_filas";
  const readToken = `{{ xcom.${readKey}.output_path }}`;
  const qualityToken = `{{ xcom.${qualityKey}.output_path }}`;

  return {
    nodes: [
      makeStarterNode(
        readKey,
        "Leer CSV",
        "etl_read_csv",
        80,
        120,
        {
          path: "",
          separator: ",",
          has_header: true,
          infer_schema_length: 1000,
          null_values: "None,NULL,null,NaN,nan",
          ignore_errors: false,
        },
        "Carga un archivo CSV local y lo deja disponible como dataset del flujo.",
      ),
      makeStarterNode(
        qualityKey,
        "Data Quality",
        "etl_data_quality_profile",
        310,
        120,
        {
          input_path: readToken,
          selected_reports: ["profile", "missing", "duplicates"],
          analysis_date_column: "",
          psi_columns: [],
          psi_bins: 10,
          duplicate_subset: [],
        },
        "Genera un reporte HTML de calidad para entender columnas, nulos y duplicados.",
      ),
      makeStarterNode(
        writeKey,
        "Exportar Excel",
        "etl_write_excel",
        560,
        80,
        {
          input_path: qualityToken,
          output_path: "~/Documents/dagflow_data/primer_flujo.xlsx",
          sheet_name: "data",
          overwrite: true,
        },
        "Guarda el resultado del pipeline en Excel. Puedes cambiar la ruta al configurar el nodo.",
      ),
      makeStarterNode(
        filterKey,
        "Filter Rows",
        "etl_filter_rows",
        560,
        210,
        {
          input_path: qualityToken,
          output_path: "~/Documents/dagflow_data/clientes_filtrados.parquet",
          filters: [{ column: "score", op: ">=", value: "0.7" }],
        },
        "Crea una rama opcional para filtrar registros después de validar la calidad.",
      ),
    ],
    edges: [
      {
        source_node_key: readKey,
        target_node_key: qualityKey,
        condition: "on_success",
        label: "OK",
      },
      {
        source_node_key: qualityKey,
        target_node_key: writeKey,
        condition: "on_success",
        label: "OK",
      },
      {
        source_node_key: qualityKey,
        target_node_key: filterKey,
        condition: "on_success",
        label: "OK",
      },
    ],
  };
}

const GUIDE_STEPS = [
  {
    title: "Agrega el primer nodo",
    tabTitle: "Agregar",
    tabCopy: "Biblioteca -> canvas",
    body: "Arrastra un nodo desde la biblioteca hacia el canvas y deja que Dagflow lo coloque como una pieza real del flujo.",
    action: "Dagflow crea el nodo con ID propio y lo deja listo para configurar.",
    demo: "add",
    icon: FileText,
  },
  {
    title: "Configura lo necesario",
    tabTitle: "Configurar",
    tabCopy: "Inspector del nodo",
    body: "Doble click abre el inspector. Define fuente de datos, parámetros clave y rutas sin salir del flujo.",
    action: "La guía apunta al inspector porque ahí vive el contrato de cada nodo.",
    demo: "config",
    icon: HelpCircle,
  },
  {
    title: "Conecta el pipeline",
    tabTitle: "Conectar",
    tabCopy: "Puertos + OK",
    body: "Conecta Read CSV con Data Quality, continúa hacia Write Excel y abre una rama opcional hacia Filter Rows.",
    action: "La etiqueta OK deja claro qué caminos avanzan cuando el nodo anterior termina exitosamente.",
    demo: "connect",
    icon: GitBranch,
  },
  {
    title: "Ejecuta por partes",
    tabTitle: "Ejecutar",
    tabCopy: "Selección o flujo",
    body: "Usa Ejecutar selección para probar por partes. Dagflow reutiliza cache cuando el nodo ya está listo.",
    action: "Los estados y barras de progreso muestran qué cambió y qué quedó intacto.",
    demo: "run",
    icon: Play,
  },
  {
    title: "Valida la evidencia",
    tabTitle: "Validar",
    tabCopy: "Output + recursos",
    body: "Revisa Output, Historial y Recursos para confirmar datos, reportes HTML y consumo antes de automatizar.",
    action: "La evidencia te dice si el flujo está listo para correo, calendario o gobierno de cache.",
    demo: "review",
    icon: ClipboardCheck,
  },
] as const;

type GuideDemoKind = (typeof GUIDE_STEPS)[number]["demo"];

function GuideMotionDemo({ kind }: { kind: GuideDemoKind }) {
  const tr = useTr();
  const isRun = kind === "run";
  const isReview = kind === "review";
  const pendingLabel = tr("Pendiente", "Pending");
  const readStatus = isRun || isReview ? "OK" : pendingLabel;
  const qualityStatus = isReview ? "OK" : isRun ? tr("Ejecutando", "Running") : pendingLabel;
  const writeStatus = isReview ? "OK" : pendingLabel;
  const filterStatus = isReview ? "OK" : pendingLabel;

  return (
    <div className={`first-flow-demo first-flow-demo-${kind}`} aria-hidden="true">
      <div className="demo-grid" />
      <div className="demo-library demo-surface">
        <div className="demo-section-title"><T es={"Biblioteca"} en={"Library"} /></div>
        <div className="demo-library-item demo-library-read"><FileText className="h-3 w-3" /> <T es={"Leer CSV"} en={"Read CSV"} /></div>
        <div className="demo-library-item"><ClipboardCheck className="h-3 w-3" /> <T es={"Calidad de datos"} en={"Data quality"} /></div>
        <div className="demo-library-item"><ListFilter className="h-3 w-3" /> <T es={"Filtrar filas"} en={"Filter rows"} /></div>
        <div className="demo-library-item muted"><FileText className="h-3 w-3" /> <T es={"escribir sobresalir"} en={"write excel"} /></div>
      </div>
      <div className="demo-toolbar demo-surface">
        <span><T es={"Ordenar"} en={"Order"} /></span>
        <strong><T es={"Ejecutar selección"} en={"Execute selection"} /></strong>
      </div>
      <svg className="demo-edges" viewBox="0 0 100 100" preserveAspectRatio="none">
        <path className="demo-edge-path demo-edge-a" d="M 34 60 C 37 60 37 60 40 60" pathLength={1} />
        <path className="demo-edge-path demo-edge-b" d="M 54 60 C 57 60 57 39 60 39" pathLength={1} />
        <path className="demo-edge-path demo-edge-c" d="M 54 60 C 57 60 57 81 60 81" pathLength={1} />
      </svg>
      <span className="demo-edge-label demo-edge-label-a">OK</span>
      <span className="demo-edge-label demo-edge-label-b">OK</span>
      <span className="demo-edge-label demo-edge-label-c">OK</span>
      <div className={`demo-node demo-node-a demo-node-green demo-node-${readStatus === "OK" ? "ok" : "pending"}`}>
        <span className="demo-node-topline" />
        <span className="demo-node-indicator" />
        <span className="demo-port demo-port-in" />
        <span className="demo-port demo-port-out" />
        <i><FileText className="h-3.5 w-3.5" /></i>
        <strong><T es={"Leer CSV"} en={"Read CSV"} /></strong>
        <small>{readStatus}</small>
        <em />
        <b className="demo-node-time">{readStatus === "OK" ? "84ms" : pendingLabel.toLowerCase()}</b>
      </div>
      <div className={`demo-node demo-node-b demo-node-blue demo-node-${isReview ? "ok" : isRun ? "running" : "pending"}`}>
        <span className="demo-node-topline" />
        <span className="demo-node-indicator" />
        <span className="demo-port demo-port-in" />
        <span className="demo-port demo-port-out" />
        <i><ClipboardCheck className="h-3.5 w-3.5" /></i>
        <strong><T es={"Calidad de datos"} en={"Data quality"} /></strong>
        <small>{qualityStatus}</small>
        <em />
        <b className="demo-node-time">{isReview ? "126ms" : isRun ? "68%" : pendingLabel.toLowerCase()}</b>
      </div>
      <div className={`demo-node demo-node-c demo-node-orange demo-node-${writeStatus === "OK" ? "ok" : "pending"}`}>
        <span className="demo-node-topline" />
        <span className="demo-node-indicator" />
        <span className="demo-port demo-port-in" />
        <span className="demo-port demo-port-out" />
        <i><FileText className="h-3.5 w-3.5" /></i>
        <strong><T es={"escribir sobresalir"} en={"write excel"} /></strong>
        <small>{writeStatus}</small>
        <em />
        <b className="demo-node-time">{writeStatus === "OK" ? "52ms" : pendingLabel.toLowerCase()}</b>
      </div>
      <div className={`demo-node demo-node-d demo-node-indigo demo-node-${filterStatus === "OK" ? "ok" : "pending"}`}>
        <span className="demo-node-topline" />
        <span className="demo-node-indicator" />
        <span className="demo-port demo-port-in" />
        <span className="demo-port demo-port-out" />
        <i><ListFilter className="h-3.5 w-3.5" /></i>
        <strong><T es={"Filtrar filas"} en={"Filter rows"} /></strong>
        <small>{filterStatus}</small>
        <em />
        <b className="demo-node-time">{filterStatus === "OK" ? "38ms" : pendingLabel.toLowerCase()}</b>
      </div>
      <div className="demo-inspector demo-surface">
        <div className="demo-inspector-header">
          <span><FileText className="h-3.5 w-3.5" /> <T es={"Leer CSV"} en={"Read CSV"} /></span>
          <b><T es={"Listo"} en={"Ready"} /></b>
        </div>
        <p><T es={"Fuente de datos"} en={"Data source"} /></p>
        <div className="demo-input">/data/clientes.csv</div>
        <p><T es={"Separador"} en={"Separator"} /></p>
        <div className="demo-pills"><span>,</span><span><T es={"Encabezamiento"} en={"Header"} /></span><span><T es={"1000 filas"} en={"1000 rows"} /></span></div>
      </div>
      <div className="demo-output demo-surface">
        <div className="demo-tabs"><span><T es={"Historial"} en={"Record"} /></span><strong><T es={"Producción"} en={"Production"} /></strong><span><T es={"Recursos"} en={"Resources"} /></span></div>
        <div className="demo-preview-table">
          <div className="demo-preview-head"><span><T es={"cliente"} en={"customer"} /></span><span><T es={"segmento"} en={"segment"} /></span><span><T es={"puntaje"} en={"score"} /></span></div>
          <div><span>1001</span><span><T es={"oro"} en={"gold"} /></span><span>0.82</span></div>
          <div><span>1002</span><span><T es={"plata"} en={"silver"} /></span><span>0.64</span></div>
          <div><span>1003</span><span><T es={"bronce"} en={"bronze"} /></span><span>0.51</span></div>
        </div>
      </div>
      <div className="demo-cache-card demo-surface">
        <span>Cache</span>
        <strong><T es={"Reutilizado"} en={"Reused"} /></strong>
      </div>
      <div className="demo-run-panel demo-surface">
        <span><T es={"Ejecutando"} en={"Running"} /></span>
        <strong><T es={"Calidad de datos"} en={"Data quality"} /></strong>
        <em><b /></em>
      </div>
      <div className="demo-run-pill"><T es={"Ejecutar selección"} en={"Execute selection"} /></div>
      <div className="demo-cursor">
        <MousePointer2 className="h-4 w-4" />
      </div>
    </div>
  );
}

interface FirstFlowGuideProps {
  workflow: WorkflowDetail;
  canEdit: boolean;
  visible?: boolean;
  creatingExample?: boolean;
  onCreateExample?: () => Promise<void>;
}

export function FirstFlowGuide({
  workflow,
  canEdit,
  visible = true,
  creatingExample: _creatingExample,
  onCreateExample: _onCreateExample,
}: FirstFlowGuideProps) {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  const [hoverOpen, setHoverOpen] = useState(false);
  const [step, setStep] = useState(0);
  const revealTimerRef = useRef<number | null>(null);
  const suppressRevealUntilRef = useRef(0);
  const [globalDisabled, setGlobalDisabled] = useState(() => readStorageFlag(FIRST_FLOW_GUIDE_DISABLED_KEY));
  const [flowDismissed, setFlowDismissed] = useState(() => workflow.id > 0 && readStorageFlag(flowDismissedKey(workflow.id)));
  const [completed, setCompleted] = useState(() => readStorageFlag(FIRST_FLOW_GUIDE_COMPLETED_KEY));
  const isEmptyFlow = workflow.nodes.length === 0 && workflow.edges.length === 0 && workflow.canvas_notes.length === 0;
  const shouldShowNudge = canEdit && isEmptyFlow && !globalDisabled && !flowDismissed && !completed;
  const activeStep = GUIDE_STEPS[Math.min(step, GUIDE_STEPS.length - 1)];
  const StepIcon = activeStep.icon;
  const expanded = open || shouldShowNudge || hoverOpen;
  const clearRevealTimer = useCallback(() => {
    if (revealTimerRef.current !== null) {
      window.clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
  }, []);
  const closeGuide = useCallback(() => {
    clearRevealTimer();
    suppressRevealUntilRef.current = Date.now() + 700;
    setOpen(false);
    setHoverOpen(false);
  }, [clearRevealTimer]);
  const revealGuide = useCallback(() => {
    if (!canEdit || open || shouldShowNudge || Date.now() < suppressRevealUntilRef.current) return;
    if (revealTimerRef.current !== null) return;
    revealTimerRef.current = window.setTimeout(() => {
      revealTimerRef.current = null;
      if (Date.now() < suppressRevealUntilRef.current) return;
      setHoverOpen(true);
    }, 260);
  }, [canEdit, open, shouldShowNudge]);
  const hideHoverGuide = useCallback(() => {
    clearRevealTimer();
    if (!open && !shouldShowNudge) setHoverOpen(false);
  }, [clearRevealTimer, open, shouldShowNudge]);

  const openGuide = useCallback(() => {
    if (!canEdit) return;
    clearRevealTimer();
    suppressRevealUntilRef.current = 0;
    writeStorageFlag(FIRST_FLOW_GUIDE_DISABLED_KEY, false);
    setGlobalDisabled(false);
    writeStorageFlag(FIRST_FLOW_GUIDE_COMPLETED_KEY, false);
    setCompleted(false);
    setFlowDismissed(false);
    if (workflow.id > 0) writeStorageFlag(flowDismissedKey(workflow.id), false);
    setOpen(true);
    setHoverOpen(false);
    setStep(0);
  }, [canEdit, clearRevealTimer, workflow.id]);

  useEffect(() => () => clearRevealTimer(), [clearRevealTimer]);

  useEffect(() => {
    setFlowDismissed(workflow.id > 0 && readStorageFlag(flowDismissedKey(workflow.id)));
  }, [workflow.id]);

  useEffect(() => {
    const openNext = window.sessionStorage.getItem(FIRST_FLOW_GUIDE_OPEN_NEXT_KEY) === "1";
    if (!openNext) return;
    window.sessionStorage.removeItem(FIRST_FLOW_GUIDE_OPEN_NEXT_KEY);
    window.setTimeout(openGuide, 80);
  }, [openGuide]);

  useEffect(() => {
    const handler = () => openGuide();
    window.addEventListener(FIRST_FLOW_GUIDE_OPEN_EVENT, handler);
    return () => window.removeEventListener(FIRST_FLOW_GUIDE_OPEN_EVENT, handler);
  }, [openGuide]);

  const dismissForThisFlow = () => {
    if (workflow.id > 0) writeStorageFlag(flowDismissedKey(workflow.id), true);
    setFlowDismissed(true);
    closeGuide();
  };

  const hideGuideSoftly = () => {
    writeStorageFlag(FIRST_FLOW_GUIDE_DISABLED_KEY, true);
    setGlobalDisabled(true);
    if (workflow.id > 0) writeStorageFlag(flowDismissedKey(workflow.id), true);
    setFlowDismissed(true);
    closeGuide();
  };

  const finishGuide = () => {
    writeStorageFlag(FIRST_FLOW_GUIDE_COMPLETED_KEY, true);
    setCompleted(true);
    closeGuide();
  };

  useEffect(() => {
    const startUsingPalette = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest(".node-library-card")) return;
      // The guide asks the user to drag a node. Get out of the way before
      // that drag reaches the canvas; its own buttons must not capture it.
      if (workflow.id > 0) writeStorageFlag(flowDismissedKey(workflow.id), true);
      setFlowDismissed(true);
      closeGuide();
    };
    document.addEventListener("pointerdown", startUsingPalette, true);
    return () => document.removeEventListener("pointerdown", startUsingPalette, true);
  }, [closeGuide, workflow.id]);

  if (!visible || !canEdit) return null;

  if (!expanded) {
    return (
      <div
        className={
          "first-flow-guide first-flow-guide-collapsed " +
          (globalDisabled || completed || flowDismissed ? "first-flow-guide-muted" : "")
        }
        onFocus={revealGuide}
        onMouseEnter={revealGuide}
        onMouseMove={revealGuide}
        onMouseLeave={hideHoverGuide}
        onPointerEnter={revealGuide}
        onPointerMove={revealGuide}
        onPointerLeave={hideHoverGuide}
      >
        <button
          type="button"
          className="first-flow-guide-handle"
          onClick={openGuide}
          onFocus={revealGuide}
          onMouseEnter={revealGuide}
          onPointerEnter={revealGuide}
          aria-label={tr("Abrir guía inicial", "Open initial guide")}
          title={tr("Guía inicial", "Getting started guide")}
        >
          <Sparkles className="h-4 w-4" />
          <span><T es={"Guía inicial"} en={"Getting started guide"} /></span>
        </button>
      </div>
    );
  }

  return (
    <section
      className={"first-flow-guide first-flow-guide-expanded " + (shouldShowNudge ? "first-flow-guide-empty" : "")}
      onFocus={revealGuide}
      onMouseEnter={revealGuide}
      onMouseLeave={hideHoverGuide}
      onPointerEnter={revealGuide}
      onPointerLeave={hideHoverGuide}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-brand-500/20 bg-brand-500/10 text-brand-600 dark:text-brand-300">
            <StepIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="text-[11px] font-black uppercase tracking-wider text-ink-muted">
              <T es={"Guía inicial · paso"} en={"Initial guide · step"} /> {step + 1} <T es={"de"} en={"of"} /> {GUIDE_STEPS.length}
            </div>
            <h2 className="mt-0.5 text-sm font-bold text-ink-primary">{activeStep.title}</h2>
            <p className="mt-0.5 text-xs leading-5 text-ink-secondary">{activeStep.body}</p>
            <p className="mt-1 text-[11px] font-semibold text-brand-700 dark:text-brand-300">
              {activeStep.action}
            </p>
          </div>
        </div>
        <button
          type="button"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line bg-bg-input text-ink-secondary transition-colors hover:bg-bg-hover hover:text-ink-primary"
          onClick={dismissForThisFlow}
          aria-label={tr("Cerrar guía inicial", "Close initial guide")}
          title={tr("Cerrar guía inicial", "Close initial guide")}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="grid gap-3 px-4 py-3">
        <div className="grid items-start gap-2 sm:grid-cols-5">
          {GUIDE_STEPS.map((item, index) => {
            const Icon = item.icon;
            const active = index === step;
            const done = index < step;
            return (
              <button
                key={item.title}
                type="button"
                className={
                  "min-h-[58px] rounded-lg border px-2.5 py-2 text-left transition-colors " +
                  (active
                    ? "border-brand-500/45 bg-brand-500/10 text-ink-primary"
                    : done
                      ? "border-emerald-500/35 bg-emerald-500/10 text-ink-primary"
                      : "border-line bg-bg-input/60 text-ink-secondary hover:bg-bg-hover")
                }
                onClick={() => setStep(index)}
              >
                <div className="flex items-start gap-2">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-current/20 bg-bg-panel/80">
                    {done ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> : <Icon className="h-3.5 w-3.5" />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[12px] font-black leading-4 text-ink-primary">{item.tabTitle}</span>
                    <span className="mt-0.5 block text-[10px] font-semibold leading-3 text-ink-muted">{item.tabCopy}</span>
                  </span>
                </div>
              </button>
            );
          })}
        </div>
        <GuideMotionDemo kind={activeStep.demo} />
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-bg-input/45 px-4 py-3">
          {shouldShowNudge && (
            <div className="mr-auto min-w-[220px] text-xs leading-5 text-ink-secondary">
              <T es={"Puedes seguir la guía paso a paso y ocultarla; siempre queda una pestaña sutil en el borde del canvas."} en={"You can follow the guide step by step and hide it; There is always a subtle tab on the edge of the canvas."} />
            </div>
          )}
          <button
            type="button"
            className="btn-secondary h-8 px-3 text-xs"
            onClick={() => setStep((value) => Math.max(0, value - 1))}
            disabled={step === 0}
          >
            <T es={"Atrás"} en={"Back"} />
          </button>
          {step < GUIDE_STEPS.length - 1 ? (
            <button
              type="button"
              className="btn-primary h-8 px-3 text-xs"
              onClick={() => setStep((value) => Math.min(GUIDE_STEPS.length - 1, value + 1))}
            >
              <T es={"Siguiente"} en={"Next"} />
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button type="button" className="btn-primary h-8 px-3 text-xs" onClick={finishGuide}>
              <T es={"Entendido"} en={"Understood"} />
            </button>
          )}
          <button type="button" className="btn-secondary h-8 px-3 text-xs" onClick={hideGuideSoftly}>
            <T es={"Ocultar guía"} en={"Hide guide"} />
          </button>
      </div>
    </section>
  );
}
