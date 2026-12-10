import type { NodeType, ProjectSource } from "../../../../lib/types";
import type { EtlNodeSchema } from "../etlSchema";

export interface NodeFormState {
  name: string;
  description: string;
  config: Record<string, unknown>;
  max_retries: number;
  retry_delay_seconds: number;
  retry_backoff_multiplier: number;
  retry_max_delay_seconds: number;
  retry_jitter_seconds: number;
  pool_id: number | null;
  pool_slots: number;
  queue_id: number | null;
  timeout_seconds: number;
  sla_seconds: number;
  deadline_seconds: number;
}

export interface EtlDatasetOption {
  nodeId: string;
  label: string;
  type: NodeType;
  config: Record<string, unknown>;
  schema?: EtlNodeSchema;
}

export interface EtlAttachmentOption {
  nodeId: string;
  label: string;
  type: NodeType;
  config: Record<string, unknown>;
  reportExecutionId?: number | null;
  detectedPath?: string | null;
  detectedBytes?: number | null;
  reportBytes?: number | null;
  detectedKind?: "html" | "report" | "output" | "unknown";
}

export interface SensorControlTargetOption {
  nodeId: string;
  label: string;
  enabled: boolean;
  config: Record<string, unknown>;
}

export interface SensorOutputParameterOption {
  key: string;
  label: string;
  nodeId: string;
  route: "true" | "false";
  value?: string[];
  executionId?: number;
  updatedAt?: string;
}

export interface InlineProjectForm {
  source: ProjectSource;
  local_path: string;
  repo_url: string;
  repo_branch: string;
  azure_pat: string;
  entry_point: string;
  run_as_module: boolean;
  default_args: string;
}

export interface PythonScriptHubItem {
  id: string;
  path: string;
  args: string;
  priority: number;
  enabled: boolean;
}

export interface PythonScriptEditorState {
  path: string;
  content: string;
  savedContent: string;
  persisted: boolean;
  loaded: boolean;
  loading: boolean;
  saving: boolean;
  error: string | null;
  savedMessage: string | null;
}

export type PythonScriptPane = "editor" | "terminal" | "packages";
