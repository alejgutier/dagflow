import type { NodeType } from "../../../../lib/types";
import { coerceQueryLzReturnStatementIndex } from "../components/QueryLzSqlWorkbench";
import type { NodeFormState } from "./types";
import { SPARKY_HOSTNAMES, SPARKY_WRITE_MODES } from "./harborSparkyConfig";
import { normalizeSensorIngestionMode, normalizeSensorOutputMode, normalizeSensorType, SENSOR_TIMING_DEFAULTS, TABLE_CONDITION } from "./sensorLoopConfig";
import { SENSOR_STATS_DATE_CONFIG_VERSION } from "../flowNodeConfig";
import { normalizeNodeOrchestratorStepSnapshots } from "../../../../lib/nodeOrchestratorPlan";
import { normalizedQueryLzTimeoutConfig } from "./queryLzTimeout";
import { emailResultMessage, normalizeEmailMessage } from "./emailMessages";
import { normalizeMonthlyRangeConfig } from "./loopPeriods";

export const SENSOR_CONTROL_RESUME_POLICIES = new Set([
  "manual",
  "in_1_hour",
  "in_4_hours",
  "next_day",
  "next_business_day",
  "in_x_days",
  "in_7_days",
]);

export function clearRemovedNodePolicy(state: NodeFormState): NodeFormState {
  return {
    ...state,
    pool_id: null,
    pool_slots: 1,
    queue_id: null,
    timeout_seconds: 0,
    sla_seconds: 0,
    deadline_seconds: 0,
  };
}

export function normalizeNodeStateForSave(state: NodeFormState, type: NodeType): NodeFormState {
  const cleaned = clearRemovedNodePolicy(state);
	  if (type === "loop_start") {
	    return { ...cleaned, config: normalizeMonthlyRangeConfig(cleaned.config) };
	  }
	  if (type === "python_project") {
	    const config = { ...cleaned.config };
	    if (config.execution_mode === "file") {
	      config.main_file = String(config.main_file ?? "").trim().replaceAll("\\", "/");
	      delete config.orchestrator_steps;
	      return { ...cleaned, config };
	    }
	    const snapshots = normalizeNodeOrchestratorStepSnapshots(config.orchestrator_steps);
	    if (snapshots.length) config.orchestrator_steps = snapshots;
	    else delete config.orchestrator_steps;
	    return { ...cleaned, config };
	  }
	  if (type === "sensor") {
    const sensorType = normalizeSensorType(cleaned.config.sensor_type);
    const {
      path: _legacyPath,
      url: _legacyUrl,
      method: _legacyMethod,
      expected_status_min: _legacyMin,
      expected_status_max: _legacyMax,
      request_timeout_seconds: _legacyRequestTimeout,
      ...config
    } = cleaned.config;
    const normalizedConfig: Record<string, unknown> = {
      ...config,
      enabled: config.enabled !== false,
      sensor_type: sensorType,
      recurrence_mode: String(config.recurrence_mode ?? "interval") === "once" ? "once" : "interval",
    };
    for (const [key, value] of Object.entries(SENSOR_TIMING_DEFAULTS)) {
      if (config[key] === "") normalizedConfig[key] = value;
    }
    if (sensorType === "query_lz_ingestion") {
      normalizedConfig.ingestion_mode = normalizeSensorIngestionMode(
        config.ingestion_mode ??
          (config.expected_dates && !config.target_sql ? "parameters" : "reference_table"),
      );
      const sensorOutputMode = normalizeSensorOutputMode(config);
      normalizedConfig.sensor_output_mode = sensorOutputMode;
      normalizedConfig.date_selection_mode =
        sensorOutputMode === "true" ? "matched" : sensorOutputMode === "false" ? "missing" : "both";
      normalizedConfig.stats_date_config_version = SENSOR_STATS_DATE_CONFIG_VERSION;
      delete normalizedConfig.date_column;
      delete normalizedConfig.stats_date_expression;
      delete normalizedConfig.source_date_column;
      delete normalizedConfig.target_date_column;
      delete normalizedConfig.select_missing_dates;
    } else if (sensorType === TABLE_CONDITION) {
      normalizedConfig.sensor_output_mode = normalizeSensorOutputMode(config);
      delete normalizedConfig.date_selection_mode;
      delete normalizedConfig.select_missing_dates;
    } else {
      delete normalizedConfig.ingestion_mode;
      delete normalizedConfig.date_selection_mode;
      normalizedConfig.sensor_output_mode = "true";
      delete normalizedConfig.select_missing_dates;
    }
    return {
      ...cleaned,
	      config: normalizedConfig,
	    };
	  }
	  if (type === "sensor_control") {
	    const action = String(cleaned.config.action ?? "pause") === "resume" ? "resume" : "pause";
	    const targetScope = String(cleaned.config.target_scope ?? "all") === "selected" ? "selected" : "all";
	    const rawTargets = cleaned.config.target_sensor_node_keys;
	    const targetSensorNodeKeys = Array.isArray(rawTargets)
	      ? rawTargets.map((item) => String(item).trim()).filter(Boolean)
	      : String(rawTargets ?? "")
	          .split(/[\n,;]+/)
	          .map((item) => item.trim())
	          .filter(Boolean);
	    const rawResumePolicy = String(cleaned.config.resume_policy ?? "manual").trim();
	    const resumePolicy =
	      action === "pause" && SENSOR_CONTROL_RESUME_POLICIES.has(rawResumePolicy)
	        ? rawResumePolicy
	        : "manual";
	    return {
	      ...cleaned,
	      config: {
	        action,
	        target_scope: targetScope,
	        target_sensor_node_keys: targetScope === "selected" ? targetSensorNodeKeys : [],
	        resume_policy: resumePolicy,
	        resume_days: Math.max(1, Math.min(365, Number(cleaned.config.resume_days ?? 1) || 1)),
	        reactivate_time: String(cleaned.config.reactivate_time ?? "06:00").trim() || "06:00",
	        timezone: "America/Bogota",
	      },
	    };
	  }
	  if (type === "run_cdp_job") {
    return {
      ...cleaned,
      config: {
        ...cleaned.config,
        api_mode: "v2",
      },
    };
  }
  if (type === "harbor") {
    return {
      ...cleaned,
      config: {
        ...cleaned.config,
        operation: cleaned.config.operation ?? "migrate_to_cdp",
        process_zone: cleaned.config.process_zone ?? "proceso",
        target_process_zone: cleaned.config.target_process_zone ?? cleaned.config.process_zone ?? "proceso",
        partition_mode: cleaned.config.partition_mode ?? "none",
        fmt: cleaned.config.fmt ?? "parquet",
        strategy: cleaned.config.strategy ?? "multiple",
        delimiter: cleaned.config.delimiter ?? ";",
        install_harbor: cleaned.config.install_harbor !== false,
      },
    };
  }
  if (type === "sparky") {
    const rawEnvironment = String(cleaned.config.environment ?? "onpremise");
    const environment = rawEnvironment === "cloud" ? "cloud" : "onpremise";
    const rawUploadMode = String(cleaned.config.upload_mode ?? "dataframe");
    const uploadMode = rawUploadMode === "csv" || rawUploadMode === "excel" ? rawUploadMode : "dataframe";
    const rawWriteMode = String(cleaned.config.modo ?? "overwrite");
    const modo = SPARKY_WRITE_MODES.includes(rawWriteMode as (typeof SPARKY_WRITE_MODES)[number])
      ? rawWriteMode
      : "overwrite";
    const normalizedSparkyConfig = { ...cleaned.config };
    [
      "compress",
      "sparky_package",
      "sparky_requirement",
      "sparky_version",
      "python_executable",
      "runtime_root",
      "sparky_runtime_root",
      "runtime_extra_packages",
      "sparky_runtime_extra_requirements",
      "install_sparky_runtime",
      "sparky_pip_check",
      "force_runtime_reinstall",
    ].forEach((key) => {
      delete normalizedSparkyConfig[key];
    });
    return {
      ...cleaned,
      config: {
        ...normalizedSparkyConfig,
        environment,
        upload_mode: uploadMode,
        hostname: cleaned.config.hostname ?? SPARKY_HOSTNAMES[0],
        project_name: cleaned.config.project_name ?? "dagflow_sparky",
        modo,
        spark_options: cleaned.config.spark_options ?? "",
        csv_sep: cleaned.config.csv_sep ?? ";",
        csv_header: cleaned.config.csv_header !== false,
        encoding: cleaned.config.encoding ?? "utf-8",
      },
    };
  }
  if (type === "query_lz") {
    const sql = String(cleaned.config.sql ?? "");
    const resultMode = String(cleaned.config.result_mode ?? "preview").toLowerCase() === "preview" ? "preview" : "full";
    const previewLimit = Math.max(1, Math.min(1000000, Number(cleaned.config.preview_limit || 10000) || 10000));
    const fetchBatchSize = Math.max(1000, Math.min(250000, Number(cleaned.config.fetch_batch_size || 50000) || 50000));
    return {
      ...cleaned,
      config: {
        ...cleaned.config,
        ...normalizedQueryLzTimeoutConfig(cleaned.config),
        result_mode: resultMode,
        preview_limit: previewLimit,
        fetch_batch_size: fetchBatchSize,
        return_statement_index: coerceQueryLzReturnStatementIndex(sql, cleaned.config.return_statement_index),
      },
    };
  }
  if (type === "flow_control") {
    const mode = String(cleaned.config.mode ?? "join") === "split" ? "split" : "join";
    return {
      ...cleaned,
      config: {
        mode,
        branch_count: Math.max(2, Math.min(5, Math.trunc(Number(cleaned.config.branch_count ?? 2) || 2))),
        completion_policy:
          mode === "join" && String(cleaned.config.completion_policy ?? "all_success") === "all_done"
            ? "all_done"
            : "all_success",
      },
    };
  }
  if (type === "human_approval") {
    const rawRoles = cleaned.config.allowed_roles;
    const allowedRoles = Array.isArray(rawRoles)
      ? rawRoles.map(String)
      : String(rawRoles ?? "").split(/[,;\n]+/);
    return {
      ...cleaned,
      config: {
        title: String(cleaned.config.title ?? "Aprobación requerida").trim().slice(0, 255) || "Aprobación requerida",
        message: String(cleaned.config.message ?? "").trim(),
        required_comment: cleaned.config.required_comment === true,
        timeout_minutes: Math.max(
          0,
          Math.min(525_600, Math.trunc(Number(cleaned.config.timeout_minutes ?? 0) || 0)),
        ),
        timeout_action: String(cleaned.config.timeout_action ?? "reject") === "approve" ? "approve" : "reject",
        allowed_roles: [...new Set(allowedRoles.map((role) => role.trim().toLowerCase()).filter(Boolean))].slice(0, 25),
      },
    };
  }
  if (type === "table_ingestion_stats") {
    const tables = Array.isArray(cleaned.config.tables)
      ? cleaned.config.tables.map(String)
      : String(cleaned.config.tables ?? "").split(/[\n,;]+/);
    const rawFilters = Array.isArray(cleaned.config.filters) ? cleaned.config.filters : [];
    const statsConfig = { ...cleaned.config };
    delete statsConfig.date_expression;
    delete statsConfig.date_column;
    delete statsConfig.stats_date_expression;
    delete statsConfig.max_lag_days;
    delete statsConfig.freshness_reference_date;
    return {
      ...cleaned,
      config: {
        ...statsConfig,
        tables: [...new Set(tables.map((item) => item.trim()).filter(Boolean))].slice(0, 500),
        reference_date: String(cleaned.config.reference_date ?? "$fechahoy").trim() || "$fechahoy",
        query_timeout_seconds: Math.max(1, Math.min(3600, Math.trunc(Number(cleaned.config.query_timeout_seconds ?? 60) || 60))),
        filter_combine: String(cleaned.config.filter_combine ?? "and") === "or" ? "or" : "and",
        filters: rawFilters
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
          .map((item) => ({
            column: String(item.column ?? "").trim(),
            op: String(item.op ?? "eq").trim().toLowerCase(),
            value: item.value ?? "",
          }))
          .filter((item) => item.column),
        fail_on_table_error: cleaned.config.fail_on_table_error === true,
      },
    };
  }
  if (type !== "send_email") return cleaned;
  const attachmentNodeKeys = cleaned.config.attachment_node_keys ?? cleaned.config.html_attachment_node_keys ?? [];
  const rawBodyTableNodeKeys = cleaned.config.body_table_node_keys;
  const bodyTableNodeKeys = Array.isArray(rawBodyTableNodeKeys)
    ? rawBodyTableNodeKeys.map(String).map((item) => item.trim()).filter(Boolean)
    : String(rawBodyTableNodeKeys ?? "").split(/[\n,;]+/).map((item) => item.trim()).filter(Boolean);
  const rawAttachments = cleaned.config.attachments;
  const attachments = Array.isArray(rawAttachments)
    ? rawAttachments.map(String).map((item) => item.trim()).filter(Boolean)
    : String(rawAttachments ?? "").split(/[\n,;]+/).map((item) => item.trim()).filter(Boolean);
  const rawEngine = String(cleaned.config.mail_engine ?? "").trim().toLowerCase();
  const mailEngine = ["graph", "microsoft_graph"].includes(rawEngine) ? "graph"
    : rawEngine === "classic" ? "classic" : "auto";
  return {
    ...cleaned,
    config: {
      mail_engine: mailEngine,
      ...(mailEngine !== "classic" && cleaned.config.connection_id ? { connection_id: cleaned.config.connection_id } : {}),
      ...Object.fromEntries(["sender", "from", "mailbox"].filter((key) => cleaned.config[key]).map((key) => [key, cleaned.config[key]])),
      to: cleaned.config.to ?? "",
      cc: cleaned.config.cc ?? "",
      hidden_recipients: cleaned.config.hidden_recipients ?? cleaned.config.bcc ?? "",
      subject: cleaned.config.subject ?? "",
      body: cleaned.config.body ?? "",
      html: cleaned.config.html ?? true,
      attachments: [...new Set(attachments)],
      attachment_node_keys: attachmentNodeKeys,
      body_table_node_keys: [...new Set(bodyTableNodeKeys)],
      auto_attach_upstream_html: false,
      ...(cleaned.config.result_messages || cleaned.config.message_mode === "by_result" ? {
        message_mode: cleaned.config.message_mode === "by_result" ? "by_result" : "single",
        share_recipients: cleaned.config.share_recipients !== false,
        result_messages: Object.fromEntries((["success", "failure"] as const).map((outcome) => {
          const message = emailResultMessage(cleaned.config, outcome);
          return [outcome, { ...normalizeEmailMessage(message), enabled: message.enabled === true }];
        })),
      } : {}),
    },
  };
}
