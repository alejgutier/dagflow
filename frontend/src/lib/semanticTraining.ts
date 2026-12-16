import { api } from "./api";

type Source = { execution_id: number; node_key: string };
type FeatureMatch = { column: string; evidence: string[]; requested: string[] };

export type TrainingSource = Source & {
  workflow: string;
  node: string;
  schema: Record<string, string>;
  matches: FeatureMatch[];
};

export type TrainingDefinition = {
  name: string;
  question: string;
  horizon_days: number;
  observations: Source & { entity_column: string; cutoff_column: string; target_column: string; observed_through_column: string };
  features: Source & { entity_column: string; available_at_column: string; columns: string[] };
};

type Discovery = { sources: TrainingSource[]; horizon_days: number | null; missing: string[] };
export type TrainingPlan = TrainingDefinition & {
  id: number;
  version: number;
  validation: { rows: number; matched: number; non_null: Record<string, number> };
};

export const TRAINING_PLANS_KEY = ["semantic-training-plans"] as const;
const endpoint = "/development-nodes/semantic/training";

export const SemanticTrainingApi = {
  discover: (question: string) => api.post<Discovery>(`${endpoint}/discover`, { question }).then((response) => response.data),
  plans: () => api.get<TrainingPlan[]>(`${endpoint}/plans`).then((response) => response.data),
  plan: (id: number) => api.get<TrainingPlan>(`${endpoint}/plans/${id}`).then((response) => response.data),
  save: (definition: TrainingDefinition) => api.post<TrainingPlan>(`${endpoint}/plans`, definition).then((response) => response.data),
};
