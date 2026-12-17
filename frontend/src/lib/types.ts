// Types shared with the FastAPI backend (manually kept in sync).

export type ProjectSource = "local" | "azure_devops";
export type InstallRequirementsPolicy = "always" | "first_run" | "missing_only";

export interface Project {
  id: number;
  name: string;
  description: string | null;
  source: ProjectSource;
  local_path: string | null;
  repo_url: string | null;
  repo_branch: string | null;
  azure_pat: string | null;
  preserve_local_source?: boolean;
  entry_point: string | null;
  run_as_module: boolean;
  python_executable: string | null;
  venv_path: string | null;
  default_args: string | null;
  install_requirements: boolean;
  install_requirements_policy: InstallRequirementsPolicy;
  upgrade_requirements: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProjectDirectoryEntry {
  name: string;
  path: string;
  hidden: boolean;
}

export interface ProjectDirectoryBrowse {
  current_path: string;
  parent_path: string | null;
  home_path: string;
  entries: ProjectDirectoryEntry[];
  error: string | null;
}

export interface ProjectDirectoryPick {
  paths?: string[];
  path: string | null;
  cancelled: boolean;
  error: string | null;
}

export interface LocalPythonFile {
  path: string;
  content: string;
  encoding: string;
  bytes: number;
  modified_at: number | null;
}

export interface LocalPythonCompileResult {
  ok: boolean;
  path: string;
  output: string;
  line: number | null;
  column: number | null;
  message: string | null;
  checked_at: number;
}

export interface PythonPackageInstallResult {
  ok: boolean;
  packages: string[];
  return_code: number;
  command: string[];
  output: string;
  installed_at: number;
}

export interface PythonInstalledPackage {
  name: string;
  version: string;
}

export interface PythonPackageListResult {
  ok: boolean;
  packages: PythonInstalledPackage[];
  return_code: number;
  command: string[];
  output: string;
  listed_at: number;
}

export interface ProjectPrepareResult {
  ok: boolean;
  path: string;
  source: ProjectSource;
  preserve_local_source?: boolean;
  messages: { stream: string; line: string }[];
}

export type DagflowProjectResourceKind = "project" | "connection" | "secret";

export type WorkflowExportExclusions = Record<string, string[]>;

export interface WorkflowExportFileEntry {
  path: string;
  name: string;
  kind: "directory" | "file";
  bytes: number | null;
  automatic: boolean;
}

export interface WorkflowExportFiles {
  projects: {
    id: number;
    name: string;
    source: ProjectSource;
    entries: WorkflowExportFileEntry[];
  }[];
}

export interface DagflowProjectResourceOption {
  id: number;
  name: string;
  label: string;
  provider: string | null;
  source: string | null;
}

export interface DagflowProjectResourceRequirement {
  kind: DagflowProjectResourceKind;
  alias: string;
  name: string | null;
  provider: string | null;
  required_by: string[];
  resolved_id: number | null;
  status: "resolved" | "pending" | "included";
  can_restore?: boolean;
  required?: boolean;
  options: DagflowProjectResourceOption[];
}

export interface DagflowProjectImportPreview {
  format: "dagflow_project" | "workflow_json";
  format_version: string;
  latest_format_version: string;
  workflow: {
    name: string;
    description: string | null;
  };
  summary: {
    nodes: number;
    edges: number;
    resources: number;
    pending: number;
  };
  resources: DagflowProjectResourceRequirement[];
  azure?: {
    repo_url: string;
    branch: string;
    project_path: string;
  };
}

export interface DagflowProjectResourceMappings {
  projects?: Record<string, number | null>;
  connections?: Record<string, number | null>;
  secrets?: Record<string, number | null>;
}

export interface DagflowProjectAzureSyncResult {
  ok: boolean;
  repo_url: string;
  branch: string;
  project_path: string;
  commit: string | null;
  files_written: number;
  changed_files: string[];
  pushed: boolean;
  message: string;
}

export interface ProjectSourceStatus {
  source: ProjectSource;
  prepared: boolean;
  path: string | null;
  repo_url?: string;
  branch?: string;
  has_credentials?: boolean;
  preserve_local_source?: boolean;
  error: string | null;
}

export interface ProjectSourceSearchRequest {
  query: string;
  replacement: string;
  case_sensitive: boolean;
  whole_word: boolean;
  regex: boolean;
  include: string;
  exclude: string;
}

export interface ProjectSourceRevision {
  path: string;
  sha256: string;
}

export interface ProjectSourceMatch {
  index: number;
  line: number;
  column: number;
  length: number;
  preview_start: number;
  preview_length: number;
  replacement_preview: string;
  before: string;
  after: string;
}

export interface ProjectSourceFileMatches extends ProjectSourceRevision {
  count: number;
  examples: ProjectSourceMatch[];
}

export interface ProjectSourceSearchResult {
  files: ProjectSourceFileMatches[];
  skipped_files: number;
}

export interface ProjectSourceReplaceResult {
  files: string[];
  replacements: number;
  preserve_local_source: boolean;
  undo: ProjectSourceUndoInfo | null;
}

export interface ProjectSourceUndoInfo {
  token: string;
  file_count: number;
}

export type ProjectOverview = Record<number, {
  source: Pick<ProjectSourceStatus, "prepared" | "error"> | null;
  orchestrator: { available: boolean; step_count: number } | null;
  error: string | null;
}>;

export interface ProjectOrchestratorParameter {
  key: string;
  value: unknown;
}

export interface ProjectOrchestratorTask {
  name: string;
  kwargs: unknown;
}

export interface ProjectOrchestratorArgument {
  flags: string[];
  dest: string;
  type: string | null;
  default: unknown;
  help: string | null;
}

export interface ProjectOrchestratorStep {
  name: string;
  enabled: boolean;
  source_enabled: boolean;
  order: number;
  parameters: ProjectOrchestratorParameter[];
  tasks: ProjectOrchestratorTask[];
  module_path: string | null;
  file_exists: boolean;
  create_file: boolean;
}

export interface ProjectOrchestrator {
  available: boolean;
  project_id: number;
  project_name: string;
  project_root: string | null;
  package_name: string | null;
  package_path: string | null;
  config_path: string | null;
  execution_path: string | null;
  steps: ProjectOrchestratorStep[];
  global_parameters: ProjectOrchestratorParameter[];
  arguments: ProjectOrchestratorArgument[];
  warnings: string[];
}

export interface ProjectOrchestratorSource {
  step_name: string;
  relative_path: string;
  content: string;
  sha256: string;
  bytes: number;
  modified_at: number | null;
  exists: boolean;
  syntax_ok: boolean;
  syntax_message: string | null;
  syntax_line: number | null;
  syntax_column: number | null;
}

export interface ProjectOrchestratorSourceValidation {
  ok: boolean;
  message: string;
  line: number | null;
  column: number | null;
}

export interface ProjectOrchestratorFile {
  file_key: "config" | "execution" | string;
  language: "json" | "python" | string;
  relative_path: string;
  content: string;
  sha256: string;
  bytes: number;
  modified_at: number | null;
  exists: boolean;
  syntax_ok: boolean;
  syntax_message: string | null;
  syntax_line: number | null;
  syntax_column: number | null;
}

export interface ProjectOrchestratorTreeEntry {
  path: string;
  name: string;
  kind: "directory" | "file";
  language: string | null;
  editable: boolean;
  bytes: number | null;
  modified_at: number | null;
  children: ProjectOrchestratorTreeEntry[];
}

export interface ProjectOrchestratorTree {
  root_label: string;
  entries: ProjectOrchestratorTreeEntry[];
  total_files: number;
  truncated: boolean;
}

export interface ProjectOrchestratorTreeFile {
  path: string;
  name: string;
  language: string;
  content: string;
  sha256: string;
  bytes: number;
  modified_at: number | null;
  editable: boolean;
  syntax_ok: boolean;
  syntax_message: string | null;
  syntax_line: number | null;
  syntax_column: number | null;
}

export interface ProjectOrchestratorTreeMutation {
  path: string;
  name: string;
  kind: "directory" | "file";
  previous_path: string | null;
}

export interface ProjectOrchestratorSqlFragment {
  id: string;
  step_name: string;
  relative_path: string;
  source_kind: "python_literal" | "external_file" | "dynamic" | string;
  statement_type: string;
  content: string;
  line_start: number;
  line_end: number;
  editable: boolean;
  confidence: "exact" | "dynamic" | string;
  tables_read: string[];
  tables_written: string[];
  parameters: string[];
  host_sha256: string;
}

export interface ProjectOrchestratorPlanStep {
  name: string;
  order: number;
  enabled: boolean;
  relative_path: string | null;
  file_exists: boolean;
  sql_count: number;
  task_count: number;
  warnings: string[];
}

export interface ProjectOrchestratorExecutionPlan {
  command: string[];
  command_display: string;
  working_directory: string;
  runtime: string;
  entry_point: string | null;
  arguments_source: "node_override" | "project_default" | string;
  steps: ProjectOrchestratorPlanStep[];
}

export interface ProjectOrchestratorLatestRun {
  execution_id: number;
  workflow_id: number;
  workflow_name: string;
  node_key: string;
  node_name: string;
  status: string;
  trigger: string;
  started_at: string | null;
  finished_at: string | null;
  duration_seconds: number | null;
}

export interface ProjectOrchestratorUsage {
  workflow_id: number;
  workflow_name: string;
  node_key: string;
  node_name: string;
  latest_run: ProjectOrchestratorLatestRun | null;
}

export interface ProjectRecoveryReadiness {
  status: "catalogued" | "partial" | "not_instrumented" | string;
  message: string;
  recovery_enabled: boolean;
  catalog_declared: boolean;
  checkpoint_count: number;
  sql_total: number;
  read_sql: number;
  effectful_sql: number;
  dynamic_sql: number;
  manual_review_count: number;
  starter_snippet: string;
}

export interface ProjectOrchestratorStudio {
  project_id: number;
  project_name: string;
  root_label: string;
  impact_count: number;
  usages: ProjectOrchestratorUsage[];
  latest_run: ProjectOrchestratorLatestRun | null;
  plan: ProjectOrchestratorExecutionPlan;
  sql_fragments: ProjectOrchestratorSqlFragment[];
  recovery_readiness: ProjectRecoveryReadiness;
  warnings: string[];
}

export type IntegrationProvider = "microsoft_outlook" | "impala_odbc";

export interface IntegrationConnection {
  id: number;
  owner_id: number | null;
  name: string;
  provider: IntegrationProvider;
  tenant_id: string;
  client_id: string;
  default_mailbox: string;
  config: Record<string, unknown>;
  is_active: boolean;
  has_client_secret: boolean;
  last_health_status: "ok" | "failed" | null;
  last_health_checked_at: string | null;
  last_health_message: string | null;
  last_health_latency_ms: number | null;
  created_at: string;
  updated_at: string;
}

export interface QueryLzExplainStatement {
  index: number;
  statement: string;
  explainable: boolean;
  ok: boolean;
  message: string;
  driver: string | null;
  plan_lines: string[];
  summary: {
    line_count?: number;
    tables?: string[];
    scan_count?: number;
    join_count?: number;
    exchange_count?: number;
    aggregate_count?: number;
    estimated_bytes?: number | null;
    estimated_rows?: number | null;
  };
}

export interface QueryLzPracticeIssue {
  code: string;
  limit: number;
  title: string;
  reason: string;
  recommendation: string;
  severity: "error" | "warning" | "info";
  count: number;
  statement: number;
  detail?: string;
}

export interface QueryLzExplainResult {
  ok: boolean;
  statements: QueryLzExplainStatement[];
  practice_issues: QueryLzPracticeIssue[];
}

export interface QueryLzTableColumn {
  name: string;
  type: string;
  comment: string | null;
}

export interface QueryLzTableColumnsResult {
  table: string;
  columns: QueryLzTableColumn[];
  driver: string | null;
  message: string;
}

export interface QueryLzPartitionColumn {
  name: string;
  values: string[];
}

export interface QueryLzTablePartitionsResult {
  table: string;
  partition_columns: QueryLzPartitionColumn[];
  row_count: number;
  driver: string | null;
  message: string;
  source_statement?: string | null;
}

export interface Secret {
  id: number;
  owner_id: number;
  name: string;
  description: string | null;
  encryption_version: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  last_rotated_at: string;
  last_used_at: string | null;
}

export interface SecretVaultStatus {
  configured: boolean;
  cipher: string;
  key_count: number;
}

export interface SecretVaultSnapshot {
  secrets: Secret[];
  status: SecretVaultStatus;
}

export type ResourceKind = "project" | "connection" | "variable" | "secret";

export interface ResourceUsage {
  scope: "node" | "schedule" | "parameter" | "connection";
  field: string;
  workflow_id: number | null;
  workflow_name: string | null;
  node_key: string | null;
  node_name: string | null;
  super_node_key: string | null;
  schedule_id: number | null;
  schedule_name: string | null;
  version_number: number | null;
  via_connection_id: number | null;
  via_connection_name: string | null;
}

export interface ResourceConfiguration {
  checks: {
    field: string;
    status: "ok" | "warning" | "error";
    label: string;
    detail: string;
    action: string | null;
    related_secret_id?: number | null;
  }[];
  usages: ResourceUsage[];
}

export interface SecretUsage {
  kind: "node";
  workflow_id: number;
  workflow_name: string;
  node_key: string;
  node_name: string;
  node_type: NodeType;
  config_key: string;
}

export interface GlobalVariable {
  id: number;
  owner_id: number;
  key: string;
  value: string;
  description: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface DagflowSettings {
  schema_version: number;
  general: {
    language: "es" | "en";
    start_page: "dashboard" | "workflows" | "executions" | "projects";
  };
  canvas: {
    default_node_density: "compact";
    show_minimap: boolean;
    show_grid: boolean;
    show_first_flow_guide: boolean;
    connection_style: "smooth" | "step" | "straight";
  };
  etl: {
    preview_rows: number;
    cache_dir: string;
    dataframe_safe_limit_mb: number;
  };
  integrations: Record<string, never>;
}

export interface DagflowSettingsResponse {
  owner_id: number;
  settings: DagflowSettings;
  defaults: DagflowSettings;
  updated_at: string | null;
}

export interface ExecutionPool {
  id: number;
  owner_id: number;
  name: string;
  description: string | null;
  slots: number;
  used_slots: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ExecutionQueue {
  id: number;
  owner_id: number;
  name: string;
  description: string | null;
  workers: number;
  active_tasks: number;
  queued_tasks: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CdpCmlJob {
  id: string;
  name: string;
  project_id: string;
  project_name: string;
  script: string | null;
  status: string | null;
}

export interface CdpCmlProject {
  id: string;
  name: string;
}

export interface CdpCmlProjectFile {
  path: string;
  content: string;
  encoding: string;
}

export interface AtlasYamlFeature {
  name: string;
  config: Record<string, unknown>;
  parameter_count: number;
  nested_keys: string[];
}

export interface AtlasYamlModule {
  name: string;
  features: AtlasYamlFeature[];
}

export interface AtlasYamlInspect {
  available: boolean;
  yaml_path: string | null;
  yaml_text: string;
  module_count: number;
  feature_count: number;
  modules: AtlasYamlModule[];
  errors: string[];
}

export interface AtlasYamlRender {
  yaml_text: string;
  module_count: number;
  feature_count: number;
  modules: AtlasYamlModule[];
}

export interface AtlasYamlPickFile {
  path: string | null;
  cancelled: boolean;
  error: string | null;
}

export interface AtlasDesktopYamlCandidate {
  path: string;
  modified_at: string;
  bytes: number;
  created: boolean;
}

export interface AtlasDesktopSession {
  session_id: string;
  pid: number;
  running: boolean;
  window_ready?: boolean;
  return_code: number | null;
  error?: string | null;
  started_at: string;
  watch_directory: string;
  yaml_candidates: AtlasDesktopYamlCandidate[];
  log_path: string | null;
  atlas_version?: string | null;
  qt_version?: string | null;
  pyqt_version?: string | null;
}

export type NodeType =
  | "mimic"
  | "paradox"
  | "nexo"
  | "semantic"
  | "python_project"
  | "python_script"
  | "shell_command"
  | "wait"
  | "http_request"
  | "send_email"
  | "sub_workflow"
  | "email_trigger"
  | "query_lz"
  | "harbor"
  | "sparky"
  | "run_cdp_job"
  | "atlas_generator_yaml"
  | "branch"
  | "sensor"
  | "sensor_control"
  | "flow_control"
  | "human_approval"
  | "table_ingestion_stats"
  | "data_quality_lz"
  | "super_node"
  | "loop_start"
  | "loop_end"
  | "etl_read_csv"
  | "etl_read_excel"
  | "etl_read_parquet"
  | "etl_select_columns"
  | "etl_rename_columns"
  | "etl_filter_rows"
  | "etl_sort_rows"
  | "etl_cast_types"
  | "etl_add_column"
  | "etl_drop_duplicates"
  | "etl_join"
  | "etl_union"
  | "etl_group_by"
  | "etl_data_quality_profile"
  | "etl_missing_values"
  | "etl_duplicate_analysis"
  | "etl_psi"
  | "etl_dataset_comparison"
  | "etl_model_backtesting"
  | "etl_model_scoring"
  | "etl_write_csv"
  | "etl_write_excel"
  | "etl_write_parquet"
  | "etl_table_preview";

export interface NodeIn {
  node_key: string;
  name: string;
  type: NodeType;
  config: Record<string, unknown>;
  position_x: number;
  position_y: number;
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
  description: string | null;
}

export interface NodeRead extends NodeIn {
  id: number;
}

export interface EdgeIn {
  source_node_key: string;
  target_node_key: string;
  condition: "on_success" | "on_failure" | "always";
  label: string | null;
}

export interface EdgeRead extends EdgeIn {
  id: number;
}

export interface CanvasNoteIn {
  id: string;
  text: string;
  position_x: number;
  position_y: number;
  width: number;
  height: number;
  background: string;
  text_color: string;
  font_size: number;
  bold: boolean;
  italic: boolean;
  z_index: number;
  target_type?: "node" | "edge" | null;
  target_id?: string | null;
  status?: "open" | "resolved" | null;
}

export interface Workflow {
  development_mode?: boolean;
  id: number;
  graph_revision?: number;
  owner_id: number | null;
  name: string;
  description: string | null;
  parameters: Record<string, unknown>;
  is_active: boolean;
  is_pinned: boolean;
  access_level: "owner" | "edit" | "view" | "none";
  can_edit: boolean;
  can_manage: boolean;
  mesh_provenance?: WorkflowMeshProvenance | null;
  created_at: string;
  updated_at: string;
}

export interface DevelopmentConsole {
  can_manage: boolean;
  password_access?: "setup" | "locked" | "unlocked" | "launch_required";
  nodes: Array<{ type: NodeType; name: string; revision: number; enabled: boolean }>;
  workflows: Array<Pick<Workflow, "id" | "name">>;
}

export interface SemanticPlan {
  name: string;
  version: number;
  source: { execution_id: number; node_key: string };
  related_source: { execution_id: number; node_key: string } | null;
  relationship: { left_key: string; right_key: string; how: "inner" | "left" } | null;
  rules: Array<{ column: string; equals: string | number | boolean | null }>;
  columns: string[];
  schema?: Record<string, string>;
}

export interface WorkflowActiveExecution {
  workflow_id: number;
  execution_count: number;
  running_count: number;
  queued_count: number;
  latest_execution_id: number;
  started_at: string | null;
}

export interface WorkflowProvenanceUser {
  id: number;
  username: string | null;
  full_name: string | null;
  email: string | null;
  display_name: string;
}

export interface WorkflowMeshProvenance {
  is_mesh_handoff: boolean;
  request_id: number | null;
  request_uid: string | null;
  schedule_id: number | null;
  schedule_name: string | null;
  status: string | null;
  frequency: string | null;
  cron_expression: string | null;
  ownership_mode: string | null;
  review_comment: string | null;
  configured_at: string | null;
  reviewed_at: string | null;
  requester: WorkflowProvenanceUser | null;
  original_owner: WorkflowProvenanceUser | null;
  operational_owner: WorkflowProvenanceUser | null;
}

export interface WorkflowDetail extends Workflow {
  nodes: NodeRead[];
  edges: EdgeRead[];
  canvas_notes: CanvasNoteIn[];
  azure_source_warnings?: string[];
}

export type WorkflowSensorStatus = "active" | "waiting" | "checking" | "paused" | "error";

export interface WorkflowSensor {
  workflow_id: number;
  graph_revision?: number;
  node_key: string;
  name: string;
  status: WorkflowSensorStatus;
  enabled: boolean;
  sensor_type: string;
  updated_at: string | null;
  updated_by: number | null;
  last_check_at: string | null;
  next_check_at: string | null;
}

export interface WorkflowSensorSummary {
  workflow_id: number;
  graph_revision?: number;
  total: number;
  active: number;
  paused: number;
  error: number;
  status: "none" | "active" | "paused" | "mixed";
  sensors: WorkflowSensor[];
}

export interface WorkflowSensorOutput {
  node_key: string;
  execution_id: number;
  true_dates: string[];
  false_dates: string[];
  updated_at: string;
}

export interface WorkflowVersion {
  id: number;
  workflow_id: number;
  version_number: number;
  saved_by: number | null;
  saved_at: string;
  comment: string | null;
  source: string;
  checksum: string;
}

export interface WorkflowVersionSnapshot extends WorkflowVersion {
  graph_snapshot: {
    nodes?: NodeIn[];
    edges?: EdgeIn[];
    canvas_notes?: CanvasNoteIn[];
    [key: string]: unknown;
  };
}

export type PreflightStatus = "ok" | "warning" | "error";

export interface WorkflowPreflightItem {
  key: string;
  category: string;
  status: PreflightStatus;
  label: string;
  message: string;
  node_key: string | null;
  action: string | null;
}

export interface WorkflowPreflight {
  workflow_id: number;
  can_run: boolean;
  checked_at: string;
  errors: number;
  warnings: number;
  ok: number;
  risk_level: "low" | "medium" | "high";
  summary: {
    totals?: Partial<Record<PreflightStatus, number>>;
    categories?: Record<string, Partial<Record<PreflightStatus, number>>>;
  };
  last_success_at: string | null;
  last_success_duration_seconds: number | null;
  last_execution_status: string | null;
  items: WorkflowPreflightItem[];
}

export interface SystemInfo {
  app: string;
  version: string;
  environment: string;
  database: string;
  platform: string;
  timezone: string;
  enterprise_mode: boolean;
  enterprise_profile: string;
  shell_commands_enabled: boolean;
  shell_interpreters_enabled: boolean;
  shell_allowed_commands: string[];
  shell_max_steps: number;
}

export interface DiagnosticCheck {
  key: string;
  status: PreflightStatus;
  label: string;
  message: string;
  detail: Record<string, unknown>;
}

export interface SystemDiagnostics {
  app: string;
  version: string;
  environment: string;
  platform: string;
  timezone: string;
  checked_at: string;
  checks: DiagnosticCheck[];
}

export interface EnterpriseReadiness {
  generated_at: string;
  score: number;
  status: "enterprise_ready" | "needs_attention" | "not_ready" | string;
  summary: {
    workflows: number;
    nodes: number;
    edges: number;
    versions: number;
    executions: number;
    node_executions: number;
    etl_cache_bytes: number;
    etl_cache_label: string;
    audit_events?: number;
    enterprise_mode?: boolean;
    enterprise_profile?: string;
    auth_enabled?: boolean;
    sso_enabled?: boolean;
    frontend_static_ready?: boolean;
    backup_enabled?: boolean;
  };
  checks: Array<{
    key: string;
    status: "ok" | "action" | string;
    label: string;
    action: string;
    detail: Record<string, unknown>;
  }>;
}

export interface BackupImportResult {
  projects_created: number;
  projects_reused?: number;
  connections_created: number;
  connections_reused?: number;
  workflows_created: number;
  schedules_created: number;
  workflow_triggers_created?: number;
  variables_created?: number;
  variables_updated?: number;
  variables_skipped?: number;
  pools_created?: number;
  pools_updated?: number;
  queues_created?: number;
  queues_updated?: number;
  user_settings_updated?: number;
  restore_plan?: Record<string, unknown>;
  warnings: string[];
}

export interface BackupInspection {
  kind: string;
  format_version: string;
  dagflow_version: string;
  created_at: string | null;
  created_by: {
    id?: number;
    username?: string;
    email?: string;
  };
  counts: Record<string, number>;
  safety: Record<string, unknown>;
  actions: Array<{
    key: string;
    label: string;
    count: number;
    target: string;
  }>;
  restore_plan: Record<string, unknown>;
  can_restore: boolean;
  schedules_restore_paused: boolean;
}

export interface BackupAzurePayload {
  repo_url: string;
  branch: string;
  azure_pat?: string;
  commit_message?: string;
}

export interface BackupAzurePublishResult {
  ok: boolean;
  repo_url: string;
  branch: string;
  path: string;
  commit: string | null;
  message: string;
}

export interface BackupFileInfo {
  name: string;
  path: string;
  size_bytes: number;
  modified_at: string;
}

export interface BackupStatus {
  database: string;
  sqlite: boolean;
  enabled: boolean;
  directory: string;
  directory_exists: boolean;
  directory_writable: boolean;
  retention: number;
  interval_minutes: number;
  count: number;
  latest: BackupFileInfo | null;
}

export type WorkflowTriggerStatus = "success" | "failure" | "always";

export interface WorkflowTrigger {
  id: number;
  source_workflow_id: number;
  target_workflow_id: number;
  on_status: WorkflowTriggerStatus;
  is_active: boolean;
  created_at: string;
}

export type WorkflowPermissionLevel = "view" | "edit";

export interface WorkflowPermission {
  id: number;
  workflow_id: number;
  user_id: number;
  user_email: string;
  username: string;
  user_full_name: string | null;
  permission: WorkflowPermissionLevel;
  created_at: string;
}

export type PresenceMode = "viewing" | "editing";

export interface PresenceUser {
  session_id: string;
  user_id: number;
  email: string;
  full_name: string | null;
  mode: PresenceMode;
  last_seen: string;
}

export interface PresenceState {
  current_mode: PresenceMode;
  users: PresenceUser[];
}

export interface WorkflowGraphEvent {
  session_id: string;
  user_id: number;
  email: string;
  full_name: string | null;
  nodes: NodeIn[];
  edges: EdgeIn[];
  canvas_notes: CanvasNoteIn[];
  timestamp: string;
}

export interface AdminUser {
  id: number;
  email: string;
  username: string;
  full_name: string | null;
  role: "user" | "admin" | "super_admin" | string;
  is_active: boolean;
  is_superuser: boolean;
  created_at: string;
  last_login_at: string | null;
  last_session_revoked_at: string | null;
  is_online: boolean;
}

export interface AdminBulkUserItemResult {
  username: string;
  email: string | null;
  id: number | null;
  status: "created" | "skipped" | "error" | string;
  reason: string | null;
}

export interface AdminBulkUserCreateResult {
  created: AdminBulkUserItemResult[];
  skipped: AdminBulkUserItemResult[];
  errors: AdminBulkUserItemResult[];
}

export interface AdminAuditLog {
  id: number;
  actor_user_id: number | null;
  actor_username: string | null;
  actor_email: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  ip_address: string | null;
  status_code: number | null;
  metadata_json: Record<string, unknown>;
  created_at: string;
}

export type WorkflowTemplateCategory = "automation" | "etl" | "monitoring" | "starter";

export interface WorkflowTemplate {
  id: string;
  name: string;
  description: string;
  category: WorkflowTemplateCategory;
  requires_configuration: boolean;
  tags?: string[];
  estimated_minutes?: number | null;
  onboarding_steps?: string[];
  nodes: NodeIn[];
  edges: EdgeIn[];
}

export type ScheduleFrequency =
  | "once"
  | "hourly"
  | "daily"
  | "weekly"
  | "biweekly"
  | "monthly"
  | "cron";

export interface Schedule {
  id: number;
  workflow_id: number;
  name: string;
  frequency: ScheduleFrequency;
  run_at_time: string | null;
  day_of_week: number | null;
  day_of_month: number | null;
  cron_expression: string | null;
  run_once_at: string | null;
  is_active: boolean;
  catchup_enabled: boolean;
  catchup_window_days: number;
  catchup_max_runs: number;
  catchup_anchor_at: string | null;
  execution_mode: "local" | "mesh";
  condition_type: string | null;
  condition_config: Record<string, unknown> | null;
  last_run_at: string | null;
  next_run_at: string | null;
  created_at: string;
  updated_at: string;
}

export type AdminRequestStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "in_progress"
  | "configured"
  | "cancelled";
export type AdminRequestType = "mesh_schedule_run" | "mesh_configuration";

export interface AdminRequest {
  id: number;
  request_uid: string;
  requester_id: number | null;
  reviewer_id: number | null;
  request_type: AdminRequestType;
  status: AdminRequestStatus;
  title: string;
  message: string | null;
  entity_type: string;
  entity_id: number | null;
  workflow_id: number | null;
  schedule_id: number | null;
  payload: Record<string, unknown>;
  detected_changes: Record<string, unknown>;
  review_comment: string | null;
  requester_username?: string | null;
  requester_full_name?: string | null;
  reviewer_username?: string | null;
  reviewer_full_name?: string | null;
  created_at: string;
  updated_at: string;
  reviewed_at: string | null;
}

export interface MyRequestsSummary {
  requests: AdminRequest[];
  schedules: Schedule[];
  workflows: Workflow[];
}

export interface AdminResourceMapping {
  projects: Record<string, number>;
  connections: Record<string, number>;
  secrets: Record<string, number>;
}

export interface ScheduleCalendarEvent {
  id: string;
  kind: "planned" | "execution";
  title: string;
  workflow_id: number;
  workflow_name: string;
  starts_at: string;
  schedule_id: number | null;
  schedule_name: string | null;
  execution_id: number | null;
  status: ExecutionStatus | "planned" | null;
  trigger: string | null;
}

export interface ScheduleRunAttempt {
  execution_id: number;
  status: ExecutionStatus;
  trigger: string;
  logical_date: string | null;
  started_at: string | null;
  message: string | null;
}

export interface ScheduleOccurrence {
  logical_date: string;
  planned_at: string | null;
  status: ExecutionStatus | "planned" | "unrecorded";
  executions: ScheduleRunAttempt[];
  issues: { code: string; message: string; trigger: string }[];
  can_retry: boolean;
}

export interface ScheduleActivity {
  day: string;
  timezone: string;
  schedule_active: boolean;
  execution_mode: string;
  occurrences: ScheduleOccurrence[];
}

export interface PreviousSuccessfulExecution {
  execution_id: number;
  same_schedule: boolean;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  nodes: Record<string, { status: ExecutionStatus; started_at: string | null; finished_at: string | null }>;
}

export interface ScheduleBackfillRequest {
  start: string;
  end: string;
  skip_existing: boolean;
  max_runs: number;
}

export interface ScheduleBackfillResponse {
  schedule_id: number;
  workflow_id: number;
  requested_count: number;
  created_count: number;
  skipped_count: number;
  executions: Execution[];
}

export type ExecutionStatus =
  | "pending"
  | "queued"
  | "running"
  | "success"
  | "failed"
  | "cancelled"
  | "paused"
  | "skipped";

export type NodeVisualStatus =
  | ExecutionStatus
  | "waiting"
  | "checking"
  | "condition_met";

export interface Execution {
  id: number;
  workflow_id: number;
  schedule_id: number | null;
  status: ExecutionStatus;
  state_version?: number;
  state_changed_at?: string | null;
  trigger: string;
  run_id: string | null;
  logical_date: string | null;
  run_config: Record<string, unknown>;
  parent_execution_id?: number | null;
  root_execution_id?: number | null;
  recovery_attempt?: number;
  started_at: string | null;
  finished_at: string | null;
  error_message: string | null;
  created_at: string;
}

export interface ExecutionBulkDeleteResult {
  deleted_ids: number[];
  deleted_count: number;
  node_executions_deleted: number;
  logs_deleted: number;
  xcoms_deleted: number;
}

export type ExecutionKind = "manual" | "manual_partial" | "single_node" | "schedule" | "system";

export interface ExecutionHistory {
  items: Execution[];
  total: number;
  page: number;
  page_size: number;
  kind_counts: Partial<Record<ExecutionKind, number>>;
  status_counts: Partial<Record<ExecutionStatus, number>>;
}

export interface NodeExecution {
  id: number;
  execution_id?: number;
  node_run_id?: number | string;
  event_sequence?: number;
  event_timestamp?: string | null;
  updated_at?: string | null;
  node_key: string;
  node_name: string;
  status: ExecutionStatus;
  state_version?: number;
  state_changed_at?: string | null;
  sensor_state?: string | null;
  loop_iteration?: number | null;
  loop_total?: number | null;
  loop_label?: string | null;
  loop_active?: boolean;
  quality_progress?: {
    completed: number;
    total: number;
    table_index?: number;
    table_total?: number;
    table_name?: string;
    checks_completed?: number;
    checks_total?: number;
    period_index?: number;
    period_total?: number;
    period_label?: string;
  } | null;
  visual_status?: NodeVisualStatus | string | null;
  queued_at?: string | null;
  started_at: string | null;
  finished_at: string | null;
  elapsed_ms?: number | null;
  live_elapsed_ms?: number | null;
  return_code: number | null;
  error_message: string | null;
  attempt: number;
  progress_percent: number;
  sla_seconds: number;
  deadline_seconds: number;
  sla_missed: boolean;
  deadline_missed: boolean;
  cache_reused?: boolean;
  reused_from_node_execution_id?: number | null;
  reused_duration_ms?: number | null;
  reused_from_execution_id?: number | null;
}

export interface ExecutionDetail extends Execution {
  node_executions: NodeExecution[];
  approval_requests?: ApprovalRequest[];
}

export interface ExecutionCanvasNode {
  node_key: string;
  name: string;
  type: NodeType | null;
  position_x: number;
  position_y: number;
  run: NodeExecution | null;
  decision: "true" | "false" | "approved" | "rejected" | null;
  failure: { category: string; action: string } | null;
  internal_graph?: ExecutionCanvasGraph | null;
  sensor?: {
    condition_type: string | null;
    phase: string | null;
    observed: string | null;
    attempt: number | null;
    next_check_at: string | null;
  } | null;
}

export interface ExecutionCanvasGraph {
  nodes: ExecutionCanvasNode[];
  edges: (Omit<EdgeIn, "label"> & { route: "used" | "unused" | "unknown" })[];
}

export interface ExecutionCanvas extends Pick<Execution,
  "id" | "workflow_id" | "status" | "created_at" | "started_at" | "finished_at" | "error_message"
>, ExecutionCanvasGraph {
  graph_source: "execution" | "version" | "unavailable";
  internal_scope?: { super_node_key: string; target_node_key: string } | null;
}

export interface ApprovalRequest {
  id: number;
  execution_id: number;
  node_key: string;
  node_name: string;
  title: string;
  message: string | null;
  status: "pending" | "approved" | "rejected" | "timed_out" | "cancelled" | string;
  required_comment: boolean;
  timeout_action: "approve" | "reject" | string;
  allowed_roles: string[];
  requested_at: string;
  expires_at: string | null;
  decided_at: string | null;
  decided_by_user_id: number | null;
  decided_by_name: string | null;
  decision_comment: string | null;
}

export interface WorkflowRecoveryPolicy {
  contract: "dagflow.workflow_recovery_policy.v1";
  enabled: boolean;
  mode: "exact_retry";
  max_recovery_attempts: number;
  initial_delay_seconds: number;
  backoff_multiplier: number;
  max_delay_seconds: number;
  jitter_seconds: number;
  max_recovery_window_seconds: number;
  allow_unknown_nodes: boolean;
  retry_unknown_failures: boolean;
  overlap_policy: "queue_new_runs";
  side_effect_policy: "block_if_uncertain";
}

export interface ExactRecoveryPlan {
  contract: "dagflow.execution_recovery.v2";
  mode: "exact_retry" | "current_retry";
  source_execution_id: number;
  root_execution_id: number;
  next_attempt: number;
  failure_roots: string[];
  reuse_nodes: string[];
  rerun_nodes: string[];
  excluded_nodes: string[];
  blocked_nodes: string[];
  unknown_safety_nodes: string[];
  unknown_failure_nodes: string[];
  permanent_failure_nodes: string[];
  source_fingerprints: Record<string, string>;
  current_fingerprints: Record<string, string>;
  source_drift_nodes: string[];
  uses_current_changes: boolean;
  failure_categories: Record<string, string>;
  python_project_recovery: Record<string, {
    status: "protected" | "review_required" | "not_compatible";
    message: string;
    confirmed_operations: number;
    pending_operations: number;
    preserved_operations: number;
    rerun_operations: number;
    blocked_operations: number;
    decision_digest: string;
    catalog_complete: boolean;
  }>;
  warnings: string[];
  blocked_reasons: string[];
  can_recover: boolean;
  can_recover_automatically: boolean;
  requires_manual_confirmation: boolean;
  plan_token: string;
}

export type PythonOperationRecoveryAction = "preserve" | "rerun" | "block" | "running";

export interface PythonOperationDecision {
  operation_id: number;
  operation_key: string;
  effect: "read" | "write" | "external" | "unknown";
  status: string;
  recovery_action: PythonOperationRecoveryAction;
  reason_code: string;
  reason: string;
  resumable: boolean;
  attempt: number;
  observed_execution_id: number;
  reused_from_execution_id: number | null;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  error_type: string | null;
}

export interface PythonOperationMap {
  contract: "dagflow.python_operation.v1";
  execution_id: number;
  root_execution_id: number;
  node_key: string;
  strict_contract: boolean;
  assessment_status: "protected" | "review_required" | "not_compatible";
  assessment_message: string;
  decision_digest: string;
  catalog_complete: boolean;
  total: number;
  preserved_operations: number;
  rerun_operations: number;
  blocked_operations: number;
  running_operations: number;
  offset: number;
  limit: number;
  operations: PythonOperationDecision[];
}

export interface ExecutionRecovery {
  id: number;
  workflow_id: number;
  root_execution_id: number;
  source_execution_id: number;
  child_execution_id: number | null;
  mode: string;
  status: "scheduled" | "dispatching" | "running" | "succeeded" | "failed" | "blocked" | "cancelled" | "exhausted";
  attempt: number;
  scheduled_at: string;
  claimed_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  policy_snapshot: Record<string, unknown>;
  plan: ExactRecoveryPlan | Record<string, unknown>;
  plan_token: string;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface RecoveryCreateResponse {
  recovery: ExecutionRecovery;
  execution_id: number | null;
}

export interface ExecutionLog {
  id: number;
  node_key: string | null;
  timestamp: string;
  stream: "stdout" | "stderr" | "system";
  line: string;
}

export interface NodeXCom {
  id: number;
  execution_id: number;
  node_key: string;
  key: string;
  value: unknown;
  created_at: string;
}

export interface EtlPreview {
  summary_columns?: string[];
  node_key: string;
  source: string;
  execution_id: number | null;
  transform_source?: { execution_id: number | null; revision: string };
  path: string;
  format: string;
  columns: string[];
  available_columns?: string[];
  column_offset?: number;
  column_limit?: number;
  schema?: Record<string, string>;
  rows: Record<string, unknown>[];
  total_rows: number | null;
  filtered_rows?: number | null;
  has_more?: boolean;
  offset?: number;
  limit?: number | null;
  profile?: EtlPreviewProfile | null;
  section?: string;
  report?: unknown;
}

export type DatasetFilterOperator = "==" | "!=" | ">" | ">=" | "<" | "<=" | "contains" | "in" | "is_null" | "is_not_null";
export type DatasetCalculation = "add" | "subtract" | "multiply" | "divide";

export type DatasetTransformRecipe =
  | { kind: "select"; columns: string[] }
  | { kind: "rename"; column: string; name: string }
  | { kind: "filter"; column: string; operator: DatasetFilterOperator; value: string }
  | { kind: "calculate"; column: string; name: string; operator: DatasetCalculation; value: number };

export interface DatasetTransformResult {
  node_type: "etl_select_columns" | "etl_rename_columns" | "etl_filter_rows" | "etl_add_column";
  config: Record<string, unknown>;
  input_rows: number;
  output_rows: number;
  columns: string[];
  output_columns: number;
  schema: Record<string, string>;
  rows: Record<string, unknown>[];
}

export interface EtlPreviewProfile {
  row_count: number;
  unique_count_method?: "approximate" | "exact";
  columns: Array<{
    column: string;
    dtype: string;
    null_count: number;
    null_pct: number;
    unique_count: number;
  }>;
}

export interface EtlSchema {
  node_key: string;
  source: string;
  execution_id: number | null;
  path: string;
  format: string;
  columns: string[];
  schema: Record<string, string>;
  total_rows: number | null;
}

export interface ModelScoringDiagnostic {
  ready: boolean;
  status: "ready" | "warning" | "blocked";
  issues: Array<{ level: "error" | "warning" | string; title: string; detail: string }>;
  warnings: Array<{ level: "error" | "warning" | string; title: string; detail: string }>;
  model: {
    path: string;
    format: string;
    kind: string;
    feature_columns: string[];
    feature_source: string;
    output_columns?: {
      prediction?: string;
      score?: string;
    };
    detected_sklearn_version: string;
    current_sklearn_version: string;
    sklearn_version_match: boolean;
    sklearn_version_policy: string;
    runtime?: {
      isolated: boolean;
      scope: string;
      path: string;
      sklearn_version: string;
      installed_sklearn_version?: string;
    };
  };
  dataset: {
    path: string;
    columns: string[];
    schema: Record<string, string>;
    row_count: number | null;
  };
  validation: {
    feature_count: number;
    missing_features: string[];
    extra_columns: string[];
    extra_column_count: number;
    bucket_column: string;
    bucket_valid: boolean;
    scoring_mode: "full" | "batch" | string;
    batch_size: number;
    estimated_batches: number | null;
  };
}

export interface EtlNodeRuntimeState {
  node_key: string;
  execution_id: number | null;
  status: ExecutionStatus | "idle";
  runtime_state?:
    | "not_configured"
    | "configured"
    | "running"
    | "executed"
    | "cache_available"
    | "preview_available"
    | "stale_config"
    | "error";
  configured?: boolean;
  cache_available: boolean;
  cache_bytes?: number | null;
  memory_bytes?: number | null;
  memory_label?: string;
  resource_peak_rss_bytes?: number | null;
  resource_peak_rss_label?: string;
  resource_cpu_percent_avg?: number | null;
  resource_cpu_percent_peak?: number | null;
  resource_cpu_seconds?: number | null;
  resource_thread_cpu_seconds?: number | null;
  resource_wall_seconds?: number | null;
  resource_sampler?: string | null;
  resource_scope?: string | null;
  cache_health?: {
    status: "missing" | "ok" | "large" | "not_previewable" | string;
    bytes?: number | null;
    label?: string;
    managed?: boolean;
  };
  preview_available: boolean;
  output_path: string | null;
  report_path: string | null;
  html_path?: string | null;
  html_bytes?: number | null;
  report_bytes?: number | null;
  schema: Record<string, string> | null;
  schema_health?: {
    column_count: number;
    unknown_column_count: number;
    numeric_column_count: number;
    row_count?: number | null;
    quality: "ok" | "warning" | "unknown" | string;
    unknown_columns?: string[];
  };
  row_count: number | null;
  started_at?: string | null;
  finished_at?: string | null;
  last_run_at: string | null;
  duration_ms: number | null;
  avg_duration_ms?: number | null;
  success_rate_last_5?: number | null;
  performance_trend?: {
    runs: number;
    last_duration_ms?: number | null;
    previous_duration_ms?: number | null;
    direction: "stable" | "slower" | "faster" | string;
    avg_rows?: number | null;
    avg_cache_bytes?: number | null;
  };
  config_hash?: string | null;
  latest_config_hash?: string | null;
  warnings?: string[];
  history?: Array<{
    execution_id: number;
    run_id: string;
    status: ExecutionStatus;
    started_at: string | null;
    finished_at: string | null;
    duration_ms: number | null;
    row_count?: number | null;
    cache_bytes?: number | null;
    output_path?: string | null;
    report_path?: string | null;
    html_path?: string | null;
    html_bytes?: number | null;
    report_bytes?: number | null;
    query_sql?: string | null;
    preview_available?: boolean;
    error_message: string | null;
    attempt: number;
  }>;
  error_message: string | null;
}

export interface EtlRuntimeState {
  workflow_id: number;
  nodes: EtlNodeRuntimeState[];
}

export interface EtlCacheInventoryItem {
  workflow_id?: number | null;
  workflow_name?: string | null;
  path: string;
  relative_path: string;
  name: string;
  node_key: string | null;
  node_keys?: string[];
  node_id?: number | null;
  node_ids?: number[];
  node_name?: string | null;
  node_type?: string | null;
  execution_id: number | null;
  execution_ids?: number[];
  xcom_ids?: number[];
  xcom_keys?: string[];
  referenced: boolean;
  managed: boolean;
  legacy_frozen_upstream?: boolean;
  compactable?: boolean;
  size_bytes: number;
  size_label: string;
  modified_at: string;
  extension: string;
  format: string;
  previewable: boolean;
  row_count?: number | null;
  memory_bytes?: number | null;
  memory_label?: string;
  resource_peak_rss_bytes?: number | null;
  resource_peak_rss_label?: string;
  resource_cpu_percent_avg?: number | null;
  resource_cpu_percent_peak?: number | null;
  resource_cpu_seconds?: number | null;
  resource_thread_cpu_seconds?: number | null;
  resource_wall_seconds?: number | null;
  resource_sampler?: string | null;
  resource_scope?: string | null;
  schema_columns?: number | null;
}

export interface EtlCacheInventoryNode {
  workflow_id?: number | null;
  workflow_name?: string | null;
  node_key: string;
  node_id?: number | null;
  node_name?: string | null;
  node_type?: string | null;
  file_count: number;
  size_bytes: number;
  size_label: string;
  memory_bytes?: number | null;
  memory_label?: string;
  resource_peak_rss_bytes?: number | null;
  resource_peak_rss_label?: string;
  resource_cpu_percent_avg?: number | null;
  resource_cpu_percent_peak?: number | null;
  resource_cpu_seconds?: number | null;
  resource_thread_cpu_seconds?: number | null;
  resource_wall_seconds?: number | null;
  resource_sampler?: string | null;
  resource_scope?: string | null;
  largest_file?: EtlCacheInventoryItem | null;
}

export interface EtlCacheInventory {
  workflow_id: number | null;
  scope?: "workflow" | "all";
  generated_at: string;
  root: string;
  summary: {
    workflow_count?: number;
    total_files: number;
    total_bytes: number;
    total_label: string;
    referenced_files: number;
    referenced_bytes: number;
    referenced_label: string;
    legacy_frozen_files?: number;
    legacy_frozen_bytes?: number;
    legacy_frozen_label?: string;
    largest_files: EtlCacheInventoryItem[];
    node_count: number;
  };
  nodes: EtlCacheInventoryNode[];
  items: EtlCacheInventoryItem[];
}

export interface EtlCacheOverview {
  root: string;
  generated_at: string;
  summary: EtlCacheInventory["summary"];
  nodes: Array<Omit<EtlCacheInventoryNode, "largest_file"> & { has_cache_paths: boolean }>;
  workflows: Array<{
    workflow_id: number | null;
    workflow_name: string | null;
    total_bytes: number;
    total_label: string;
    file_count: number;
    node_count: number;
  }>;
}

export interface EtlCacheFileDeleteResult {
  workflow_id: number;
  dry_run: boolean;
  deleted_files: number;
  deleted_bytes: number;
  deleted_label: string;
  deleted_paths: string[];
  rejected_paths: string[];
  deleted_xcoms: number;
  affected_xcoms?: number;
  affected_node_keys?: string[];
}

export interface EtlCacheCompactLegacyResult {
  workflow_id: number | null;
  scope: "workflow" | "all";
  dry_run: boolean;
  workflow_count: number;
  legacy_xcoms_found: number;
  xcoms_rewritten: number;
  skipped_xcoms: number;
  inspected_legacy_files: number;
  deleted_files: number;
  deleted_bytes: number;
  deleted_label: string;
  deleted_paths?: string[];
  remaining_legacy_files: number;
  remaining_legacy_bytes: number;
  remaining_legacy_label: string;
}

export interface DashboardSummary {
  workflows: number;
  accessible_workflows?: number;
  active_schedules: number;
  mesh_schedules?: number;
  projects: number;
  unhealthy_connections?: number;
  pending_admin_requests?: number;
  pending_my_requests?: number;
  approved_my_requests?: number;
  failed_last_24h?: number;
  running_executions?: number;
  upcoming_schedules?: {
    id: number;
    workflow_id: number;
    workflow_name: string;
    name: string;
    frequency: ScheduleFrequency | string;
    execution_mode: "local" | "mesh" | string;
    next_run_at: string | null;
    last_run_at: string | null;
    run_at_time?: string | null;
    day_of_week?: number | null;
    day_of_month?: number | null;
    run_once_at?: string | null;
    cron_expression: string | null;
  }[];
  recent_failures?: {
    id: number;
    workflow_id: number;
    workflow_name: string;
    started_at: string | null;
    finished_at: string | null;
    created_at: string;
    error_message: string | null;
  }[];
  readiness_score?: number;
  readiness_status?: "excellent" | "stable" | "attention" | "critical";
  operational_actions?: {
    key: string;
    label: string;
    count: number;
    target: string;
    severity: "success" | "warning" | "error";
  }[];
  executions_by_status: Record<string, number>;
  executions_per_workflow: Record<string, number>;
  last_execution_per_workflow: Record<
    string,
    {
      id: number;
      status: ExecutionStatus;
      started_at: string | null;
      finished_at: string | null;
    }
  >;
}

export interface DashboardBootstrap {
  summary: DashboardSummary;
  workflows: Workflow[];
  projects: Project[];
  recent_executions: Execution[];
}

export interface UiBootstrap {
  dashboard_bootstrap: DashboardBootstrap | null;
  workflows: Workflow[];
  projects: Project[];
  schedules: Schedule[];
  executions: Execution[];
  connections: IntegrationConnection[];
  secrets: Secret[];
  variables: GlobalVariable[];
  vault_status: SecretVaultStatus;
  my_requests: AdminRequest[];
  admin_requests_pending: AdminRequest[];
  admin_pending_requests: { pending: number };
}

export interface WorkflowEditorBootstrap {
  contract: "dagflow.workflow_editor_bootstrap.v1";
  revision: string;
  generated_at: string;
  workflow: WorkflowDetail;
  executions: Execution[];
  latest_execution: ExecutionDetail | null;
  node_executions?: NodeExecution[];
  schedules: Schedule[];
  sensor_summary: WorkflowSensorSummary | null;
  sensor_outputs: WorkflowSensorOutput[];
  etl_state: EtlRuntimeState | null;
  sections: Record<string, "ok" | "degraded" | "omitted" | string>;
}

export interface WorkflowIndexEntry {
  workflow: WorkflowDetail;
  preflight: WorkflowPreflight | null;
  active_execution: WorkflowActiveExecution | null;
  sensor_summary: WorkflowSensorSummary | null;
  sections: Record<string, "ok" | "degraded" | "omitted" | string>;
}

export interface WorkflowIndexBootstrap {
  contract: "dagflow.workflow_index_bootstrap.v1";
  revision: string;
  generated_at: string;
  workflows: WorkflowIndexEntry[];
}

export interface DatasetHandle {
  node_key: string;
  contract: "dagflow.dataset_handle";
  version: string;
  uri: string;
  format: string;
  storage: string;
  exists: boolean;
  size_bytes: number | null;
  file_count: number;
  row_count: number | null;
  column_count: number | null;
  schema: Record<string, string>;
  estimated_memory_bytes: number | null;
  fingerprint: string | null;
  fingerprint_method: string | null;
  capabilities: Record<string, boolean>;
}

export interface ExecutionDatasetsPayload {
  contract: string;
  version: string;
  execution_id: number;
  datasets: DatasetHandle[];
}

export interface ExecutionCapsulePayload {
  execution_id: number;
  schema_version: string;
  workflow_checksum: string;
  environment_fingerprint: string;
  status: "open" | "finalized" | string;
  created_at: string;
  finalized_at: string | null;
  manifest: Record<string, unknown>;
}

export interface ExecutionTelemetryPayload {
  contract: string;
  version: string;
  trace_id: string;
  execution_id: number;
  status: string;
  agent_key: string | null;
  summary: {
    wall_ms: number | null;
    queue_ms: number | null;
    node_count: number;
    dataset_count: number;
    critical_path: string[];
    critical_path_ms: number;
    peak_rss_bytes: number;
    cpu_seconds: number;
  };
  spans: Array<{
    trace_id: string;
    span_id: string;
    parent_span_ids: string[];
    name: string;
    node_key: string;
    status: string;
    started_at: string | null;
    finished_at: string | null;
    duration_ms: number | null;
    queue_ms: number | null;
    attempt: number;
    attributes: Record<string, unknown>;
  }>;
}

export interface ExecutionAgentPlatformPayload {
  contract: string;
  version: string;
  summary: {
    total: number;
    online: number;
    offline: number;
    active_leases: number;
    capacity: number;
    queued_tasks: number;
    orphaned_tasks: number;
  };
  agents: Array<{
    agent_key: string;
    name: string;
    kind: "embedded" | "worker" | "workstation" | string;
    status: string;
    host: string | null;
    platform: string | null;
    python: string | null;
    version: string | null;
    max_concurrency: number;
    active_leases: number;
    capabilities: Record<string, unknown>;
    labels: Record<string, unknown>;
    last_seen_at: string | null;
    desired_state: "active" | "draining" | string;
    shared_with_team: boolean;
    queued_tasks: number;
    running_tasks: number;
    orphaned_tasks: number;
  }>;
}
