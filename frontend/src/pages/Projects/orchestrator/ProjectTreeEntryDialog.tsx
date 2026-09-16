import { T, useTr } from "../../../lib/i18n";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, FilePlus2, FolderPen, Loader2, Pencil } from "lucide-react";

import { Modal } from "../../../components/Modal";
import type { ProjectOrchestratorTreeEntry } from "../../../lib/types";

const FILE_EXTENSIONS = [".py", ".sql", ".json", ".yaml", ".yml", ".toml", ".md", ".txt"];

export type ProjectTreeEntryDialogState =
  | { mode: "create"; parent: ProjectOrchestratorTreeEntry | null }
  | { mode: "rename"; entry: ProjectOrchestratorTreeEntry }
  | null;

export function ProjectTreeEntryDialog({
  state,
  busy,
  impactCount,
  error,
  onClose,
  onSubmit,
}: {
  state: ProjectTreeEntryDialogState;
  busy: boolean;
  impactCount: number;
  error: string | null;
  onClose: () => void;
  onSubmit: (name: string) => void;
}) {
  const tr = useTr();
  const [name, setName] = useState("");
  const creating = state?.mode === "create";
  const renamingFolder = state?.mode === "rename" && state.entry.kind === "directory";
  const title = creating
    ? "Crear archivo"
    : renamingFolder
      ? "Renombrar carpeta"
      : "Renombrar archivo";

  useEffect(() => {
    if (!state) return;
    setName(state.mode === "create" ? "nuevo_archivo.py" : state.entry.name);
  }, [state]);

  const location = useMemo(() => {
    if (!state) return "";
    if (state.mode === "create") return state.parent?.path || "Raíz del proyecto";
    const parts = state.entry.path.split("/");
    return parts.slice(0, -1).join("/") || "Raíz del proyecto";
  }, [state]);

  const applyExtension = (extension: string) => {
    const trimmed = name.trim();
    const base = (trimmed || "nuevo_archivo").replace(/\.[^./\\]+$/, "");
    setName(`${base}${extension}`);
  };

  const valid = name.trim().length > 0 && name.trim() !== "." && name.trim() !== "..";
  const Icon = creating ? FilePlus2 : renamingFolder ? FolderPen : Pencil;

  return (
    <Modal
      open={Boolean(state)}
      onClose={busy ? () => undefined : onClose}
      title={title}
      widthClassName="max-w-lg"
      closeOnBackdrop={!busy}
      closeOnEscape={!busy}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            <T es={"Cancelar"} en={"Cancel"} />
          </button>
          <button
            type="submit"
            form="project-tree-entry-form"
            className="btn-primary"
            disabled={!valid || busy}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
            {busy ? "Aplicando..." : creating ? tr("Crear archivo", "Create file") : tr("Guardar nombre", "Save name")}
          </button>
        </>
      }
    >
      <form
        id="project-tree-entry-form"
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid && !busy) onSubmit(name.trim());
        }}
      >
        <div className="rounded-md border border-line bg-bg-base/55 px-3 py-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            <T es={"Ubicación"} en={"Location"} />
          </div>
          <div className="mt-1 truncate font-mono text-xs text-ink-secondary" title={location}>
            {location}
          </div>
        </div>

        <label className="block">
          <span className="label">{renamingFolder ? tr("Nombre de la carpeta", "Folder name") : tr("Nombre y extensión", "Name and extension")}</span>
          <input
            className="input mt-1 font-mono"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={renamingFolder ? "nombre_carpeta" : "archivo.py"}
            autoFocus
            spellCheck={false}
            autoComplete="off"
          />
        </label>

        {!renamingFolder ? (
          <div>
            <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              <T es={"Extensiones habituales"} en={"Common extensions"} />
            </div>
            <div className="flex flex-wrap gap-2">
              {FILE_EXTENSIONS.map((extension) => (
                <button
                  key={extension}
                  type="button"
                  className="rounded border border-line bg-bg-input px-2.5 py-1 font-mono text-xs text-ink-secondary transition-colors hover:border-brand-400/60 hover:bg-brand-500/10 hover:text-brand-300"
                  onClick={() => applyExtension(extension)}
                >
                  {extension}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs leading-5 text-ink-muted">
              <T es={"Puedes escribir otra extensión de texto compatible. Dagflow bloqueará archivos binarios o sensibles."} en={"You can write another compatible text extension. Dagflow will block binary or sensitive files."} />
            </p>
          </div>
        ) : null}

        {impactCount > 0 ? (
          <div className="flex gap-3 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs leading-5 text-amber-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span><T es={"Este proyecto es compartido por"} en={"This project is shared by"} /> {impactCount} <T es={"nodo(s). El cambio será visible para todos."} en={"node(s). The change will be visible to everyone."} /></span>
          </div>
        ) : null}

        {error ? (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-300">
            {error}
          </div>
        ) : null}
      </form>
    </Modal>
  );
}
