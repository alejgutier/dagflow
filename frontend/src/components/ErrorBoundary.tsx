import { T } from "../lib/i18n";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

interface ErrorBoundaryState {
  error: Error | null;
}

function isRecoverableChunkError(error: Error | null) {
  const message = String(error?.message ?? "");
  return /Importing a module script failed|Failed to fetch dynamically imported module|Loading chunk|ChunkLoadError|dynamically imported module|Unable to preload|interrupción del túnel|tardó demasiado|conexión del túnel/i.test(message);
}

export class ErrorBoundary extends Component<
  { children: ReactNode; label?: string },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Dagflow UI error", { error, info, label: this.props.label });
  }

  render() {
    if (!this.state.error) return this.props.children;
    const recoverable = isRecoverableChunkError(this.state.error);
    const title = recoverable ? "La sección no terminó de cargar" : "No se pudo mostrar esta pantalla";
    const description = recoverable
      ? "La conexión interrumpió la descarga de esta vista. Intenta de nuevo; tu sesión y tus cambios guardados se mantienen."
      : "Dagflow protegió la pantalla para evitar una caída visual. Puedes intentar de nuevo o recargar si continúa.";
    return (
      <div className="flex min-h-[320px] items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 p-6 text-center">
        <div className="max-w-lg">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg border border-amber-500/35 bg-bg-panel text-amber-300">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-ink-primary">
            {title}
          </h2>
          <p className="mt-2 text-sm text-ink-secondary">
            {description}
          </p>
          <details className="mt-3 rounded-md border border-line bg-bg-base p-2 text-left text-xs text-ink-muted">
            <summary className="cursor-pointer font-semibold text-ink-secondary">
              <T es={"Detalle técnico"} en={"Technical detail"} />
            </summary>
            <pre className="mt-2 max-h-28 overflow-auto whitespace-pre-wrap">
              {this.state.error.message}
            </pre>
          </details>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              className="btn-primary"
              onClick={() => this.setState({ error: null })}
            >
              <RefreshCw className="h-4 w-4" />
              <T es={"Intentar de nuevo"} en={"try again"} />
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => window.location.reload()}
            >
              <T es={"Recargar Dagflow"} en={"Reload Dagflow"} />
            </button>
          </div>
        </div>
      </div>
    );
  }
}
