import { T, useTr } from "../../lib/i18n";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ListOrdered, Pencil, Plus, Trash2 } from "lucide-react";

import { EmptyState } from "../../components/EmptyState";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Modal } from "../../components/Modal";
import { PageHeader } from "../../components/PageHeader";
import { useToast } from "../../components/Toast";
import { ExecutionQueuesApi } from "../../lib/api";
import { formatDate } from "../../lib/format";
import { isTunneledAccess, pollInterval } from "../../lib/networkProfile";
import type { ExecutionQueue } from "../../lib/types";

interface QueueFormState {
  name: string;
  description: string;
  workers: number;
  is_active: boolean;
}

function formFromQueue(queue: ExecutionQueue | null): QueueFormState {
  return {
    name: queue?.name ?? "",
    description: queue?.description ?? "",
    workers: queue?.workers ?? 1,
    is_active: queue?.is_active ?? true,
  };
}

function QueueForm({
  initial,
  onClose,
}: {
  initial: ExecutionQueue | null;
  onClose: () => void;
}) {
  const tr = useTr();
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<QueueFormState>(formFromQueue(initial));
  const [error, setError] = useState<string | null>(null);

  const set = <K extends keyof QueueFormState>(key: K, value: QueueFormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const save = useMutation({
    mutationFn: () => {
      const payload = {
        name: form.name.trim(),
        description: form.description.trim() || null,
        workers: Math.max(1, form.workers),
        is_active: form.is_active,
      };
      return initial
        ? ExecutionQueuesApi.update(initial.id, payload)
        : ExecutionQueuesApi.create(payload);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["execution-queues"] });
      toast.success(initial ? "Queue actualizada" : "Queue creada");
      onClose();
    },
    onError: (err: any) => {
      setError(err?.response?.data?.detail ?? err.message ?? "No se pudo guardar");
    },
  });

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        save.mutate();
      }}
    >
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_160px]">
        <div>
          <label className="label"><T es={"Nombre"} en={"Name"} /></label>
          <input
            className="input mt-1"
            value={form.name}
            onChange={(event) => set("name", event.target.value)}
            placeholder="python-workers"
            required
          />
        </div>
        <div>
          <label className="label"><T es={"Trabajadores"} en={"Workers"} /></label>
          <input
            type="number"
            min={1}
            max={500}
            className="input mt-1"
            value={form.workers}
            onChange={(event) => set("workers", Math.max(1, Number(event.target.value) || 1))}
            required
          />
        </div>
      </div>

      <div>
        <label className="label"><T es={"Descripción"} en={"Description"} /></label>
        <textarea
          className="input mt-1 min-h-[80px]"
          value={form.description}
          onChange={(event) => set("description", event.target.value)}
          placeholder={tr("Ruta nodos hacia una línea de workers con concurrencia propia.", "Routes nodes to a worker queue with its own concurrency.")}
        />
      </div>

      <label className="flex items-center gap-2 text-sm text-ink-primary">
        <input
          type="checkbox"
          checked={form.is_active}
          onChange={(event) => set("is_active", event.target.checked)}
        />
        <T es={"activa"} en={"active"} />
      </label>

      {error && (
        <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      <div className="flex justify-end gap-2 border-t border-line pt-4">
        <button type="button" className="btn-secondary" onClick={onClose}>
          <T es={"Cancelar"} en={"Cancel"} />
        </button>
        <button type="submit" className="btn-primary" disabled={save.isPending}>
          {save.isPending ? "Guardando..." : initial ? tr("Guardar", "Keep") : tr("Crear queue", "Create queue")}
        </button>
      </div>
    </form>
  );
}

export function QueuesList() {
  const tr = useTr();
  const qc = useQueryClient();
  const toast = useToast();
  const tunneledAccess = isTunneledAccess();
  const queues = useQuery({
    queryKey: ["execution-queues"],
    queryFn: ExecutionQueuesApi.list,
    refetchInterval: tunneledAccess ? false : pollInterval(5_000, 20_000),
    staleTime: tunneledAccess ? 5 * 60_000 : 30_000,
  });
  const [editing, setEditing] = useState<ExecutionQueue | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ExecutionQueue | null>(null);

  const remove = useMutation({
    mutationFn: ExecutionQueuesApi.remove,
    onSuccess: () => {
      setDeleteTarget(null);
      qc.invalidateQueries({ queryKey: ["execution-queues"] });
      toast.success(tr("Cola eliminada", "Queue deleted"));
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.detail ?? err.message ?? "No se pudo eliminar");
    },
  });

  return (
    <>
      <PageHeader
        title={tr("Colas / workers", "Queues / workers")}
        subtitle={tr("Rutas de ejecución para nodos con concurrencia dedicada.", "Execution paths for nodes with dedicated concurrency.")}
        actions={
          <button className="new-entity-btn" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" /> <T es={"Nueva queue"} en={"New queue"} />
          </button>
        }
      />

      {(queues.data ?? []).length === 0 ? (
        <EmptyState
          title={tr("Sin queues", "Without queues")}
          description={tr("Crea queues para enrutar nodos a workers dedicados por tipo de carga.", "Create queues to route nodes to dedicated workers by load type.")}
          action={
            <button className="new-entity-btn" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" /> <T es={"Crear queue"} en={"Create queue"} />
            </button>
          }
        />
      ) : (
        <div className="card overflow-hidden">
          <table className="min-w-full divide-y divide-line">
            <thead className="bg-bg-hover">
              <tr>
                <th className="table-th"><T es={"Cola"} en={"Line"} /></th>
                <th className="table-th"><T es={"Trabajadores"} en={"Workers"} /></th>
                <th className="table-th"><T es={"Actividad"} en={"Activity"} /></th>
                <th className="table-th"><T es={"Actualizada"} en={"Updated"} /></th>
                <th className="table-th text-right"><T es={"Acciones"} en={"Actions"} /></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line bg-bg-panel">
              {(queues.data ?? []).map((queue) => (
                <tr key={queue.id} className="hover:bg-bg-hover">
                  <td className="table-td">
                    <div className="flex items-center gap-2">
                      <ListOrdered className="h-4 w-4 text-brand-400" />
                      <span className="font-medium text-ink-primary">{queue.name}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {!queue.is_active && (
                        <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                          <T es={"inactiva"} en={"inactive"} />
                        </span>
                      )}
                      {queue.description && (
                        <span className="max-w-md truncate text-xs text-ink-secondary">
                          {queue.description}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="table-td text-ink-secondary">{queue.workers}</td>
                  <td className="table-td">
                    <div className="font-mono text-xs text-ink-secondary">
                      {queue.active_tasks} <T es={"activo ·"} en={"asset ·"} /> {queue.queued_tasks} <T es={"en cola"} en={"in queue"} />
                    </div>
                  </td>
                  <td className="table-td text-ink-secondary">{formatDate(queue.updated_at)}</td>
                  <td className="table-td text-right">
                    <button className="btn-ghost" onClick={() => setEditing(queue)}>
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      className="btn-ghost text-rose-600 hover:bg-rose-500/10"
                      onClick={() => setDeleteTarget(queue)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={creating || editing !== null}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
        title={editing ? tr(`Editar queue: ${editing.name}`, `Edit queue: ${editing.name}`) : "Nueva queue"}
      >
        <QueueForm
          initial={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
        />
      </Modal>
      <ConfirmDialog
        open={deleteTarget !== null}
        title={tr("Eliminar queue", "Delete queue")}
        description={
          deleteTarget
            ? tr(`Se eliminará "${deleteTarget.name}". Los nodos asignados deberán usar otra ruta de ejecución.`, `"${deleteTarget.name}" will be removed. The assigned nodes will have to use another execution path.`)
            : ""
        }
        confirmLabel={remove.isPending ? "Eliminando..." : tr("Eliminar", "Eliminate")}
        loading={remove.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) remove.mutate(deleteTarget.id);
        }}
      />
    </>
  );
}
