import { T, useTr } from "../../lib/i18n";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, KeyRound, LogOut, Mail, Plus, ShieldAlert, ShieldCheck, Trash2, UserCog, UserPlus, Users } from "lucide-react";

import { EmptyState } from "../../components/EmptyState";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Modal } from "../../components/Modal";
import { PageLoading } from "../../components/PageLoading";
import { PageHeader } from "../../components/PageHeader";
import { useToast } from "../../components/Toast";
import { AdminApi } from "../../lib/api";
import { CORPORATE_EMAIL_SUFFIX, corporateEmailForUsername, parseCorporateRecipients } from "../../lib/corporateEmail";
import { formatDate } from "../../lib/format";
import { isTunneledAccess, pollInterval } from "../../lib/networkProfile";
import type { AdminBulkUserCreateResult } from "../../lib/types";

interface UserFormState {
  username: string;
  full_name: string;
  password: string;
  role: UserRole;
  is_active: boolean;
}

type UserRole = "user" | "admin" | "super_admin";

const ROLE_LABELS: Record<UserRole, string> = {
  user: "Usuario",
  admin: "Admin",
  super_admin: "Super admin",
};

function normalizeRole(role: unknown, isSuperuser = false): UserRole {
  const value = String(role ?? "").trim().toLowerCase();
  if (value === "super_admin" || value === "admin" || value === "user") return value;
  return isSuperuser ? "admin" : "user";
}

function emptyForm(): UserFormState {
  return {
    username: "",
    full_name: "",
    password: "",
    role: "user",
    is_active: true,
  };
}

const PASSWORD_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

function generatePassword(length = 10): string {
  const values = new Uint32Array(length);
  window.crypto.getRandomValues(values);
  return Array.from(values, (value) => PASSWORD_CHARS[value % PASSWORD_CHARS.length]).join("");
}

interface BulkPreviewUser {
  username: string;
  email: string;
  password: string;
}

function buildBulkPreview(input: string): {
  users: BulkPreviewUser[];
  errors: string[];
  duplicates: string[];
} {
  const parsed = parseCorporateRecipients(input);
  const users = parsed.usernames.map((username) => ({
    username,
    email: corporateEmailForUsername(username),
    password: generatePassword(),
  }));
  return { users, errors: parsed.errors, duplicates: parsed.duplicates };
}

function CreateUserForm({ onClose }: { onClose: () => void }) {
  const tr = useTr();
  const qc = useQueryClient();
  const toast = useToast();
  const [mode, setMode] = useState<"single" | "bulk">("single");
  const [form, setForm] = useState<UserFormState>(emptyForm);
  const [bulkInput, setBulkInput] = useState("");
  const [bulkResult, setBulkResult] = useState<AdminBulkUserCreateResult | null>(null);
  const [credentialEmail, setCredentialEmail] = useState("");
  const [createdCredentials, setCreatedCredentials] = useState<{
    username: string;
    password: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bulkPreview = useMemo(() => buildBulkPreview(bulkInput), [bulkInput]);
  const credentialPreview = useMemo(() => parseCorporateRecipients(credentialEmail), [credentialEmail]);

  const create = useMutation({
    mutationFn: async () => {
      const username = form.username.trim();
      const password = form.password || generatePassword();
      await AdminApi.createUser({
        username,
        full_name: form.full_name.trim() || null,
        password,
        role: form.role,
        is_superuser: form.role !== "user",
        is_active: form.is_active,
      });
      return { username, password };
    },
    onSuccess: (credentials) => {
      qc.invalidateQueries({ queryKey: ["admin-users"] });
      toast.success(tr("Usuario creado", "User created"));
      setCreatedCredentials(credentials);
    },
    onError: (err: any) => {
      setError(err?.response?.data?.detail ?? err.message ?? "No se pudo crear el usuario");
    },
  });

  const sendCredentials = useMutation({
    mutationFn: (payload: { username: string; password: string; recipient_email: string }) =>
      AdminApi.sendUserCredentials(payload),
    onSuccess: () => toast.success(tr("Credenciales enviadas por Tulki", "Credentials sent by Tulki"), tr("El correo fue aceptado por el motor de envío.", "The email was accepted by the sending engine.")),
    onError: (err: any) =>
      toast.error(tr("No se pudieron enviar", "could not be sent"), err?.response?.data?.detail ?? err.message),
  });

  const bulkCreate = useMutation({
    mutationFn: async () => {
      const users = bulkPreview.users.map((user) => ({
        username: user.username,
        password: user.password,
        full_name: null,
        role: form.role,
        is_superuser: form.role !== "user",
        is_active: form.is_active,
      }));
      return AdminApi.bulkCreateUsers({ users });
    },
    onSuccess: (result) => {
      setBulkResult(result);
      qc.invalidateQueries({ queryKey: ["admin-users"] });
      toast.success(
        tr("Creación masiva procesada", "Mass creation processed"),
        `${result.created.length} creados, ${result.skipped.length} omitidos, ${result.errors.length} con error.`,
      );
    },
    onError: (err: any) => {
      setError(err?.response?.data?.detail ?? err.message ?? "No se pudo procesar la creación masiva");
    },
  });

  const set = <K extends keyof UserFormState>(key: K, value: UserFormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const copyPassword = async (password: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(password);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = password;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(textarea);
        if (!ok) throw new Error("copy command failed");
      }
      toast.success(tr("Contraseña copiada", "Password copied"));
    } catch {
      toast.error(tr("No se pudo copiar", "Could not copy"), tr("Copia la contraseña manualmente desde el campo visible.", "Copy the password manually from the visible field."));
    }
  };

  const currentCredentials = createdCredentials ?? {
    username: form.username.trim(),
    password: form.password,
  };
  const bulkPasswordByUser = new Map(bulkPreview.users.map((user) => [user.username, user.password]));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 rounded-lg border border-line bg-bg-hover p-1">
        <button
          type="button"
          className={`rounded-md px-3 py-2 text-sm font-semibold transition ${
            mode === "single" ? "bg-bg-panel text-ink-primary shadow-sm" : "text-ink-secondary hover:text-ink-primary"
          }`}
          onClick={() => {
            setMode("single");
            setError(null);
          }}
        >
          <T es={"Usuario individual"} en={"Individual user"} />
        </button>
        <button
          type="button"
          className={`rounded-md px-3 py-2 text-sm font-semibold transition ${
            mode === "bulk" ? "bg-bg-panel text-ink-primary shadow-sm" : "text-ink-secondary hover:text-ink-primary"
          }`}
          onClick={() => {
            setMode("bulk");
            setError(null);
          }}
        >
          <T es={"Creación masiva"} en={"Mass creation"} />
        </button>
      </div>

      {mode === "bulk" ? (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            setError(null);
            setBulkResult(null);
            if (bulkPreview.errors.length > 0) {
              setError("Corrige los usuarios inválidos antes de crear.");
              return;
            }
            if (bulkPreview.users.length === 0) {
              setError("Ingresa al menos un usuario válido.");
              return;
            }
            bulkCreate.mutate();
          }}
        >
          <div className="rounded-xl border border-brand-500/25 bg-brand-500/10 p-4">
            <div className="text-sm font-semibold text-ink-primary"><T es={"Usuarios corporativos Bancolombia"} en={"Bancolombia corporate users"} /></div>
            <p className="mt-1 text-xs text-ink-secondary">
              <T es={"Escribe usuarios de red separados por coma. Dagflow agregará"} en={"Write network users separated by commas. Dagflow will add"} /> {CORPORATE_EMAIL_SUFFIX} <T es={"y generará una contraseña temporal por usuario."} en={"and will generate a temporary password per user."} />
            </p>
          </div>
          <div>
            <label className="label"><T es={"Usuarios separados por coma"} en={"Users separated by comma"} /></label>
            <textarea
              className="input-mono mt-1 min-h-[120px]"
              value={bulkInput}
              onChange={(event) => {
                setBulkInput(event.target.value);
                setBulkResult(null);
              }}
              placeholder="juan.perez, maria.gomez, carlos.ruiz"
            />
          </div>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-sm text-ink-primary">
              <input
                type="checkbox"
                checked={form.is_active}
                onChange={(event) => set("is_active", event.target.checked)}
              />
              <T es={"Activos"} en={"Assets"} />
            </label>
            <label className="flex items-center gap-2 text-sm text-ink-primary">
              <T es={"Rol"} en={"Role"} />
              <select
                className="input h-9 w-40 text-sm"
                value={form.role}
                onChange={(event) => set("role", normalizeRole(event.target.value))}
              >
                <option value="user"><T es={"Usuario"} en={"User"} /></option>
                <option value="admin"><T es={"Administración"} en={"Administration"} /></option>
                <option value="super_admin"><T es={"superadministrador"} en={"super administrator"} /></option>
              </select>
            </label>
          </div>
          <div className="rounded-xl border border-line bg-bg-panel p-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-ink-primary">Preview</div>
                <div className="text-xs text-ink-secondary">
                  {bulkPreview.users.length} <T es={"válido(s)"} en={"valid(s)"} />
                  {bulkPreview.duplicates.length ? ` · ${bulkPreview.duplicates.length} duplicado(s) omitidos` : ""}
                  {bulkPreview.errors.length ? ` · ${bulkPreview.errors.length} error(es)` : ""}
                </div>
              </div>
            </div>
            {bulkPreview.users.length > 0 && (
              <div className="mt-3 max-h-56 space-y-2 overflow-auto pr-1">
                {bulkPreview.users.map((user) => (
                  <div key={user.username} className="grid gap-2 rounded-lg border border-line bg-bg-hover px-3 py-2 text-xs md:grid-cols-[1fr_1fr_auto]">
                    <span className="font-semibold text-ink-primary">@{user.username}</span>
                    <span className="font-mono text-ink-secondary">{user.email}</span>
                    <span className="font-mono text-ink-muted">{user.password}</span>
                  </div>
                ))}
              </div>
            )}
            {(bulkPreview.duplicates.length > 0 || bulkPreview.errors.length > 0) && (
              <div className="mt-3 space-y-2">
                {bulkPreview.duplicates.map((duplicate) => (
                  <div key={duplicate} className="rounded border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-200">
                    <T es={"Duplicado omitido:"} en={"Duplicate omitted:"} /> {duplicate}
                  </div>
                ))}
                {bulkPreview.errors.map((item) => (
                  <div key={item} className="rounded border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">
                    {item}
                  </div>
                ))}
              </div>
            )}
          </div>
          {bulkResult && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
              <div className="text-sm font-semibold text-emerald-700 dark:text-emerald-200">
                <T es={"Resultado:"} en={"Result:"} /> {bulkResult.created.length} <T es={"creados,"} en={"created,"} /> {bulkResult.skipped.length} <T es={"omitidos,"} en={"omitted,"} /> {bulkResult.errors.length} <T es={"con error"} en={"with error"} />
              </div>
              {bulkResult.created.length > 0 && (
                <div className="mt-3 max-h-48 space-y-2 overflow-auto pr-1">
                  {bulkResult.created.map((item) => (
                    <div key={item.username} className="grid gap-2 rounded border border-line bg-bg-panel px-3 py-2 text-xs md:grid-cols-[1fr_1fr_auto]">
                      <span className="font-semibold text-ink-primary">@{item.username}</span>
                      <span className="font-mono text-ink-secondary">{item.email}</span>
                      <span className="font-mono text-ink-muted">{bulkPasswordByUser.get(item.username) ?? tr("contraseña generada", "generated password")}</span>
                    </div>
                  ))}
                </div>
              )}
              {[...bulkResult.skipped, ...bulkResult.errors].length > 0 && (
                <div className="mt-3 space-y-2">
                  {[...bulkResult.skipped, ...bulkResult.errors].map((item) => (
                    <div key={`${item.status}-${item.username}`} className="rounded border border-line bg-bg-panel px-3 py-2 text-xs text-ink-secondary">
                      @{item.username}: {item.reason ?? item.status}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {error && (
            <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={onClose}>
              <T es={"Cerrar"} en={"Close"} />
            </button>
            <button className="btn-primary" disabled={bulkCreate.isPending || bulkPreview.users.length === 0}>
              <UserPlus className="h-4 w-4" />
              {bulkCreate.isPending ? "Creando..." : tr("Crear usuarios", "Create users")}
            </button>
          </div>
        </form>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (createdCredentials) return;
            setError(null);
            create.mutate();
          }}
        >
      {createdCredentials && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-sm font-semibold text-emerald-200"><T es={"Usuario creado"} en={"User created"} /></div>
              <div className="mt-1 text-xs text-ink-secondary">
                <T es={"Copia la contraseña temporal o envíala por Outlook usando Tulki."} en={"Copy the temporary password or send it through Outlook using Tulki."} />
              </div>
            </div>
            <button type="button" className="btn-secondary" onClick={() => copyPassword(createdCredentials.password)}>
              <Copy className="h-4 w-4" />
              <T es={"Copiar"} en={"Copy"} />
            </button>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="rounded border border-line bg-bg-panel px-3 py-2">
              <div className="label"><T es={"Usuario"} en={"User"} /></div>
              <div className="font-mono text-sm text-ink-primary">{createdCredentials.username}</div>
            </div>
            <div className="rounded border border-line bg-bg-panel px-3 py-2">
              <div className="label"><T es={"Contraseña temporal"} en={"Temporary password"} /></div>
              <div className="font-mono text-sm text-ink-primary">{createdCredentials.password}</div>
            </div>
          </div>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <label className="label"><T es={"Usuario de red"} en={"Network username"} /></label>
          <input
            className="input-mono mt-1"
            value={form.username}
            onChange={(event) => set("username", event.target.value)}
            required
            placeholder="amartinez"
          />
          <div className="helper">
            <T es={"Usa el mismo usuario corporativo con el que inicia sesión en el computador."} en={"Use the same corporate user with which you log in to the computer."} />
          </div>
        </div>
        <div>
          <label className="label"><T es={"Nombre"} en={"Name"} /></label>
          <input
            className="input mt-1"
            value={form.full_name}
            onChange={(event) => set("full_name", event.target.value)}
            placeholder={tr("Nombre completo", "Full name")}
          />
        </div>
      </div>
      <div>
        <label className="label"><T es={"Contraseña inicial"} en={"Initial password"} /></label>
        <div className="mt-1 flex flex-col gap-2 sm:flex-row">
          <input
            className="input-mono"
            type="text"
            value={form.password}
            onChange={(event) => set("password", event.target.value)}
            minLength={6}
            autoComplete="new-password"
            placeholder={tr("Genera una contraseña temporal", "Generate a temporary password")}
          />
          <button
            type="button"
            className="btn-secondary shrink-0"
            onClick={() => set("password", generatePassword())}
          >
            <KeyRound className="h-4 w-4" />
            <T es={"Generar"} en={"Trigger"} />
          </button>
          <button
            type="button"
            className="btn-secondary shrink-0"
            disabled={!currentCredentials.password}
            onClick={() => copyPassword(currentCredentials.password)}
          >
            <Copy className="h-4 w-4" />
            <T es={"Copiar"} en={"Copy"} />
          </button>
        </div>
        <div className="helper">
          <T es={"Se genera con 10 caracteres usando mayúsculas, minúsculas y números. Dagflow solo guarda el hash."} en={"It is generated with 10 characters using uppercase, lowercase and numbers. Dagflow only saves the hash."} />
        </div>
      </div>
      <div>
        <label className="label"><T es={"Correo destino para enviar credenciales"} en={"Destination email to send credentials"} /></label>
        <div className="mt-1 flex flex-col gap-2 sm:flex-row">
          <input
            className="input"
            value={credentialEmail}
            onChange={(event) => setCredentialEmail(event.target.value)}
            placeholder="usuario.red"
            type="text"
          />
          <button
            type="button"
            className="btn-secondary shrink-0"
            disabled={
              sendCredentials.isPending ||
              !createdCredentials ||
              !credentialEmail.trim() ||
              credentialPreview.errors.length > 0 ||
              credentialPreview.emails.length !== 1 ||
              !createdCredentials.username ||
              !createdCredentials.password
            }
            onClick={() =>
              createdCredentials &&
              credentialPreview.emails[0] &&
              sendCredentials.mutate({
                username: createdCredentials.username,
                password: createdCredentials.password,
                recipient_email: credentialPreview.emails[0],
              })
            }
          >
            <Mail className="h-4 w-4" />
            {sendCredentials.isPending ? "Enviando..." : "Enviar por Tulki"}
          </button>
        </div>
        {credentialEmail.trim() && (
          <div className="mt-2 space-y-1">
            {credentialPreview.emails.length === 1 && credentialPreview.errors.length === 0 && (
              <div className="inline-flex rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-200">
                <T es={"Se enviará a"} en={"It will be sent to"} /> {credentialPreview.emails[0]}
              </div>
            )}
            {credentialPreview.errors.map((item) => (
              <div key={item} className="text-xs font-medium text-rose-500">
                {item}
              </div>
            ))}
            {credentialPreview.emails.length > 1 && (
              <div className="text-xs font-medium text-rose-500">
                <T es={"Para credenciales usa un único destinatario corporativo."} en={"For credentials, use a single corporate recipient."} />
              </div>
            )}
          </div>
        )}
        <div className="helper">
          <T es={"Puedes escribir solo el usuario de red; Dagflow agregará"} en={"You can enter only the network user; Dagflow will add"} /> {CORPORATE_EMAIL_SUFFIX}<T es={". Asunto: Credenciales DAGFLOW para"} en={". Subject: DAGFLOW Credentials for"} /> {currentCredentials.username || "usuario"}.
        </div>
      </div>
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2 text-sm text-ink-primary">
          <input
            type="checkbox"
            checked={form.is_active}
            onChange={(event) => set("is_active", event.target.checked)}
          />
          <T es={"Activo"} en={"Active"} />
        </label>
        <label className="flex items-center gap-2 text-sm text-ink-primary">
          <T es={"Rol"} en={"Role"} />
          <select
            className="input h-9 w-40 text-sm"
            value={form.role}
            onChange={(event) => set("role", normalizeRole(event.target.value))}
          >
            <option value="user"><T es={"Usuario"} en={"User"} /></option>
            <option value="admin"><T es={"Administración"} en={"Administration"} /></option>
            <option value="super_admin"><T es={"superadministrador"} en={"super administrator"} /></option>
          </select>
        </label>
      </div>
      {error && (
        <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onClose}>
          {createdCredentials ? tr("Cerrar", "Close") : "Cancelar"}
        </button>
        {!createdCredentials && (
          <button className="btn-primary" disabled={create.isPending}>
            <UserPlus className="h-4 w-4" />
            {create.isPending ? "Creando..." : tr("Crear usuario", "Create user")}
          </button>
        )}
      </div>
        </form>
      )}
    </div>
  );
}

export function UsersAdmin() {
  const tr = useTr();
  const qc = useQueryClient();
  const toast = useToast();
  const tunneledAccess = isTunneledAccess();
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: number; username: string } | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<{ id: number; username: string } | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const users = useQuery({
    queryKey: ["admin-users"],
    queryFn: AdminApi.users,
    refetchInterval: tunneledAccess ? false : pollInterval(15_000, 45_000),
    staleTime: tunneledAccess ? 5 * 60_000 : 30_000,
  });
  const initialLoading = users.isLoading && !users.data;
  const updateUser = useMutation({
    mutationFn: ({
      id,
      role,
      is_superuser,
      is_active,
    }: {
      id: number;
      role?: UserRole | string;
      is_superuser?: boolean;
      is_active?: boolean;
    }) => AdminApi.updateUser(id, { role, is_superuser, is_active }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-users"] });
      toast.success(tr("Permisos actualizados", "Updated permissions"));
    },
    onError: (err: any) =>
      toast.error(
        tr("No se pudo actualizar", "Could not update"),
        err?.response?.data?.detail ?? err.message,
      ),
  });
  const revokeSessions = useMutation({
    mutationFn: (id: number) => AdminApi.revokeUserSessions(id),
    onSuccess: () => {
      setRevokeTarget(null);
      qc.invalidateQueries({ queryKey: ["admin-users"] });
      toast.success(tr("Sesiones revocadas", "Sessions revoked"));
    },
    onError: (err: any) =>
      toast.error(tr("No se pudieron revocar sesiones", "Sessions could not be revoked"), err?.response?.data?.detail ?? err.message),
  });
  const deleteUser = useMutation({
    mutationFn: ({ id, confirmation }: { id: number; confirmation: string }) =>
      AdminApi.deleteUser(id, confirmation),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-users"] });
      toast.success(tr("Usuario eliminado definitivamente", "Permanently deleted user"));
      setDeleteTarget(null);
      setDeleteConfirmation("");
    },
    onError: (err: any) =>
      toast.error(tr("No se pudo eliminar", "Could not delete"), err?.response?.data?.detail ?? err.message),
  });

  return (
    <>
      <PageHeader
        title={tr("Usuarios", "Users")}
        subtitle={tr("Administra usuarios de red, permisos de administrador y presencia en la aplicación.", "Manage network users, administrator permissions, and app presence.")}
        actions={
          <button className="new-entity-btn" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" />
            <T es={"Nuevo usuario"} en={"New user"} />
          </button>
        }
      />

      {initialLoading ? (
        <PageLoading
          variant="table"
          title={tr("Cargando usuarios", "Loading users")}
          description={tr("Consultando usuarios, sesiones y permisos.", "Consulting users, sessions and permissions.")}
        />
      ) : (users.data ?? []).length === 0 ? (
        <EmptyState
          title={tr("Sin usuarios", "No users")}
          description={tr("Crea el primer usuario administrado desde este módulo.", "Create the first managed user from this module.")}
          action={
            <button className="new-entity-btn" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" /> <T es={"Crear usuario"} en={"Create user"} />
            </button>
          }
        />
      ) : (
        <div className="card overflow-hidden">
          <table className="min-w-full divide-y divide-line">
            <thead className="bg-bg-hover">
              <tr>
                <th className="table-th"><T es={"Usuario"} en={"User"} /></th>
                <th className="table-th"><T es={"Registro"} en={"Record"} /></th>
                <th className="table-th"><T es={"Último login"} en={"Last login"} /></th>
                <th className="table-th"><T es={"Rol"} en={"Role"} /></th>
                <th className="table-th"><T es={"Conexión"} en={"Connection"} /></th>
                <th className="table-th"><T es={"Estado"} en={"Status"} /></th>
                <th className="table-th text-right"><T es={"Acciones"} en={"Actions"} /></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line bg-bg-panel">
              {users.data!.map((user) => (
                <tr key={user.id} className="hover:bg-bg-hover">
                  <td className="table-td">
                    <div className="flex items-center gap-2 font-medium text-ink-primary">
                      <Users className="h-4 w-4 text-brand-400" />
                      {user.full_name || user.username}
                      {normalizeRole(user.role, user.is_superuser) !== "user" && (
                        <ShieldCheck className="h-3.5 w-3.5 text-brand-500" />
                      )}
                    </div>
                    <div className="font-mono text-xs text-ink-secondary">
                      @{user.username}
                    </div>
                  </td>
                  <td className="table-td text-xs">{formatDate(user.created_at)}</td>
                  <td className="table-td text-xs">{formatDate(user.last_login_at)}</td>
                  <td className="table-td">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded bg-brand-500/10 px-2 py-0.5 text-xs font-medium text-brand-700 dark:text-brand-300">
                        <UserCog className="h-3.5 w-3.5" />
                        {ROLE_LABELS[normalizeRole(user.role, user.is_superuser)]}
                      </span>
                      <select
                        className="input h-8 w-36 text-xs"
                        value={normalizeRole(user.role, user.is_superuser)}
                        disabled={updateUser.isPending}
                        onChange={(event) =>
                          updateUser.mutate({
                            id: user.id,
                            role: normalizeRole(event.target.value),
                          })
                        }
                      >
                        <option value="user"><T es={"Usuario"} en={"User"} /></option>
                        <option value="admin"><T es={"Administración"} en={"Administration"} /></option>
                        <option value="super_admin"><T es={"superadministrador"} en={"super administrator"} /></option>
                      </select>
                    </div>
                  </td>
                  <td className="table-td">
                    {user.is_online ? (
                      <span className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 dark:bg-emerald-300" />
                        <T es={"Conectado"} en={"Connected"} />
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded bg-bg-hover px-2 py-0.5 text-xs font-medium text-ink-secondary">
                        <T es={"Desconectado"} en={"Offline"} />
                      </span>
                    )}
                  </td>
                  <td className="table-td">
                    {user.is_active ? (
                      <button
                        className="inline-flex items-center rounded bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300"
                        disabled={updateUser.isPending}
                        onClick={() =>
                          updateUser.mutate({ id: user.id, is_active: false })
                        }
                      >
                        <T es={"Activo"} en={"Active"} />
                      </button>
                    ) : (
                      <button
                        className="inline-flex items-center rounded bg-rose-500/10 px-2 py-0.5 text-xs font-medium text-rose-700 dark:text-rose-300"
                        disabled={updateUser.isPending}
                        onClick={() =>
                          updateUser.mutate({ id: user.id, is_active: true })
                        }
                      >
                        <T es={"Inactivo"} en={"Inactive"} />
                      </button>
                    )}
                  </td>
                  <td className="table-td text-right">
                    <div className="mb-1 text-[11px] text-ink-muted">
                      <T es={"Revocado"} en={"Revoked"} /> {formatDate(user.last_session_revoked_at)}
                    </div>
                    <button
                      className="btn-ghost"
                      disabled={revokeSessions.isPending}
                      onClick={() => setRevokeTarget({ id: user.id, username: user.username })}
                      title={tr("Cerrar todas las sesiones", "Close all sessions")}
                    >
                      <LogOut className="h-4 w-4" />
                    </button>
                    <button
                      className="btn-ghost text-rose-700 hover:text-rose-600 dark:text-rose-300 dark:hover:text-rose-200"
                      disabled={deleteUser.isPending}
                      onClick={() => setDeleteTarget({ id: user.id, username: user.username })}
                      title={tr("Eliminar definitivamente", "Permanently delete")}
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
        open={creating}
        onClose={() => setCreating(false)}
        title={tr("Crear usuario", "Create user")}
        widthClassName="max-w-2xl"
        closeOnBackdrop={false}
        closeOnEscape={false}
      >
        <CreateUserForm onClose={() => setCreating(false)} />
      </Modal>
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => {
          setDeleteTarget(null);
          setDeleteConfirmation("");
        }}
        title={tr("Eliminar usuario definitivamente", "Permanently delete user")}
        widthClassName="max-w-lg"
        closeOnBackdrop={false}
      >
        {deleteTarget && (
          <div className="space-y-4">
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-700 dark:text-rose-200">
              <div className="flex items-center gap-2 font-semibold">
                <ShieldAlert className="h-4 w-4" />
                <T es={"Esta acción no se puede deshacer."} en={"This action cannot be undone."} />
              </div>
              <p className="mt-1 text-xs text-rose-700/80 dark:text-rose-100/80">
                <T es={"Se eliminará definitivamente @"} en={"@ will be permanently deleted"} />{deleteTarget.username} <T es={"y sus datos asociados por cascada."} en={"and its associated data by cascade."} />
              </p>
            </div>
            <div>
              <label className="label"><T es={"Escribe eliminar para confirmar"} en={"Type delete to confirm"} /></label>
              <input
                className="input-mono mt-1"
                value={deleteConfirmation}
                onChange={(event) => setDeleteConfirmation(event.target.value)}
                autoFocus
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                className="btn-secondary"
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteConfirmation("");
                }}
              >
                <T es={"Cancelar"} en={"Cancel"} />
              </button>
              <button
                className="btn-primary bg-rose-600 hover:bg-rose-500"
                disabled={deleteConfirmation !== "eliminar" || deleteUser.isPending}
                onClick={() => deleteUser.mutate({ id: deleteTarget.id, confirmation: deleteConfirmation })}
              >
                <Trash2 className="h-4 w-4" />
                <T es={"Eliminar definitivamente"} en={"Permanently delete"} />
              </button>
            </div>
          </div>
        )}
      </Modal>
      <ConfirmDialog
        open={revokeTarget !== null}
        title={tr("Cerrar sesiones", "Close sessions")}
        description={
          revokeTarget
            ? tr(`Se cerrarán todas las sesiones activas de @${revokeTarget.username}. El usuario deberá iniciar sesión nuevamente.`, `All active sessions of @${revokeTarget.username} will be closed. The user will need to log in again.`)
            : ""
        }
        tone="warning"
        confirmLabel={revokeSessions.isPending ? "Cerrando..." : tr("Cerrar sesiones", "Close sessions")}
        loading={revokeSessions.isPending}
        onCancel={() => setRevokeTarget(null)}
        onConfirm={() => {
          if (revokeTarget) revokeSessions.mutate(revokeTarget.id);
        }}
      />
    </>
  );
}
