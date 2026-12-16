import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";

import { PageHeader } from "../../components/PageHeader";
import { PageLoading } from "../../components/PageLoading";
import { DEVELOPMENT_CONSOLE_KEY, DevelopmentNodesApi } from "../../lib/api";
import { latestDevelopmentNodes } from "../../lib/developmentNodes";
import { friendlyErrorMessage } from "../../lib/errors";
import { useTr } from "../../lib/i18n";
import { contextKey } from "../../lib/semanticContext";
import { nexoKey } from "../../lib/nexo";
import { paradoxKey } from "../../lib/paradox";
import { mimicKey } from "../../lib/mimic";
import { mimicV2Key } from "../../lib/mimicV2";
import { SEMANTIC_DEFINITIONS_KEY } from "../../lib/semanticDevelopment";
import type { DevelopmentConsole } from "../../lib/types";

const example = JSON.stringify({
  name: "Cliente activo",
  aliases: ["clientes activos"],
  source: { execution_id: 1, node_key: "clientes" },
  related_source: { execution_id: 2, node_key: "actividad" },
  relationship: { left_key: "cliente_id", right_key: "cliente_id", how: "inner" },
  rules: [{ column: "activo", equals: true }],
  columns: ["cliente_id", "activo"],
}, null, 2);

function DevelopmentPasswordForm({ mode }: { mode: NonNullable<DevelopmentConsole["password_access"]> }) {
  const tr = useTr();
  const qc = useQueryClient();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const setup = mode === "setup";
  const launchRequired = mode === "launch_required";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (setup && password !== confirmation) {
      setError(tr("Las contraseñas deben coincidir.", "The passwords must match."));
      return;
    }
    setBusy(true);
    setPassword("");
    setConfirmation("");
    try {
      await DevelopmentNodesApi.enter(password, setup);
      await qc.invalidateQueries({ queryKey: DEVELOPMENT_CONSOLE_KEY });
    } catch (err) {
      setError(friendlyErrorMessage(err, tr("No se pudo desbloquear el acceso.", "Could not unlock access.")));
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-4">
    <PageHeader title={tr("Nodos de desarrollo", "Development nodes")}
      actions={<Link to="/settings" className="btn-secondary">{tr("Configuración", "Settings")}</Link>} />
    <section className="max-w-md rounded-lg border border-line bg-bg-panel p-4">
      {launchRequired ? <p role="status" className="text-sm text-ink-secondary">{tr(
        "Abre Dagflow con el lanzador habitual y usa la pestaña que abre automáticamente para crear la contraseña.",
        "Use the regular Dagflow launcher and its browser tab to create the password.",
      )}</p> : <form className="space-y-3" onSubmit={submit}>
        <p className="text-sm text-ink-secondary">{setup ? tr(
          "Crea una contraseña de desarrollo para abrir los nodos y flujos de prueba. Usa al menos 10 caracteres.",
          "Create a development password to open test nodes and workflows. Use at least 10 characters.",
        ) : tr("Escribe tu contraseña de desarrollo para continuar.", "Enter your development password to continue.")}</p>
        <label className="block">
          <span className="label">{tr("Contraseña de desarrollo", "Development password")}</span>
          <input type="password" className="input w-full" autoComplete={setup ? "new-password" : "current-password"}
            required minLength={setup ? 10 : undefined} maxLength={72} value={password} disabled={busy}
            onChange={(event) => setPassword(event.target.value)} />
        </label>
        {setup && <label className="block">
          <span className="label">{tr("Repite la contraseña", "Repeat password")}</span>
          <input type="password" className="input w-full" autoComplete="new-password" required minLength={10}
            maxLength={72} value={confirmation} disabled={busy} onChange={(event) => setConfirmation(event.target.value)} />
        </label>}
        {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">{error}</p>}
        <button type="submit" className="btn-primary" disabled={busy}>{setup ?
          tr("Crear contraseña y desbloquear", "Create password and unlock") : tr("Desbloquear", "Unlock")}</button>
      </form>}
    </section>
  </div>;
}

export function DevelopmentNodesConsole() {
  const tr = useTr();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [workflowName, setWorkflowName] = useState("");
  const [definition, setDefinition] = useState("");
  const [formError, setFormError] = useState("");
  const consoleState = useQuery({ queryKey: DEVELOPMENT_CONSOLE_KEY, queryFn: DevelopmentNodesApi.console, retry: false });
  const leave = useMutation({
    mutationFn: DevelopmentNodesApi.leave,
    // Reload to discard cached flow, execution and development data.
    onSuccess: () => window.location.reload(),
  });
  const semanticEnabled = Boolean(consoleState.data?.nodes.some((node) => node.type === "semantic" && node.revision === 1 && node.enabled));
  const anyEnabled = Boolean(consoleState.data?.nodes.some((node) => node.enabled));
  const definitions = useQuery({ queryKey: SEMANTIC_DEFINITIONS_KEY, queryFn: DevelopmentNodesApi.definitions,
    enabled: semanticEnabled, retry: false });
  const toggle = useMutation({
    mutationFn: ({ type, revision, enabled }: { type: string; revision: number; enabled: boolean }) =>
      DevelopmentNodesApi.toggle(type, revision, enabled),
    onSuccess: async (_, input) => {
      if (input.type === "semantic" && input.revision === 6 && !input.enabled) qc.removeQueries({ queryKey: contextKey });
      if (!input.enabled && ["nexo","semantic","paradox","mimic"].includes(input.type)) qc.removeQueries({ queryKey: nexoKey });
      if (input.type === "paradox" && !input.enabled) qc.removeQueries({ queryKey: paradoxKey });
      if (input.type === "mimic" && !input.enabled) qc.removeQueries({ queryKey: input.revision === 2 ? mimicV2Key : mimicKey });
      await qc.invalidateQueries({ queryKey: DEVELOPMENT_CONSOLE_KEY });
    },
  });
  const create = useMutation({
    mutationFn: DevelopmentNodesApi.createWorkflow,
    onSuccess: (workflow) => {
      void qc.invalidateQueries({ queryKey: DEVELOPMENT_CONSOLE_KEY });
      void qc.invalidateQueries({ queryKey: ["workflows"] });
      navigate(`/workflows/${workflow.id}`);
    },
  });
  const register = useMutation({
    mutationFn: DevelopmentNodesApi.addDefinition,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: SEMANTIC_DEFINITIONS_KEY }); },
  });

  function registerDefinition(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    register.reset();
    try {
      register.mutate(JSON.parse(definition));
    } catch {
      setFormError(tr("Revisa la sintaxis del JSON.", "Check the JSON syntax."));
    }
  }

  if (consoleState.isPending) return <PageLoading />;
  if (!consoleState.data?.can_manage) {
    if (consoleState.data?.password_access) return <DevelopmentPasswordForm mode={consoleState.data.password_access} />;
    return <div role="status" className="space-y-3 p-4 text-sm text-ink-secondary">
      <p>{tr("La consola de desarrollo no está disponible para esta sesión.", "The development console is unavailable for this session.")}</p>
      <Link to="/settings" className="btn-secondary">{tr("Volver a Configuración", "Back to Settings")}</Link>
    </div>;
  }

  const latestNodes = latestDevelopmentNodes(consoleState.data.nodes);
  const error = toggle.error || create.error || leave.error;
  return (
    <div className="space-y-4">
      <PageHeader title={tr("Nodos de desarrollo", "Development nodes")}
        subtitle={tr("Habilita los nodos para tu cuenta y pruébalos en flujos privados.", "Enable nodes for your account and test them in private workflows.")}
        actions={<>
          {consoleState.data.password_access === "unlocked" &&
            <button type="button" className="btn-secondary" disabled={leave.isPending} onClick={() => leave.mutate()}>
              {tr("Bloquear sesión", "Lock session")}
            </button>}
          <Link to="/settings" className="btn-secondary">{tr("Configuración", "Settings")}</Link>
        </>} />

      {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">{friendlyErrorMessage(error, tr("No se pudo aplicar el cambio.", "Could not apply the change."))}</p>}
      <section className="divide-y divide-line rounded-lg border border-line bg-bg-panel">
        {latestNodes.map((node) => (
          <section key={node.type} aria-label={tr(`${node.name} revisión ${node.revision}`, `${node.name} revision ${node.revision}`)}
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div>
              <h2 className="font-semibold text-ink-primary">{node.name}{node.type === "nexo"
                ? tr(" · Inteligencia relacional", " · Relationship discovery") : node.type === "paradox"
                ? tr(" · Simulación de escenarios", " · Scenario simulation") : node.type === "mimic"
                ? tr(" · Aprendizaje con varias fuentes", " · Multi-source learning") : node.type === "semantic"
                ? tr(" · Modelación asistida", " · Assisted modeling") : ""}</h2>
              <p className="text-xs text-ink-secondary">{tr(`Revisión ${node.revision} · ${node.enabled ? "Habilitada para tu cuenta" : "Bloqueada"}`,
                `Revision ${node.revision} · ${node.enabled ? "Enabled for your account" : "Locked"}`)}</p>
            </div>
            <button type="button" className={node.enabled ? "btn-secondary" : "btn-primary"} disabled={toggle.isPending}
              onClick={() => toggle.mutate({ type: node.type, revision: node.revision, enabled: !node.enabled })}>
              {node.enabled ? tr("Bloquear pruebas", "Lock testing") : tr("Habilitar pruebas", "Enable testing")}
            </button>
          </section>
        ))}
      </section>

      <section className="space-y-3 rounded-lg border border-line bg-bg-panel p-4">
        <h2 className="font-semibold text-ink-primary">{tr("Flujos privados de prueba", "Private test workflows")}</h2>
        {consoleState.data.workflows.length > 0 && <ul className="space-y-1 text-sm">
          {consoleState.data.workflows.map((workflow) => <li key={workflow.id}>
            <Link to={`/workflows/${workflow.id}`} className="font-medium text-brand-600 hover:underline dark:text-brand-300">{workflow.name}</Link>
          </li>)}
        </ul>}
        {anyEnabled && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
          event.preventDefault();
          if (workflowName.trim()) create.mutate(workflowName.trim());
        }}>
          <label className="block min-w-56 flex-1 sm:max-w-sm">
            <span className="label">{tr("Nombre del flujo de prueba", "Test workflow name")}</span>
            <input className="input w-full" maxLength={255} required value={workflowName}
              onChange={(event) => setWorkflowName(event.target.value)} />
          </label>
          <button type="submit" className="btn-primary" disabled={!workflowName.trim() || create.isPending}>
            {tr("Crear flujo de prueba", "Create test workflow")}
          </button>
        </form>}
      </section>

      {semanticEnabled && <section className="space-y-3 rounded-lg border border-line bg-bg-panel p-4">
        <h2 className="font-semibold text-ink-primary">{tr("Definiciones de Semantic", "Semantic definitions")}</h2>
        <p className="text-sm text-ink-secondary">{tr("Registra un concepto con los IDs de ejecución y las claves de los nodos que publicaron sus fuentes Parquet. Cada registro crea una versión.",
          "Register a concept with the execution IDs and node keys that published its Parquet sources. Each submission creates a version.")}</p>
        {definitions.data?.length ? <ul className="space-y-1 text-sm text-ink-primary">
          {definitions.data.map((item) => <li key={`${item.name}:${item.version}`}>{item.name} · v{item.version}</li>)}
        </ul> : null}
        <form className="space-y-2" onSubmit={registerDefinition}>
          <label className="block">
            <span className="label">{tr("Definición JSON", "JSON definition")}</span>
            <textarea className="input min-h-40 w-full font-mono text-xs" spellCheck={false} required value={definition}
              onChange={(event) => { setDefinition(event.target.value); setFormError(""); register.reset(); }} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" disabled={register.isPending}
              onClick={() => { setDefinition(example); setFormError(""); register.reset(); }}>{tr("Usar ejemplo", "Use example")}</button>
            <button type="submit" className="btn-primary" disabled={register.isPending || !definition.trim()}>
              {tr("Registrar versión", "Register version")}
            </button>
          </div>
          {(formError || register.isError || definitions.isError) && <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">
            {formError || friendlyErrorMessage(register.error || definitions.error, tr("No se pudo leer o guardar la definición.", "Could not load or save the definition."))}
          </p>}
          {register.data && <p role="status" className="text-sm text-ink-secondary">
            {tr("Versión registrada", "Version registered")} · {register.data.name} v{register.data.version}
          </p>}
        </form>
      </section>}
    </div>
  );
}
