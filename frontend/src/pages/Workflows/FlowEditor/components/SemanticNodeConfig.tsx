import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";

import { useAuth } from "../../../../hooks/useAuth";
import { DEVELOPMENT_CONSOLE_KEY, DevelopmentNodesApi } from "../../../../lib/api";
import { friendlyErrorMessage } from "../../../../lib/errors";
import { useTr } from "../../../../lib/i18n";
import { SEMANTIC_DEFINITIONS_KEY } from "../../../../lib/semanticDevelopment";
import { SemanticDatasetConfig } from "./SemanticDatasetConfig";
import { SemanticKnowledgeConfig } from "./SemanticKnowledgeConfig";
import { SemanticTrainingConfig } from "./SemanticTrainingConfig";

type Props = {
  config: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
  applyPlan?: (patch: Record<string, unknown>) => void;
};

export function SemanticNodeConfig(props: Props) {
  const tr = useTr();
  const { user } = useAuth();
  const revision = Number(props.config.development_revision ?? 1);
  const access = useQuery({ queryKey: DEVELOPMENT_CONSOLE_KEY, queryFn: DevelopmentNodesApi.console, retry: false });
  const enabled = access.data?.nodes.filter((node) => node.type === "semantic" && node.enabled) ?? [];
  return <div className="space-y-2">
    {enabled.length > 1 && <label className="block">
      <span className="label">{tr("Modo de Semantic", "Semantic mode")}</span>
      <select className="input w-full" value={revision} onChange={(event) => props.onChange({ development_revision: Number(event.target.value) })}>
        {enabled.map(({ revision: value }) => <option key={value} value={value}>
          {value === 6 ? tr("Modelación asistida", "Assisted modeling") : value === 5 ? tr("Laboratorio de modelación", "Modeling lab") : value === 4 ? tr("Inteligencia semántica", "Semantic intelligence") : value === 3 ? tr("Asistente de modelación", "Modeling assistant") : value === 2
            ? tr("Dataset de entrenamiento", "Training dataset") : tr("Concepto registrado", "Registered concept")}
        </option>)}
      </select>
    </label>}
    {revision === 6 || revision === 5 || revision === 4 ? <SemanticKnowledgeConfig key={revision === 6 ? "6-" + user?.id : revision} {...props} enterprise={revision >= 5} context={revision === 6} /> : revision === 3 ? <SemanticDatasetConfig {...props} />
      : revision === 2 ? <SemanticTrainingConfig {...props} /> : <SemanticConceptConfig {...props} />}
  </div>;
}

function SemanticConceptConfig({ config, onChange }: Props) {
  const tr = useTr();
  const qc = useQueryClient();
  const concept = String(config.concept ?? "");
  const version = typeof config.definition_version === "number" ? config.definition_version : undefined;
  const definitions = useQuery({ queryKey: SEMANTIC_DEFINITIONS_KEY, queryFn: DevelopmentNodesApi.definitions, retry: false });
  const savedPlan = useQuery({
    queryKey: ["semantic-plan", concept, version],
    queryFn: () => DevelopmentNodesApi.resolve(concept, version),
    enabled: Boolean(concept && version), retry: false,
  });
  const resolve = useMutation({
    mutationFn: (value: string) => DevelopmentNodesApi.resolve(value),
    onSuccess: (plan) => {
      qc.setQueryData(["semantic-plan", plan.name, plan.version], plan);
      onChange({ concept: plan.name, definition_version: plan.version });
    },
  });
  const plan = savedPlan.data;
  const error = resolve.error || savedPlan.error;
  const names = [...new Set(definitions.data?.map((item) => item.name) ?? [])];

  return (
    <section className="space-y-3 rounded-lg border border-line bg-bg-base p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink-primary">Semantic</h3>
        <span className="rounded-full bg-brand-500/10 px-2 py-0.5 text-xs text-brand-700 dark:text-brand-300">
          {tr(`Desarrollo · revisión ${String(config.development_revision ?? "—")}`, `Development · revision ${String(config.development_revision ?? "—")}`)}
        </span>
      </div>
      <label className="block">
        <span className="label">{tr("Concepto", "Concept")}</span>
        <input className="input w-full" maxLength={160} list="semantic-concepts" disabled={resolve.isPending}
          placeholder={tr("Ej. Cliente activo", "E.g. Active customer")} value={concept}
          onChange={(event) => {
            resolve.reset();
            onChange({ concept: event.target.value, definition_version: null });
          }} />
        <datalist id="semantic-concepts">{names.map((name) => <option key={name} value={name} />)}</datalist>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-secondary" disabled={resolve.isPending || !concept.trim()}
          onClick={() => resolve.mutate(concept.trim())}>{resolve.isPending ? tr("Resolviendo…", "Resolving…") : tr("Resolver concepto", "Resolve concept")}</button>
        <Link to="/admin/development-nodes" className="text-xs text-brand-600 underline dark:text-brand-300">
          {tr("Definiciones de desarrollo", "Development definitions")}
        </Link>
      </div>
      {error && <p role="alert" className="text-xs text-rose-600 dark:text-rose-300">{friendlyErrorMessage(error, tr("No se pudo resolver el concepto.", "Could not resolve the concept."))}</p>}
      {plan && <div className="space-y-1 text-xs text-ink-secondary" aria-label={tr("Plan de Semantic", "Semantic plan")}>
        <p className="font-semibold text-ink-primary">{tr("Versión fijada", "Pinned version")} · {plan.name} v{plan.version}</p>
        <p>{tr("Fuentes", "Sources")} · {[plan.source, plan.related_source].filter(Boolean).map((source) => `#${source!.execution_id} / ${source!.node_key}`).join(" + ")}</p>
        {plan.relationship && <p>{tr("Relación", "Relationship")} · <code>{plan.relationship.left_key} = {plan.relationship.right_key}</code></p>}
        {plan.rules.map((rule, index) => <p key={index}>{tr("Regla", "Rule")} · <code>{rule.column} = {JSON.stringify(rule.equals)}</code></p>)}
        <p>{tr("Salida", "Output")} · {Object.keys(plan.schema ?? {}).join(", ")}</p>
      </div>}
    </section>
  );
}
