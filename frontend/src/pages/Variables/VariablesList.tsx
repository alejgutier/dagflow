import { T, useTr } from "../../lib/i18n";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Braces, Pencil, Plus, Trash2 } from "lucide-react";

import { EmptyState } from "../../components/EmptyState";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Modal } from "../../components/Modal";
import { PageHeader } from "../../components/PageHeader";
import { useToast } from "../../components/Toast";
import { VariablesApi } from "../../lib/api";
import { formatDate } from "../../lib/format";
import { isTunneledAccess } from "../../lib/networkProfile";
import { isReservedVariableKey } from "../../lib/variables";
import type { GlobalVariable } from "../../lib/types";

interface VariableFormState {
  key: string;
  value: string;
  is_active: boolean;
}

function formFromVariable(variable: GlobalVariable | null): VariableFormState {
  return {
    key: variable?.key ?? "",
    value: variable?.value ?? "",
    is_active: variable?.is_active ?? true,
  };
}

function VariableForm({
  initial,
  onClose,
}: {
  initial: GlobalVariable | null;
  onClose: () => void;
}) {
  const tr = useTr();
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<VariableFormState>(formFromVariable(initial));
  const [error, setError] = useState<string | null>(null);

  const set = <K extends keyof VariableFormState>(key: K, value: VariableFormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const save = useMutation({
    mutationFn: () => {
      const payload = {
        key: form.key.trim(),
        value: form.value,
        description: null,
        is_active: form.is_active,
      };
      return initial
        ? VariablesApi.update(initial.id, payload)
        : VariablesApi.create(payload);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["variables"] });
      toast.success(initial ? "Variable actualizada" : "Variable creada");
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
        if (isReservedVariableKey(form.key.trim())) {
          setError("Ese nombre está reservado para variables internas de Dagflow. Usa otro nombre, por ejemplo url_sitio o ruta_base.");
          return;
        }
        save.mutate();
      }}
    >
      <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-sm text-sky-700 dark:text-sky-200">
        <T es={"EE.UU"} en={"USA"} /> <code className="font-mono">***MI_VARIABLE</code> <T es={"dentro de la configuración de cualquier nodo. Para contraseñas o tokens usa la Bóveda. Las variables"} en={"within the configuration of any node. For passwords or tokens use the Vault. The variables"} /> <code className="font-mono"><T es={"***bucle.*"} en={"***loop.*"} /></code> <T es={"son internas del nodo Loop Start."} en={"They are internal to the Loop Start node."} />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <label className="label"><T es={"Llave"} en={"Key"} /></label>
          <input
            className="input-mono mt-1"
            value={form.key}
            onChange={(event) => set("key", event.target.value)}
            placeholder="ENV_NAME"
            pattern="^[A-Za-z_][A-Za-z0-9_.-]{0,127}$"
            required
          />
          <p className="mt-1 text-xs text-ink-secondary">
            <T es={"Letras, números, punto, guion y guion bajo. Debe iniciar con letra o guion bajo."} en={"Letters, numbers, period, hyphen and underscore. It must begin with a letter or underscore."} />
          </p>
        </div>
        <div>
          <label className="label"><T es={"Estado"} en={"Status"} /></label>
          <label className="mt-2 flex items-center gap-2 text-sm text-ink-primary">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(event) => set("is_active", event.target.checked)}
            />
            <T es={"activa"} en={"active"} />
          </label>
        </div>
      </div>

      <div>
        <label className="label"><T es="Valor" en="Value" /></label>
        <textarea
          className="input-mono mt-1 min-h-[120px]"
          value={form.value}
          onChange={(event) => set("value", event.target.value)}
          required
        />
      </div>

      {error && (
        <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
          {error}
        </div>
      )}

      <div className="flex justify-end gap-2 border-t border-line pt-4">
        <button type="button" className="btn-secondary" onClick={onClose}>
          <T es={"Cancelar"} en={"Cancel"} />
        </button>
        <button type="submit" className="btn-primary" disabled={save.isPending}>
          {save.isPending ? "Guardando..." : initial ? tr("Guardar", "Keep") : tr("Crear variable", "Create variable")}
        </button>
      </div>
    </form>
  );
}

export function VariablesList() {
  const tr = useTr();
  const qc = useQueryClient();
  const toast = useToast();
  const tunneledAccess = isTunneledAccess();
  const variables = useQuery({
    queryKey: ["variables"],
    queryFn: VariablesApi.list,
    staleTime: tunneledAccess ? 5 * 60_000 : 30_000,
  });
  const [editing, setEditing] = useState<GlobalVariable | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<GlobalVariable | null>(null);

  const remove = useMutation({
    mutationFn: VariablesApi.remove,
    onSuccess: () => {
      setDeleteTarget(null);
      qc.invalidateQueries({ queryKey: ["variables"] });
      toast.success(tr("Variable eliminada", "Variable deleted"));
    },
  });

  return (
    <>
      <PageHeader
        title={tr("Variables", "Variables")}
        subtitle={tr("Valores no secretos reutilizables con ***nombre. Loop Start crea ***loop.item, ***loop.index, ***loop.total y, en fechas, ***loop.year, ***loop.month y ***loop.day.", "Reusable non-secret values ​​with ***name. Loop Start creates ***loop.item, ***loop.index, ***loop.total, and dates ***loop.year, ***loop.month, and ***loop.day.")}
        actions={
          <button className="new-entity-btn" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" /> <T es={"Nueva variable"} en={"New variable"} />
          </button>
        }
      />

      {(variables.data ?? []).length === 0 ? (
        <EmptyState
          title={tr("Sin variables", "No variables")}
          description={tr("Crea variables para parametrizar rutas, ambientes, tablas o flags sin editar cada nodo.", "Create variables to parameterize routes, environments, tables or flags without editing each node.")}
          action={
            <button className="new-entity-btn" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" /> <T es={"Crear variable"} en={"Create variable"} />
            </button>
          }
        />
      ) : (
        <div className="card overflow-hidden">
          <table className="min-w-full divide-y divide-line">
            <thead className="bg-bg-hover">
              <tr>
                <th className="table-th"><T es={"Llave"} en={"Key"} /></th>
                <th className="table-th"><T es="Valor" en="Value" /></th>
                <th className="table-th"><T es={"Uso"} en={"Use"} /></th>
                <th className="table-th"><T es={"Actualizada"} en={"Updated"} /></th>
                <th className="table-th text-right"><T es={"Acciones"} en={"Actions"} /></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line bg-bg-panel">
              {(variables.data ?? []).map((variable) => (
                <tr key={variable.id} className="hover:bg-bg-hover">
                  <td className="table-td">
                    <div className="flex items-center gap-2">
                      <Braces className="h-4 w-4 text-sky-400" />
                      <span className="font-mono text-sm text-ink-primary">{variable.key}</span>
                    </div>
                    {!variable.is_active && (
                      <span className="mt-1 inline-flex rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                        <T es={"inactiva"} en={"inactive"} />
                      </span>
                    )}
                  </td>
                  <td className="table-td">
                    <div className="max-w-sm truncate font-mono text-xs text-ink-secondary">
                      {variable.value}
                    </div>
                  </td>
                  <td className="table-td">
                    <code className="rounded border border-line bg-bg-hover px-2 py-1 font-mono text-xs text-sky-700 dark:text-sky-200">
                      ***{variable.key}
                    </code>
                  </td>
                  <td className="table-td text-ink-secondary">{formatDate(variable.updated_at)}</td>
                  <td className="table-td text-right">
                    <button className="btn-ghost" onClick={() => setEditing(variable)}>
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      className="btn-ghost text-rose-600 hover:bg-rose-500/10"
                      onClick={() => setDeleteTarget(variable)}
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
        title={editing ? tr(`Editar variable: ${editing.key}`, `Edit variable: ${editing.key}`) : tr("Nueva variable", "New variable")}
      >
        <VariableForm
          initial={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
        />
      </Modal>
      <ConfirmDialog
        open={deleteTarget !== null}
        title={tr("Eliminar variable", "Delete variable")}
        description={
          deleteTarget
            ? tr(`Se eliminará "${deleteTarget.key}". Los flujos que la usen podrían requerir ajuste.`, `"${deleteTarget.key}" will be removed. Flows that use it may require adjustment.`)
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
