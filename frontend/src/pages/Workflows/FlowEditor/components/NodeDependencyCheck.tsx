import { createContext, useContext } from "react";
import { Link } from "react-router-dom";
import { useTr } from "../../../../lib/i18n";
import type { GlobalVariable, IntegrationConnection, Secret } from "../../../../lib/types";
import { collectGlobalVariableReferences } from "../../../../lib/variables";

export const NodeDependencyContext = createContext<{
  connections: IntegrationConnection[] | undefined;
  secrets: Secret[] | undefined;
  variables: GlobalVariable[] | undefined;
  parameterKeys: ReadonlySet<string>;
}>({ connections: undefined, secrets: undefined, variables: undefined, parameterKeys: new Set() });

export function NodeConnectionCheck({ id }: { id: unknown }) {
  const tr = useTr();
  const { connections } = useContext(NodeDependencyContext);
  if (!id || !connections) return null;
  const connection = connections.find((candidate) => String(candidate.id) === String(id));
  if (!connection) return <p className="mt-1 text-xs text-rose-600 dark:text-rose-300">
    {tr("La conexión seleccionada ya no está disponible.", "The selected connection is no longer available.")}
  </p>;
  const status = !connection.is_active ? tr("Conexión inactiva", "Inactive connection")
    : connection.last_health_status === "failed" ? tr("Falló la última prueba", "The last test failed")
      : connection.last_health_status === "ok" ? tr("Última prueba correcta", "Last test passed")
        : tr("Conexión sin probar", "Connection has not been tested");
  const destination = connection.provider === "impala_odbc"
    ? String(connection.config?.dsn || connection.tenant_id || "") : connection.default_mailbox;
  return (
    <p className="mt-1 text-xs text-ink-secondary">
      {destination && <><span className="break-all font-mono">{destination}</span>{" · "}</>}{status}{" · "}
      <Link target="_blank" rel="noreferrer" to={`/connections?connection=${connection.id}`} className="text-brand-600 hover:underline dark:text-brand-300">
        {tr("Revisar conexión", "Review connection")}
      </Link>
    </p>
  );
}

export function NodeSecretCheck({ id }: { id: unknown }) {
  const tr = useTr();
  const { secrets } = useContext(NodeDependencyContext);
  if (!id || !secrets) return null;
  const secret = secrets.find((candidate) => String(candidate.id) === String(id));
  return (
    <p className="mt-1 text-xs text-ink-secondary">
      {secret?.is_active ? tr("Secreto activo", "Active secret")
        : secret ? tr("El secreto está inactivo.", "The secret is inactive.")
          : tr("El secreto seleccionado ya no está disponible.", "The selected secret is no longer available.")}{" "}
      <Link target="_blank" rel="noreferrer" to={secret ? `/secrets?secret=${secret.id}` : "/secrets"} className="text-brand-600 hover:underline dark:text-brand-300">
        {tr("Revisar en Bóveda", "Review in Vault")}
      </Link>
    </p>
  );
}

export function NodeVariableCheck({ value }: { value: unknown }) {
  const tr = useTr();
  const { variables, parameterKeys } = useContext(NodeDependencyContext);
  if (!variables) return null;
  const unresolved = collectGlobalVariableReferences(value).filter((key) =>
    !parameterKeys.has(key) && ![...parameterKeys].some((parameter) => key.startsWith(`${parameter}.`)) &&
    !variables.some((variable) => variable.key === key && variable.is_active));
  if (!unresolved.length) return null;
  return (
    <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
      {tr("Variable sin resolver", "Unresolved variable")}{" "}
      {unresolved.map((key) => {
        const variable = variables.find((item) => item.key === key);
        return <Link key={key} target="_blank" rel="noreferrer" to={variable ? `/variables?variable=${variable.id}` : "/variables"} className="mr-1 font-mono underline">***{key}</Link>;
      })}
    </p>
  );
}
