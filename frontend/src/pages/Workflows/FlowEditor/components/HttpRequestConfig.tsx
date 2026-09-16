import { T } from "../../../../lib/i18n";
import { Globe, X } from "lucide-react";

import { entriesToMapping, mappingEntries } from "../nodeConfig/etlConfig";

type Translate = (es: string, en: string) => string;

interface HttpRequestConfigProps {
  config: Record<string, unknown>;
  setCfg: (key: string, value: unknown) => void;
  tr: Translate;
}

export function HttpRequestConfig({ config, setCfg, tr }: HttpRequestConfigProps) {
  const method = String(config.method ?? "GET").toUpperCase();
  const url = String(config.url ?? "").trim();
  const bodyValue =
    config.body == null
      ? ""
      : typeof config.body === "string"
        ? config.body
        : JSON.stringify(config.body, null, 2);
  const headerRows = mappingEntries(config.headers);
  const methods = ["GET", "POST", "PUT", "PATCH", "DELETE"];

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-line bg-bg-panel p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="rounded-lg border border-cyan-300/40 bg-cyan-500/10 p-2 text-cyan-600 dark:text-cyan-200">
              <Globe className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-ink-primary"><T es={"solicitud HTTP"} en={"HTTP request"} /></div>
              <p className="mt-1 text-xs text-ink-secondary">
                {tr(
                  "Configura una llamada externa con método, URL, headers y payload.",
                  "Configure an external call with method, URL, headers, and payload.",
                )}
              </p>
            </div>
          </div>
          <span
            className={
              "rounded-md border px-2 py-1 text-xs font-semibold " +
              (url
                ? "border-emerald-300/70 bg-emerald-50 text-emerald-800 dark:border-emerald-500/35 dark:bg-emerald-500/10 dark:text-emerald-200"
                : "border-amber-300/70 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200")
            }
          >
            {url ? tr("Endpoint listo", "Endpoint ready") : tr("Falta URL", "URL missing")}
          </span>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {methods.map((item) => (
            <button
              key={item}
              type="button"
              className={
                "rounded-lg border px-3 py-2 font-mono text-xs font-bold transition " +
                (method === item
                  ? "border-cyan-400/60 bg-cyan-500/10 text-cyan-700 dark:text-cyan-100"
                  : "border-line bg-bg-input text-ink-secondary hover:bg-bg-hover")
              }
              onClick={() => setCfg("method", item)}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label className="label">URL</label>
        <input
          className="input-mono mt-1"
          value={String(config.url ?? "")}
          onChange={(event) => setCfg("url", event.target.value)}
          placeholder="https://api.empresa.com/recurso"
        />
      </div>

      <div className="rounded-xl border border-line bg-bg-hover/20 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="label">{tr("Headers", "Headers")}</label>
          <span className="rounded-md border border-line bg-bg-input px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
            {Math.max(0, headerRows.length - 1)} {tr("activo(s)", "active")}
          </span>
        </div>
        <div className="mt-3 space-y-2">
          {headerRows.map((item, index, rows) => (
            <div key={index} className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)_auto]">
              <input
                className="input-mono"
                value={item.left}
                onChange={(event) => {
                  const next = rows.map((row, rowIndex) =>
                    rowIndex === index ? { ...row, left: event.target.value } : row,
                  );
                  setCfg("headers", entriesToMapping(next));
                }}
                placeholder="Authorization"
              />
              <input
                className="input-mono"
                value={item.right}
                onChange={(event) => {
                  const next = rows.map((row, rowIndex) =>
                    rowIndex === index ? { ...row, right: event.target.value } : row,
                  );
                  setCfg("headers", entriesToMapping(next));
                }}
                placeholder="Bearer $token"
              />
              <button
                type="button"
                className="btn-secondary h-9 px-2"
                onClick={() => setCfg("headers", entriesToMapping(rows.filter((_, rowIndex) => rowIndex !== index)))}
                disabled={!item.left && !item.right}
                title={tr("Quitar header", "Remove header")}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      </div>

      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="label">{tr("Body", "Body")}</label>
          <span className="rounded-md border border-line bg-bg-input px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
            {bodyValue.trim() ? tr("JSON/texto", "JSON/text") : tr("vacío", "empty")}
          </span>
        </div>
        <textarea
          className="input-mono mt-1 min-h-[150px]"
          rows={6}
          value={bodyValue}
          onChange={(event) => {
            const value = event.target.value;
            try {
              setCfg("body", value ? JSON.parse(value) : null);
            } catch {
              setCfg("body", value);
            }
          }}
          placeholder='{"fecha": "$fechahoy"}'
        />
        <div className="helper">
          {tr(
            "Si el contenido es JSON válido se guarda como objeto; si no, se conserva como texto.",
            "Valid JSON is stored as an object; otherwise it is kept as text.",
          )}
        </div>
      </div>
    </div>
  );
}
