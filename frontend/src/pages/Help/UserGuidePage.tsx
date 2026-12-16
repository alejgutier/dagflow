import { T, useTr } from "../../lib/i18n";
import { ExternalLink, FileText, History, Printer, Sparkles } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { PageHeader } from "../../components/PageHeader";
import { FIRST_FLOW_GUIDE_REQUEST_EVENT } from "../../lib/firstFlowGuide";
import { MANUAL_DESTINATIONS, MANUAL_URL, manualTopic } from "../../lib/manualTopics";
import { ChangelogView } from "./ChangelogView";

export function UserGuidePage() {
  const tr = useTr();
  const [params] = useSearchParams();
  const topic = manualTopic(params.get("section"));
  const manualUrl = topic ? `${MANUAL_URL}#${topic}` : MANUAL_URL;
  const [activeTab, setActiveTab] = useState<"manual" | "changelog">("manual");
  return (
    <div className="min-h-[calc(100vh-2rem)]">
      <PageHeader
        title={tr("Ayuda y manual de usuario", "Help and user manual")}
        subtitle={tr("Manual de uso y novedades de Dagflow.", "User manual and Dagflow release notes.")}
        actions={
          activeTab === "manual" ? (
          <>
            <button
              type="button"
              className="btn-primary"
              onClick={() => window.dispatchEvent(new Event(FIRST_FLOW_GUIDE_REQUEST_EVENT))}
            >
              <Sparkles className="h-4 w-4" />
              <T es={"Guía inicial"} en={"Getting started guide"} />
            </button>
            <a className="btn-secondary" href={manualUrl} target="_blank" rel="noreferrer">
              <ExternalLink className="h-4 w-4" />
              <T es={"Abrir HTML"} en={"Open HTML"} />
            </a>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                const frame = document.getElementById("dagflow-user-guide") as HTMLIFrameElement | null;
                frame?.contentWindow?.print();
              }}
            >
              <Printer className="h-4 w-4" />
              <T es={"Imprimir"} en={"Print"} />
            </button>
          </>
          ) : null
        }
      />

      <nav className="mb-4 flex gap-2" aria-label={tr("Secciones de ayuda", "Help sections")}>
        <button type="button" className={activeTab === "manual" ? "btn-primary" : "btn-secondary"} onClick={() => setActiveTab("manual")}>
          <FileText className="h-4 w-4" />
          <T es={"Manual"} en={"Manual"} />
        </button>
        <button type="button" className={activeTab === "changelog" ? "btn-primary" : "btn-secondary"} onClick={() => setActiveTab("changelog")}>
          <History className="h-4 w-4" />
          <T es={"Novedades"} en={"What's new"} />
        </button>
      </nav>

      {activeTab === "changelog" ? <ChangelogView /> : <section className="overflow-hidden rounded-lg border border-line bg-bg-panel shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <FileText className="h-4 w-4 shrink-0 text-brand-500" />
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-ink-primary"><T es={"Manual integrado"} en={"Integrated manual"} /></h2>
              <p className="text-xs text-ink-secondary">
                <T es={"Usa el buscador interno, marca secciones como leídas y abre el HTML completo si necesitas compartirlo."} en={"Use the internal search engine, mark sections as read, and open the full HTML if you need to share it."} />
              </p>
            </div>
          </div>
          {topic && <Link className="btn-secondary shrink-0" to={MANUAL_DESTINATIONS[topic]}>
            {tr("Abrir comprobación", "Open check")}
          </Link>}
        </div>
        <iframe
          id="dagflow-user-guide"
          title={tr("Manual de usuario Dagflow", "Dagflow User Manual")}
          src={manualUrl}
          className="h-[calc(100vh-13rem)] min-h-[620px] w-full bg-bg-base"
        />
      </section>}
    </div>
  );
}
