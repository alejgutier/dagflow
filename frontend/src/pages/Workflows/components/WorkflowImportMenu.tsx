import { type RefObject } from "react";
import { Boxes, ChevronDown, FolderOpen, GitBranch, Upload } from "lucide-react";

interface WorkflowImportMenuProps {
  fileInputRef: RefObject<HTMLInputElement>;
  projectFileInputRef: RefObject<HTMLInputElement>;
  projectFolderInputRef: RefObject<HTMLInputElement>;
  menuRef: RefObject<HTMLDivElement>;
  open: boolean;
  busy: boolean;
  importingLabel: string;
  onOpenChange: (open: boolean | ((current: boolean) => boolean)) => void;
  onImportJson: (file: File) => void;
  onImportProjectZip: (file: File) => void;
  onImportProjectFolder: (files: FileList | null) => void;
  onOpenAzureImport: () => void;
  tr: (es: string, en: string) => string;
}

export function WorkflowImportMenu({
  fileInputRef,
  projectFileInputRef,
  projectFolderInputRef,
  menuRef,
  open,
  busy,
  importingLabel,
  onOpenChange,
  onImportJson,
  onImportProjectZip,
  onImportProjectFolder,
  onOpenAzureImport,
  tr,
}: WorkflowImportMenuProps) {
  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onImportJson(file);
          event.target.value = "";
        }}
      />
      <input
        ref={projectFileInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onImportProjectZip(file);
          event.target.value = "";
        }}
      />
      <input
        ref={projectFolderInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(event) => {
          onImportProjectFolder(event.target.files);
          event.target.value = "";
        }}
      />
      <div className="relative" ref={menuRef}>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => onOpenChange((current) => !current)}
          disabled={busy}
          aria-haspopup="menu"
          aria-expanded={open}
        >
          <Upload className="h-4 w-4" />
          {busy ? importingLabel : tr("Importar", "Import")}
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
        {open ? (
          <div
            className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-xl border border-line bg-bg-panel p-1.5 shadow-modal"
            role="menu"
          >
            <button
              type="button"
              className="flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left transition hover:bg-bg-base"
              onClick={() => {
                onOpenChange(false);
                fileInputRef.current?.click();
              }}
              role="menuitem"
            >
              <Upload className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
              <span className="min-w-0">
                <span className="block text-sm font-bold text-ink-primary">JSON</span>
                <span className="block text-xs leading-5 text-ink-muted">
                  {tr("Snapshot rápido de un flujo Dagflow.", "Quick snapshot of one Dagflow workflow.")}
                </span>
              </span>
            </button>
            <button
              type="button"
              className="flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left transition hover:bg-bg-base"
              onClick={() => {
                onOpenChange(false);
                projectFileInputRef.current?.click();
              }}
              role="menuitem"
            >
              <Boxes className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
              <span className="min-w-0">
                <span className="block text-sm font-bold text-ink-primary">
                  {tr("Proyecto Dagflow ZIP", "Dagflow Project ZIP")}
                </span>
                <span className="block text-xs leading-5 text-ink-muted">
                  {tr("Importa la estructura versionable empaquetada.", "Import a packaged versionable project.")}
                </span>
              </span>
            </button>
            <button
              type="button"
              className="flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left transition hover:bg-bg-base"
              onClick={() => {
                onOpenChange(false);
                projectFolderInputRef.current?.click();
              }}
              role="menuitem"
            >
              <FolderOpen className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
              <span className="min-w-0">
                <span className="block text-sm font-bold text-ink-primary">
                  {tr("Carpeta Dagflow", "Dagflow folder")}
                </span>
                <span className="block text-xs leading-5 text-ink-muted">
                  {tr("Lee una carpeta con dagflow.yaml y pasos.", "Read a folder with dagflow.yaml and steps.")}
                </span>
              </span>
            </button>
            <button
              type="button"
              className="flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left transition hover:bg-bg-base"
              onClick={() => {
                onOpenChange(false);
                onOpenAzureImport();
              }}
              role="menuitem"
            >
              <GitBranch className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
              <span className="min-w-0">
                <span className="block text-sm font-bold text-ink-primary">Azure DevOps</span>
                <span className="block text-xs leading-5 text-ink-muted">
                  {tr("Clona repo, rama y ruta; luego resuelves recursos.", "Clone repo, branch, and path; then resolve resources.")}
                </span>
              </span>
            </button>
          </div>
        ) : null}
      </div>
    </>
  );
}
