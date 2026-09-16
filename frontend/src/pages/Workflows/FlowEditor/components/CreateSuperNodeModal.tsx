import { T, useTr } from "../../../../lib/i18n";
import type { FormEventHandler, Ref } from "react";
import { Boxes } from "lucide-react";

import { Modal } from "../../../../components/Modal";

export interface CreateSuperNodeModalContext {
  formId: string;
  nameInputRef: Ref<HTMLInputElement>;
  nodeCount: number;
  onClose: () => void;
  onNameChange: (value: string) => void;
  onSubmit: FormEventHandler<HTMLFormElement>;
  open: boolean;
  value: string;
}

interface CreateSuperNodeModalProps {
  ctx: CreateSuperNodeModalContext;
}

export function CreateSuperNodeModal({ ctx }: CreateSuperNodeModalProps) {
  const tr = useTr();
  const {
    formId,
    nameInputRef,
    nodeCount,
    onClose,
    onNameChange,
    onSubmit,
    open,
    value,
  } = ctx;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tr("Crear super nodo", "Create super node")}
      widthClassName="max-w-md"
      footer={
        <>
          <button
            type="button"
            className="btn-secondary"
            onClick={onClose}
          >
            <T es={"Cancelar"} en={"Cancel"} />
          </button>
          <button
            type="submit"
            form={formId}
            className="btn-primary"
          >
            <Boxes className="h-4 w-4" />
            <T es={"Crear"} en={"Create"} />
          </button>
        </>
      }
    >
      <form id={formId} className="space-y-4" onSubmit={onSubmit}>
        <div className="space-y-1.5">
          <label className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
            <T es={"Nombre"} en={"Name"} />
          </label>
          <input
            ref={nameInputRef}
            value={value}
            onChange={(event) => onNameChange(event.target.value)}
            className="input h-10 text-sm"
            placeholder={tr("Nuevo super nodo", "New super node")}
          />
        </div>
        <div className="rounded-lg border border-line bg-bg-hover/35 px-3 py-2 text-xs leading-5 text-ink-secondary">
          <T es={"Se agruparán"} en={"They will be grouped"} /> {nodeCount} <T es={"nodos en un subflujo editable. Si dejas el nombre vacío se usará \"Nuevo super nodo\"."} en={"nodes in an editable subflow. If you leave the name empty, \"New super node\" will be used."} />
        </div>
      </form>
    </Modal>
  );
}
