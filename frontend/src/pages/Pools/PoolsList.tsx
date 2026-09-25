import { T, useTr } from "../../lib/i18n";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Gauge, Pencil, Plus, Trash2 } from "lucide-react";

import { EmptyState } from "../../components/EmptyState";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Modal } from "../../components/Modal";
import { PageHeader } from "../../components/PageHeader";
import { useToast } from "../../components/Toast";
import { ExecutionPoolsApi } from "../../lib/api";
import { formatDate } from "../../lib/format";
import { isTunneledAccess, pollInterval } from "../../lib/networkProfile";
import type { ExecutionPool } from "../../lib/types";

interface PoolFormState {
  name: string;
  description: string;
  slots: number;
  is_active: boolean;
}

function formFromPool(pool: ExecutionPool | null): PoolFormState {
  return {
    name: pool?.name ?? "",
    description: pool?.description ?? "",
    slots: pool?.slots ?? 1,
    is_active: pool?.is_active ?? true,
  };
}

function PoolForm({
  initial,
  onClose,
}: {
  initial: ExecutionPool | null;
  onClose: () => void;
}) {
  const tr = useTr();
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<PoolFormState>(formFromPool(initial));
  const [error, setError] = useState<string | null>(null);

  const set = <K extends keyof PoolFormState>(key: K, value: PoolFormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const save = useMutation({
    mutationFn: () => {
      const payload = {
        name: form.name.trim(),
        description: form.description.trim() || null,
        slots: Math.max(1, form.slots),
        is_active: form.is_active,
      };
      return initial
        ? ExecutionPoolsApi.update(initial.id, payload)
        : ExecutionPoolsApi.create(payload);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["execution-pools"] });
      toast.success(initial ? "Pool actualizado" : "Pool creado");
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
            placeholder="impala-heavy"
            required
          />
        </div>
        <div>
          <label className="label"><T es={"Tragamonedas"} en={"Slots"} /></label>
          <input
            type="number"
            min={1}
            max={500}
            className="input mt-1"
            value={form.slots}
            onChange={(event) => set("slots", Math.max(1, Number(event.target.value) || 1))}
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
          placeholder={tr("Limita jobs pesados, conexiones externas o recursos compartidos.", "Limits heavy jobs, external connections, or shared resources.")}
        />
      </div>

      <label className="flex items-center gap-2 text-sm text-ink-primary">
        <input
          type="checkbox"
          checked={form.is_active}
          onChange={(event) => set("is_active", event.target.checked)}
        />
        <T es={"Activo"} en={"Active"} />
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
          {save.isPending ? "Guardando..." : initial ? tr("Guardar", "Keep") : tr("Crear pool", "Create pool")}
        </button>
      </div>
    </form>
  );
}

export function PoolsList() {
  const tr = useTr();
  const qc = useQueryClient();
  const toast = useToast();
  const tunneledAccess = isTunneledAccess();
  const pools = useQuery({
    queryKey: ["execution-pools"],
    queryFn: ExecutionPoolsApi.list,
    refetchInterval: tunneledAccess ? false : pollInterval(5_000, 20_000),
    staleTime: tunneledAccess ? 5 * 60_000 : 30_000,
  });
  const [editing, setEditing] = useState<ExecutionPool | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ExecutionPool | null>(null);

  const remove = useMutation({
    mutationFn: ExecutionPoolsApi.remove,
    onSuccess: () => {
      setDeleteTarget(null);
      qc.invalidateQueries({ queryKey: ["execution-pools"] });
      toast.success(tr("Pool eliminado", "Pool removed"));
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.detail ?? err.message ?? "No se pudo eliminar");
    },
  });

  return (
    <>
      <PageHeader
        title={tr("Pools de ejecución", "Execution pools")}
        subtitle={tr("Límites de concurrencia para proteger recursos compartidos.", "Concurrency limits to protect shared resources.")}
        actions={
          <button className="new-entity-btn" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" /> <T es={"Nuevo pool"} en={"New pool"} />
          </button>
        }
      />

      {(pools.data ?? []).length === 0 ? (
        <EmptyState
          title={tr("Sin pools", "No pools")}
          description={tr("Crea pools para limitar cuántos nodos pueden usar un recurso al mismo tiempo.", "Create pools to limit how many nodes can use a resource at the same time.")}
          action={
            <button className="new-entity-btn" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" /> <T es={"Crear pool"} en={"Create pool"} />
            </button>
          }
        />
      ) : (
        <div className="card overflow-hidden">
          <table className="min-w-full divide-y divide-line">
            <thead className="bg-bg-hover">
              <tr>
                <th className="table-th"><T es={"Piscina"} en={"Pool"} /></th>
                <th className="table-th"><T es={"Uso"} en={"Use"} /></th>
                <th className="table-th"><T es={"Tragamonedas"} en={"Slots"} /></th>
                <th className="table-th"><T es={"Actualizado"} en={"Updated"} /></th>
                <th className="table-th text-right"><T es={"Acciones"} en={"Actions"} /></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line bg-bg-panel">
              {(pools.data ?? []).map((pool) => {
                const usage = Math.min(100, Math.round((pool.used_slots / pool.slots) * 100));
                return (
                  <tr key={pool.id} className="hover:bg-bg-hover">
                    <td className="table-td">
                      <div className="flex items-center gap-2">
                        <Gauge className="h-4 w-4 text-brand-400" />
                        <span className="font-medium text-ink-primary">{pool.name}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {!pool.is_active && (
                          <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                            <T es={"inactivo"} en={"idle"} />
                          </span>
                        )}
                        {pool.description && (
                          <span className="max-w-md truncate text-xs text-ink-secondary">
                            {pool.description}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="table-td">
                      <div className="h-2 w-40 overflow-hidden rounded-full bg-bg-hover">
                        <div className="h-full rounded-full bg-brand-500" style={{ width: `${usage}%` }} />
                      </div>
                      <div className="mt-1 font-mono text-xs text-ink-secondary">
                        {pool.used_slots}/{pool.slots}
                      </div>
                    </td>
                    <td className="table-td text-ink-secondary">{pool.slots}</td>
                    <td className="table-td text-ink-secondary">{formatDate(pool.updated_at)}</td>
                    <td className="table-td text-right">
                      <button className="btn-ghost" onClick={() => setEditing(pool)}>
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        className="btn-ghost text-rose-600 hover:bg-rose-500/10"
                        onClick={() => setDeleteTarget(pool)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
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
        title={editing ? tr(`Editar pool: ${editing.name}`, `Edit pool: ${editing.name}`) : "Nuevo pool"}
      >
        <PoolForm
          initial={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
        />
      </Modal>
      <ConfirmDialog
        open={deleteTarget !== null}
        title={tr("Eliminar pool", "Delete pool")}
        description={
          deleteTarget
            ? tr(`Se eliminará "${deleteTarget.name}". Los nodos asignados podrían quedar sin límite de concurrencia.`, `"${deleteTarget.name}" will be removed. The assigned nodes could be left without a concurrency limit.`)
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
