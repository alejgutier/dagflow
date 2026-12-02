import type { QueryClient } from "@tanstack/react-query";
import type { Secret, SecretVaultSnapshot } from "./types";

const ROOTS = new Set(["secrets", "secrets-vault", "secrets-vault-status", "secret-usage",
  "cdp-cml-projects", "cdp-cml-project-jobs", "workflow-preflight", "integration-connections"]);

export async function invalidateSecretQueries(client: QueryClient) {
  const predicate = (query: { queryKey: readonly unknown[] }) => ROOTS.has(String(query.queryKey[0]));
  // Cancel older reads before refreshing so a slow pre-rotation response cannot
  // overwrite the newly committed metadata in React Query.
  await client.cancelQueries({ predicate });
  await client.invalidateQueries({ predicate });
}

export function updateSecretMetadata(client: QueryClient, secret: Secret | number) {
  const update = (rows: Secret[]) => typeof secret === "number" ? rows.filter((row) => row.id !== secret)
    : [secret, ...rows.filter((row) => row.id !== secret.id)];
  client.setQueryData<SecretVaultSnapshot>(["secrets-vault"], (current) => current ? { ...current, secrets: update(current.secrets) } : current);
  client.setQueryData<Secret[]>(["secrets"], (current) => current ? update(current) : current);
}
