import { updateSecretMetadata } from "../../lib/secretQueries";
import { T, useTr } from "../../lib/i18n";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Clock3,
  GitBranch,
  KeyRound,
  Map,
  Pencil,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from "lucide-react";

import { EmptyState } from "../../components/EmptyState";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Modal } from "../../components/Modal";
import { PageLoading } from "../../components/PageLoading";
import { PageHeader } from "../../components/PageHeader";
import { useToast } from "../../components/Toast";
import { SecretsApi } from "../../lib/api";
import { formatDate } from "../../lib/format";
import { useLanguage } from "../../lib/i18n";
import { isTunneledAccess } from "../../lib/networkProfile";
import type { Secret, SecretVaultSnapshot, SecretVaultStatus } from "../../lib/types";

interface SecretFormState {
  name: string;
  value: string;
  is_active: boolean;
}

const FALLBACK_VAULT_STATUS: SecretVaultStatus = {
  configured: false,
  cipher: "unknown",
  key_count: 0,
};

function formFromSecret(secret: Secret | null): SecretFormState {
  return {
    name: secret?.name ?? "",
    value: "",
    is_active: secret?.is_active ?? true,
  };
}

function SecretForm({
  initial,
  onClose,
}: {
  initial: Secret | null;
  onClose: () => void;
}) {
  const tr = useTr();
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<SecretFormState>(formFromSecret(initial));
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => {
      const payload = {
        name: form.name.trim(),
        description: null,
        is_active: form.is_active,
        value: form.value,
      };
      if (initial) {
        return SecretsApi.update(initial.id, {
          name: payload.name,
          description: payload.description,
          is_active: payload.is_active,
          ...(payload.value ? { value: payload.value } : {}),
        });
      }
      return SecretsApi.create(payload);
    },
    onSuccess: (secret) => {
      updateSecretMetadata(qc, secret);
      qc.invalidateQueries({ queryKey: ["secrets"] });
      qc.invalidateQueries({ queryKey: ["secrets-vault"] });
      qc.invalidateQueries({ queryKey: ["secrets-vault-status"] });
      toast.success(initial ? "Secreto actualizado" : "Secreto creado");
      onClose();
    },
    onError: (err: any) => {
      setError(err?.response?.data?.detail ?? err.message ?? "No se pudo guardar");
    },
  });

  const set = <K extends keyof SecretFormState>(key: K, value: SecretFormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        save.mutate();
      }}
    >
      <div>
        <label className="label"><T es={"Nombre"} en={"Name"} /></label>
        <input
          className="input mt-1"
          value={form.name}
          onChange={(event) => set("name", event.target.value)}
          placeholder="api-key"
          required
        />
      </div>
      <div>
        <label className="label">
          <T es="Valor" en="Value" /> {initial ? <T es="(deja vacío para conservar el actual)" en="(leave empty to keep the current value)" /> : null}
        </label>
        <input
          className="input-mono mt-1"
          type="password"
          value={form.value}
          onChange={(event) => set("value", event.target.value)}
          required={!initial}
          autoComplete="new-password"
        />
        <div className="helper"><T es={"El valor queda cifrado y no se vuelve a mostrar."} en={"The value is encrypted and is not displayed again."} /></div>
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
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onClose}>
          <T es={"Cancelar"} en={"Cancel"} />
        </button>
        <button className="btn-primary" disabled={save.isPending}>
          {save.isPending ? "Guardando..." : tr("Guardar secreto", "keep secret")}
        </button>
      </div>
    </form>
  );
}

function SecretPreview() {
  return (
    <div className="relative h-32 overflow-hidden rounded-xl border border-line bg-bg-base">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,rgb(var(--ink-muted)_/_0.16)_1px,transparent_0)] [background-size:18px_18px]" />
      <div className="absolute inset-0 bg-gradient-to-br from-brand-500/10 via-transparent to-emerald-500/10" />

      <div className="absolute left-4 top-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
        <ShieldCheck className="h-6 w-6" />
      </div>

      <div className="absolute bottom-4 left-4 right-4 rounded-xl border border-line bg-bg-panel/90 p-3">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">
          <KeyRound className="h-3.5 w-3.5 text-brand-700 dark:text-brand-300" />
          <T es={"Secreto protegido"} en={"Protected secret"} />
        </div>
        <div className="mt-2 flex items-center gap-1.5">
          {Array.from({ length: 12 }).map((_, index) => (
            <span
              key={index}
              className="h-2 w-2 rounded-full bg-brand-300/70"
              style={{ opacity: index % 3 === 0 ? 0.95 : 0.45 }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export function SecretsVault() {
  const tr = useTr();
  const qc = useQueryClient();
  const toast = useToast();
  const { language } = useLanguage();
  const text = (es: string, en: string) => (language === "en" ? en : es);
  const tunneledAccess = isTunneledAccess();
  const cachedSecrets = qc.getQueryData<Secret[]>(["secrets"]);
  const cachedVaultStatus = qc.getQueryData<SecretVaultStatus>(["secrets-vault-status"]);
  const vault = useQuery({
    queryKey: ["secrets-vault"],
    queryFn: SecretsApi.vault,
    staleTime: 0,
    placeholderData:
      cachedSecrets || cachedVaultStatus
        ? {
            secrets: cachedSecrets ?? [],
            status: cachedVaultStatus ?? FALLBACK_VAULT_STATUS,
          }
        : undefined,
    refetchOnWindowFocus: true,
  });
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Secret | null>(null);
  const [usageSecret, setUsageSecret] = useState<Secret | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Secret | null>(null);
  useEffect(() => {
    if (!vault.data) return;
    const snapshot = vault.data as Partial<SecretVaultSnapshot>;
    if (Array.isArray(snapshot.secrets)) qc.setQueryData(["secrets"], snapshot.secrets);
    if (snapshot.status) qc.setQueryData(["secrets-vault-status"], snapshot.status);
  }, [qc, vault.data]);

  const snapshot = vault.data as Partial<SecretVaultSnapshot> | undefined;
  const secretList = Array.isArray(snapshot?.secrets) ? snapshot.secrets : cachedSecrets ?? [];
  const vaultStatus = snapshot?.status ?? cachedVaultStatus ?? FALLBACK_VAULT_STATUS;
  const initialLoading = vault.isLoading && !vault.data && secretList.length === 0;
  const activeCount = secretList.filter((secret) => secret.is_active).length;
  const usedCount = secretList.filter((secret) => Boolean(secret.last_used_at)).length;
  const usage = useQuery({
    queryKey: ["secret-usage", usageSecret?.id],
    queryFn: () => SecretsApi.usage(usageSecret!.id),
    enabled: Boolean(usageSecret),
    staleTime: tunneledAccess ? 5 * 60_000 : 30_000,
  });

  const remove = useMutation({
    mutationFn: SecretsApi.remove,
    onSuccess: (_, id) => {
      updateSecretMetadata(qc, id);
      setDeleteTarget(null);
      qc.invalidateQueries({ queryKey: ["secrets"] });
      qc.invalidateQueries({ queryKey: ["secrets-vault"] });
      qc.invalidateQueries({ queryKey: ["secrets-vault-status"] });
      toast.success(tr("Secreto eliminado", "Secret removed"));
    },
    onError: (err: any) =>
      toast.error(tr("No se pudo eliminar", "Could not delete"), err?.response?.data?.detail ?? err.message),
  });

  return (
    <>
      <PageHeader
        title={text(tr("Bóveda", "Vault"), "Vault")}
        subtitle={text(
          tr("Centraliza credenciales sensibles sin exponerlas otra vez en pantalla.", "Centralize sensitive credentials without exposing them again on the screen."),
          "Centralize sensitive credentials without exposing them again on screen.",
        )}
        actions={
          <button className="new-entity-btn" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" />
            {text("Nuevo secreto", "New secret")}
          </button>
        }
      />

      {vaultStatus && !vaultStatus.configured && (
        <div className="mb-4 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
          {text(tr("La bóveda requiere configurar", "Vault requires configuration"), "The vault requires")} <code>SECRET_VAULT_KEYS</code>{" "}
          {text(tr("en el entorno de Dagflow antes de crear o rotar secretos.", "in the Dagflow environment before creating or rotating secrets."), "in the Dagflow environment before creating or rotating secrets.")}
        </div>
      )}

      {vault.isError && (
        <div className="mb-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {text(
            tr("No se pudo sincronizar la bóveda. La pantalla sigue disponible con los datos en caché.", "The vault could not be synchronized. The screen is still available with cached data."),
            "The vault could not be synchronized. The screen remains available with cached data.",
          )}
        </div>
      )}

      {initialLoading ? (
        <PageLoading
          variant="panel"
          title={text(tr("Cargando bóveda", "Loading vault"), "Loading vault")}
          description={text(tr("Preparando secretos, rotación y mapa de uso.", "Preparing secrets, rotation and usage map."), "Preparing secrets, rotation, and usage map.")}
        />
      ) : secretList.length === 0 ? (
        <EmptyState
          title={text(tr("Sin secretos todavía", "No secrets yet"), "No secrets yet")}
          description={text(
            tr("Guarda tokens, client secrets o claves que luego usarán tus conexiones y nodos.", "Save tokens, client secrets or keys that your connections and nodes will later use."),
            "Store tokens, client secrets, or keys that connections and nodes will use later.",
          )}
          action={
            <button className="new-entity-btn" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" /> {text(tr("Crear secreto", "Create secret"), "Create secret")}
            </button>
          }
        />
      ) : (
        <div className="space-y-5">
          <section className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="rounded-2xl border border-line bg-bg-panel p-4 shadow-card">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-500/10 text-brand-700 dark:text-brand-300">
                  <KeyRound className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-2xl font-bold text-ink-primary">{secretList.length}</div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    <T es={"Secretos"} en={"Secrets"} />
                  </div>
                </div>
              </div>
            </div>
            <div className="rounded-2xl border border-line bg-bg-panel p-4 shadow-card">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-2xl font-bold text-ink-primary">{activeCount}</div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    <T es={"Activos"} en={"Assets"} />
                  </div>
                </div>
              </div>
            </div>
            <div className="rounded-2xl border border-line bg-bg-panel p-4 shadow-card">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/10 text-sky-700 dark:text-sky-300">
                  <Map className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-2xl font-bold text-ink-primary">{usedCount}</div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    <T es={"Con uso"} en={"With use"} />
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section
            className="grid justify-start gap-4"
            style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 320px), 390px))" }}
          >
            {secretList.map((secret) => (
              <article
                key={secret.id}
                className="group overflow-hidden rounded-2xl border border-line bg-bg-panel shadow-card transition-all duration-200 hover:-translate-y-0.5 hover:border-brand-500/40 hover:shadow-glow"
              >
                <div className="h-0.5 bg-emerald-400/80" />
                <div className="p-4">
                  <SecretPreview />

                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <span
                      className={
                        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold " +
                        (secret.is_active
                          ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          : "border-line bg-bg-base text-ink-secondary")
                      }
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-current" />
                      {secret.is_active ? "Activo" : "Inactivo"}
                    </span>
                  </div>

                  <div className="mt-4">
                    <h2 className="line-clamp-1 text-lg font-semibold text-ink-primary transition-colors group-hover:text-brand-300">
                      {secret.name}
                    </h2>
                  </div>

                  <div className="mt-4 rounded-xl border border-line bg-bg-base/60 p-3">
                    <div className="flex items-center gap-2 text-xs text-ink-secondary">
                      <RotateCcw className="h-3.5 w-3.5 text-brand-700 dark:text-brand-300" />
                      <T es={"Rotado"} en={"Rotated"} /> {formatDate(secret.last_rotated_at)}
                    </div>
                    <div className="mt-2 flex items-center gap-2 text-xs text-ink-secondary">
                      <Clock3 className="h-3.5 w-3.5 text-ink-muted" />
                      <T es={"Último uso"} en={"Last use"} /> {formatDate(secret.last_used_at)}
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-4">
                    <div className="min-w-0 truncate text-xs text-ink-secondary">
                      <T es={"Modificado"} en={"Modified"} /> {formatDate(secret.updated_at)}
                    </div>
                    <button
                      className="inline-flex items-center gap-1.5 rounded-lg bg-brand-500 px-3 py-2 text-sm font-semibold text-white shadow-glow transition-transform group-hover:translate-x-0.5"
                      onClick={() => setUsageSecret(secret)}
                    >
                      <T es={"Mapa de uso"} en={"Usage map"} />
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-line bg-bg-base/45 px-4 py-3">
                  <button
                    className="btn-ghost"
                    onClick={() => setUsageSecret(secret)}
                    title={tr("Mapa de uso", "Usage map")}
                  >
                    <Map className="h-4 w-4" />
                    <T es={"Uso"} en={"Use"} />
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      className="btn-ghost"
                      onClick={() => setEditing(secret)}
                      title={tr("Editar o rotar", "Edit or rotate")}
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      className="btn-ghost text-rose-600 hover:bg-rose-500/10"
                      onClick={() => setDeleteTarget(secret)}
                      title={tr("Eliminar", "Eliminate")}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </section>
        </div>
      )}

      <Modal
        open={creating || editing !== null}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
        title={editing ? tr(`Editar secreto: ${editing.name}`, `Edit secret: ${editing.name}`) : "Nuevo secreto"}
        widthClassName="max-w-2xl"
      >
        <SecretForm
          initial={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
        />
      </Modal>

      <Modal
        open={usageSecret !== null}
        onClose={() => setUsageSecret(null)}
        title={usageSecret ? `Uso de secreto: ${usageSecret.name}` : "Uso de secreto"}
        widthClassName="max-w-3xl"
      >
        {usage.isLoading ? (
          <div className="text-sm text-ink-secondary"><T es={"Cargando mapa de uso..."} en={"Loading usage map..."} /></div>
        ) : (usage.data ?? []).length === 0 ? (
          <EmptyState
            title={tr("Sin usos detectados", "No uses detected")}
            description={tr("Este secreto no está referenciado por nodos de tus flujos.", "This secret is not referenced by nodes in your flows.")}
          />
        ) : (
          <div className="overflow-hidden rounded-lg border border-line">
            <table className="min-w-full divide-y divide-line">
              <thead className="bg-bg-hover">
                <tr>
                  <th className="table-th"><T es={"Flujo"} en={"Workflow"} /></th>
                  <th className="table-th"><T es={"Nodo"} en={"Node"} /></th>
                  <th className="table-th"><T es={"campo"} en={"field"} /></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line bg-bg-panel">
                {usage.data!.map((item) => (
                  <tr key={`${item.workflow_id}-${item.node_key}-${item.config_key}`}>
                    <td className="table-td">
                      <Link
                        to={`/workflows/${item.workflow_id}`}
                        className="inline-flex items-center gap-2 font-medium text-brand-600 hover:text-brand-500 dark:text-brand-300"
                        onClick={() => setUsageSecret(null)}
                      >
                        <GitBranch className="h-4 w-4" />
                        {item.workflow_name}
                      </Link>
                    </td>
                    <td className="table-td">
                      <div className="font-medium text-ink-primary">{item.node_name}</div>
                      <div className="font-mono text-xs text-ink-muted">{item.node_type}</div>
                    </td>
                    <td className="table-td font-mono text-xs text-ink-secondary">
                      {item.config_key}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
      <ConfirmDialog
        open={deleteTarget !== null}
        title={tr("Eliminar secreto", "Delete secret")}
        description={
          deleteTarget
            ? tr(`Se eliminará "${deleteTarget.name}". Los nodos que lo referencien podrían fallar hasta que se configuren de nuevo.`, `"${deleteTarget.name}" will be removed. Nodes referencing it may fail until they are configured again.`)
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

export default SecretsVault;
