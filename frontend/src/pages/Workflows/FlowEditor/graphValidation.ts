import type { Edge, Node } from "@xyflow/react";
import { qualityConfigErrors } from "./dataQualityLz";
import {
  ATTACHMENT_SAFE_EMAIL_DOMAINS,
  emailsOutsideAttachmentSafeDomains,
  parseEmailRecipients,
} from "../../../lib/corporateEmail";
import type { EdgeIn, NodeType } from "../../../lib/types";
import { isEtlNodeType, nodeProducesDataset } from "./nodeContracts";
import { normalizeSensorOutputMode, normalizeSensorType, sensorUsesExpectedDate, TABLE_CONDITION } from "./nodeConfig/sensorLoopConfig";
import { unsafeEmailAttachmentExtension } from "./nodeConfig/email";
import { enabledEmailConfigs } from "./nodeConfig/emailMessages";
import { monthlyLoopPreview, usesMonthlyRange } from "./nodeConfig/loopPeriods";
import { checkShellCommands, shellBatchFiles, shellMode, SHELL_MAX_BATCH_FILES } from "./nodeConfig/shellCommands";

interface SfNodeData {
  label: string;
  type: NodeType;
  config: Record<string, unknown>;
}

export interface GraphIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
  node_key?: string | null;
  edge_key?: string | null;
}

function edgeKey(edge: Edge) {
  return `${edge.source}->${edge.target}`;
}

function isLoopBackEdge(edge: Edge, nodesById: Map<string, Node>) {
  const source = nodesById.get(edge.source)?.data as unknown as SfNodeData | undefined;
  const target = nodesById.get(edge.target)?.data as unknown as SfNodeData | undefined;
  return source?.type === "loop_end" && target?.type === "loop_start";
}

function isDatasetNodeType(type?: NodeType) {
  return nodeProducesDataset(type);
}

const XCOM_REF_PATTERN = /\{\{\s*xcom\.([A-Za-z0-9_-]+)(?:\.([A-Za-z_][A-Za-z0-9_.-]*))?\s*\}\}/g;

function referencedXcomNodeKeys(value: unknown): Set<string> {
  if (typeof value === "string") {
    const keys = new Set<string>();
    XCOM_REF_PATTERN.lastIndex = 0;
    let match = XCOM_REF_PATTERN.exec(value);
    while (match) {
      if (match[1]) keys.add(match[1]);
      match = XCOM_REF_PATTERN.exec(value);
    }
    return keys;
  }
  if (Array.isArray(value)) {
    const keys = new Set<string>();
    for (const item of value) {
      for (const key of referencedXcomNodeKeys(item)) keys.add(key);
    }
    return keys;
  }
  if (value && typeof value === "object") {
    const keys = new Set<string>();
    for (const item of Object.values(value as Record<string, unknown>)) {
      for (const key of referencedXcomNodeKeys(item)) keys.add(key);
    }
    return keys;
  }
  return new Set();
}

function xcomReferenceConfigForNode(data: SfNodeData): unknown {
  const config = data.config ?? {};
  if (data.type === "send_email") return enabledEmailConfigs(config);
  if (data.type !== "super_node") return config;
  return Object.fromEntries(
    Object.entries(config).filter(([key]) => !["internal_nodes", "internal_edges", "internal_notes"].includes(key)),
  );
}

function detectCycle(nodes: Node[], edges: Edge[]) {
  const nodeKeys = new Set(nodes.map((node) => node.id));
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const indegree = new Map(nodes.map((node) => [node.id, 0]));
  const children = new Map<string, string[]>();
  for (const edge of edges) {
    if (!nodeKeys.has(edge.source) || !nodeKeys.has(edge.target)) continue;
    if (isLoopBackEdge(edge, nodesById)) continue;
    indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
    children.set(edge.source, [...(children.get(edge.source) ?? []), edge.target]);
  }
  const queue = [...indegree.entries()]
    .filter(([, degree]) => degree === 0)
    .map(([key]) => key);
  let seen = 0;
  while (queue.length > 0) {
    const key = queue.shift()!;
    seen += 1;
    for (const child of children.get(key) ?? []) {
      const next = (indegree.get(child) ?? 0) - 1;
      indegree.set(child, next);
      if (next === 0) queue.push(child);
    }
  }
  if (seen === nodes.length) return [];
  return [...indegree.entries()]
    .filter(([, degree]) => degree > 0)
    .map(([key]) => key);
}

function reachableFrom(startKey: string, children: Map<string, string[]>) {
  const seen = new Set<string>();
  const stack = [...(children.get(startKey) ?? [])];
  while (stack.length > 0) {
    const key = stack.pop()!;
    if (seen.has(key)) continue;
    seen.add(key);
    stack.push(...(children.get(key) ?? []));
  }
  return seen;
}

function isBlank(value: unknown) {
  return value == null || String(value).trim() === "";
}

function hasPythonScriptPath(config: Record<string, unknown>) {
  if (!isBlank(config.script_path)) return true;
  if (!Array.isArray(config.scripts)) return false;
  return config.scripts.some((item) => {
    if (!item || typeof item !== "object") return false;
    const record = item as Record<string, unknown>;
    return record.enabled !== false && !isBlank(record.path ?? record.script_path);
  });
}

function firstText(config: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = config[key];
    if (!isBlank(value)) return String(value);
  }
  return "";
}

function hasListValue(value: unknown) {
  if (Array.isArray(value)) return value.some((item) => !isBlank(item));
  return !isBlank(value);
}

function hasMappingValue(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.entries(value as Record<string, unknown>).some(
    ([key, item]) => !isBlank(key) && !isBlank(item),
  );
}

function hasValidFilter(value: unknown) {
  if (!Array.isArray(value)) return false;
  return value.some((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    const filter = item as Record<string, unknown>;
    const op = String(filter.op ?? "==").toLowerCase();
    const opNeedsValue = !["is_null", "is_not_null", "null", "not_null"].includes(op);
    return !isBlank(filter.column) && !isBlank(filter.op) && (!opNeedsValue || !isBlank(filter.value));
  });
}

function hasValidAggregation(value: unknown) {
  if (!Array.isArray(value)) return false;
  const aggregations = value.filter(
    (item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)),
  );
  return aggregations.length > 0 && aggregations.every((aggregation) => {
    const op = String(aggregation.op ?? aggregation.function ?? "").trim().toLowerCase();
    return Boolean(op) && (op === "count" || !isBlank(aggregation.column));
  });
}

function hasSingleEtlInput(config: Record<string, unknown>) {
  return !isBlank(config.input_path) || !isBlank(config.input_node_key) || !isBlank(config.dataset_node_key);
}

function appendEtlIssue(
  issues: GraphIssue[],
  node: Node,
  name: string,
  missing: string[],
) {
  const unique = [...new Set(missing.filter(Boolean))];
  if (unique.length === 0) return;
  issues.push({
    severity: "error",
    code: "etl_incomplete",
    node_key: node.id,
    message: `El nodo '${name}' necesita: ${unique.join(", ")}.`,
  });
}

function splitQueryLzStatements(sql: string) {
  const statements: string[] = [];
  let segmentStart = 0;
  let mode: "normal" | "single" | "double" | "backtick" | "line-comment" | "block-comment" = "normal";
  const pushSegment = (rawStart: number, rawEnd: number) => {
    const statement = sql.slice(rawStart, rawEnd).trim();
    if (statement) statements.push(statement);
  };
  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index];
    const next = sql[index + 1];
    if (mode === "line-comment") {
      if (char === "\n") mode = "normal";
      continue;
    }
    if (mode === "block-comment") {
      if (char === "*" && next === "/") {
        mode = "normal";
        index += 1;
      }
      continue;
    }
    if (mode === "single") {
      if (char === "'" && next === "'") index += 1;
      else if (char === "'") mode = "normal";
      continue;
    }
    if (mode === "double") {
      if (char === '"' && next === '"') index += 1;
      else if (char === '"') mode = "normal";
      continue;
    }
    if (mode === "backtick") {
      if (char === "`" && next === "`") index += 1;
      else if (char === "`") mode = "normal";
      continue;
    }
    if (char === "-" && next === "-") {
      mode = "line-comment";
      index += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      mode = "block-comment";
      index += 1;
      continue;
    }
    if (char === "'") mode = "single";
    else if (char === '"') mode = "double";
    else if (char === "`") mode = "backtick";
    else if (char === ";") {
      pushSegment(segmentStart, index);
      segmentStart = index + 1;
    }
  }
  pushSegment(segmentStart, sql.length);
  return statements;
}

function normalizeQueryLzStatement(statement: string) {
  return statement
    .replace(/--.*$/gm, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function validateQueryLzSql(sql: string, returnStatementIndex?: unknown) {
  const statements = splitQueryLzStatements(sql);
  if (statements.length === 0) return "query_lz requiere al menos una sentencia SQL.";
  const resultPrefixes = ["select", "with"];
  const resultIndexes: number[] = [];
  for (const [index, statement] of statements.entries()) {
    const normalized = normalizeQueryLzStatement(statement);
    if (resultPrefixes.some((prefix) => normalized.startsWith(prefix))) {
      resultIndexes.push(index + 1);
    }
  }
  if (resultIndexes.length > 1) {
    const selected = Number(returnStatementIndex);
    if (Number.isFinite(selected) && resultIndexes.includes(selected)) return null;
    return null;
  }
  return null;
}

function isStatsPredicateExpression(value: unknown) {
  const text = String(value ?? "");
  return /\bAND\b|\bOR\b|&&|\|\||==|!=|<=|>=|<|>/i.test(text) || /(^|[^<>=!])=($|[^=])/i.test(text);
}

export function validateFlowGraph({
  workflowId,
  nodes,
  edges,
}: {
  workflowId: number;
  nodes: Node[];
  edges: Edge[];
}) {
  const issues: GraphIssue[] = [];
  const nodeIds = nodes.map((node) => node.id);
  const idCounts = new Map<string, number>();
  for (const id of nodeIds) idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
  for (const [id, count] of idCounts) {
    if (count > 1) {
      issues.push({
        severity: "error",
        code: "duplicate_node_key",
        node_key: id,
        message: `El node_key '${id}' está duplicado.`,
      });
    }
  }

  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const validConditions: EdgeIn["condition"][] = ["on_success", "on_failure", "always"];
  const edgeCounts = new Map<string, number>();
  for (const edge of edges) {
    const key = edgeKey(edge);
    edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
  }

  for (const edge of edges) {
    const key = edgeKey(edge);
    if ((edgeCounts.get(key) ?? 0) > 1) {
      issues.push({
        severity: "warning",
        code: "duplicate_edge",
        edge_key: key,
        message: `La conexión ${key} está duplicada.`,
      });
    }
    if (edge.source === edge.target) {
      issues.push({
        severity: "error",
        code: "self_edge",
        edge_key: key,
        node_key: edge.source,
        message: "Un nodo no puede conectarse consigo mismo.",
      });
    }
    if (!nodesById.has(edge.source)) {
      issues.push({
        severity: "error",
        code: "missing_edge_source",
        edge_key: key,
        message: `La conexión ${key} apunta a un nodo origen inexistente.`,
      });
    }
    if (!nodesById.has(edge.target)) {
      issues.push({
        severity: "error",
        code: "missing_edge_target",
        edge_key: key,
        message: `La conexión ${key} apunta a un nodo destino inexistente.`,
      });
    }
    const condition = ((edge.data as any)?.condition as EdgeIn["condition"]) ?? "on_success";
    if (!validConditions.includes(condition)) {
      issues.push({
        severity: "error",
        code: "invalid_edge_condition",
        edge_key: key,
        message: `La condición '${condition}' no es válida.`,
      });
    }
    const sourceData = nodesById.get(edge.source)?.data as unknown as SfNodeData | undefined;
    if (
      (sourceData?.type === "sensor" || sourceData?.type === "human_approval") &&
      condition === "always"
    ) {
      issues.push({
        severity: "error",
        code: sourceData?.type === "sensor"
          ? "sensor_invalid_output_condition"
          : "conditional_node_invalid_output_condition",
        edge_key: key,
        node_key: edge.source,
        message: `La conexión ${key} debe usar una salida explícita del nodo.`,
      });
    }
  }

  const cycleKeys = detectCycle(nodes, edges);
  if (cycleKeys.length > 0) {
    issues.push({
      severity: "error",
      code: "cycle_detected",
      message: `El grafo tiene un ciclo que involucra: ${cycleKeys.join(", ")}.`,
    });
  }

  const incoming = new Map<string, number>();
  const outgoing = new Map<string, number>();
  const children = new Map<string, string[]>();
  const parents = new Map<string, string[]>();
  for (const edge of edges) {
    if (isLoopBackEdge(edge, nodesById)) continue;
    incoming.set(edge.target, (incoming.get(edge.target) ?? 0) + 1);
    outgoing.set(edge.source, (outgoing.get(edge.source) ?? 0) + 1);
    children.set(edge.source, [...(children.get(edge.source) ?? []), edge.target]);
    parents.set(edge.target, [...(parents.get(edge.target) ?? []), edge.source]);
  }
  for (const node of nodes) {
    const data = node.data as unknown as SfNodeData;
    const name = data.label;
    for (const dependencyKey of referencedXcomNodeKeys(xcomReferenceConfigForNode(data))) {
      if (dependencyKey === node.id) continue;
      if (!nodesById.has(dependencyKey)) {
        issues.push({
          severity: "error",
          code: "xcom_missing_node",
          node_key: node.id,
          message: `El nodo '${name}' referencia XCom de '${dependencyKey}', pero ese nodo no existe en el canvas.`,
        });
      } else if (!reachableFrom(dependencyKey, children).has(node.id)) {
        issues.push({
          severity: "error",
          code: "xcom_missing_visible_edge",
          node_key: node.id,
          message: `El nodo '${name}' usa XCom de '${dependencyKey}', pero no hay una ruta visible ${dependencyKey} → ${node.id}. Conecta los nodos o limpia la referencia.`,
        });
      }
    }
  }

  for (const node of nodes) {
    const data = node.data as unknown as SfNodeData;
    const name = data.label;
    if (data.type === "loop_start") {
      const config = data.config ?? {};
      const periodError = usesMonthlyRange(config) ? monthlyLoopPreview(config).error : undefined;
      if (periodError) issues.push({ severity: "error", code: "loop_incomplete", node_key: node.id, message: periodError });
      const downstream = reachableFrom(node.id, children);
      const hasLoopEndAfter = [...downstream].some((key) => {
        const targetData = nodesById.get(key)?.data as unknown as SfNodeData | undefined;
        return targetData?.type === "loop_end";
      });
      if (!hasLoopEndAfter) {
        issues.push({
          severity: "error",
          code: "loop_incomplete",
          node_key: node.id,
          message: `El nodo '${name}' abre un ciclo, pero no tiene un Loop End conectado después.`,
        });
      }
      if (String(config.iteration_mode ?? "").trim().toLowerCase() === "dataset_column") {
        const upstreamDatasetKeys = [...reachableFrom(node.id, parents)].filter((key) => {
          const parentData = nodesById.get(key)?.data as unknown as SfNodeData | undefined;
          return isDatasetNodeType(parentData?.type);
        });
        if (upstreamDatasetKeys.length === 0) {
          issues.push({
            severity: "error",
            code: "loop_dataset_input_missing",
            node_key: node.id,
            message: `El nodo '${name}' itera por una columna, pero no tiene un dataset ETL conectado antes.`,
          });
        }
        if (!String(config.iteration_column ?? "").trim()) {
          issues.push({
            severity: "error",
            code: "loop_dataset_column_missing",
            node_key: node.id,
            message: `El nodo '${name}' necesita seleccionar la columna que define las vueltas del ciclo.`,
          });
        }
      }
    }
    if (data.type === "loop_end") {
      const upstream = reachableFrom(node.id, parents);
      const hasLoopStartBefore = [...upstream].some((key) => {
        const sourceData = nodesById.get(key)?.data as unknown as SfNodeData | undefined;
        return sourceData?.type === "loop_start";
      });
      if (!hasLoopStartBefore) {
        issues.push({
          severity: "error",
          code: "loop_incomplete",
          node_key: node.id,
          message: `El nodo '${name}' cierra un ciclo, pero no tiene un Loop Start conectado antes.`,
        });
      }
    }
  }

  for (const node of nodes) {
    const data = node.data as unknown as SfNodeData;
    const config = data.config ?? {};
    const name = data.label;

    if (data.type === "python_project" && !config.project_id) {
      issues.push({
        severity: "error",
        code: "python_project_missing_project",
        node_key: node.id,
        message: `El nodo '${name}' necesita un proyecto.`,
      });
    }
    if (data.type === "python_project" && config.execution_mode === "file") {
      const mainFile = String(config.main_file ?? "").trim().replaceAll("\\", "/");
      if (!mainFile) {
        issues.push({
          severity: "error",
          code: "python_project_missing_main_file",
          node_key: node.id,
          message: `El nodo '${name}' necesita un archivo principal .py.`,
        });
      } else if (mainFile.startsWith("/") || /^[A-Za-z]:/.test(mainFile) || mainFile.split("/").includes("..") || !mainFile.toLowerCase().endsWith(".py")) {
        issues.push({
          severity: "error",
          code: "python_project_invalid_main_file",
          node_key: node.id,
          message: `El nodo '${name}' necesita una ruta .py relativa al proyecto.`,
        });
      }
    }
    if (data.type === "python_script" && !hasPythonScriptPath(config)) {
      issues.push({
        severity: "error",
        code: "python_script_missing_path",
        node_key: node.id,
        message: `El nodo '${name}' necesita al menos un script .py activo.`,
      });
    }
    if (data.type === "shell_command" && shellMode(config) === "batch") {
      const files = shellBatchFiles(config);
      if (!files.length || files.length !== (config.batch_files as unknown[]).length || files.length > SHELL_MAX_BATCH_FILES) {
        issues.push({ severity: "error", code: "shell_invalid_command", node_key: node.id,
          message: `El nodo '${name}' necesita entre 1 y 25 archivos .bat.` });
      }
    } else if (data.type === "shell_command" && shellMode(config) !== "protected") {
      if (isBlank(config.command)) {
        issues.push({ severity: "error", code: "shell_missing_command", node_key: node.id,
          message: `El nodo '${name}' necesita al menos una sentencia.` });
      }
    } else if (data.type === "shell_command") {
      const shellCheck = checkShellCommands(config.command);
      if (shellCheck.steps.length === 0) {
        issues.push({
          severity: "error",
          code: "shell_missing_command",
          node_key: node.id,
          message: `El nodo '${name}' necesita al menos una sentencia.`,
        });
      } else if (shellCheck.errors.length > 0) {
        issues.push({
          severity: "error",
          code: "shell_invalid_command",
          node_key: node.id,
          message: `El nodo '${name}' no es seguro: ${shellCheck.errors[0]}`,
        });
      }
    }
    if (data.type === "http_request" && isBlank(config.url)) {
      issues.push({
        severity: "error",
        code: "http_missing_url",
        node_key: node.id,
        message: `El nodo '${name}' necesita URL.`,
      });
    }
    if (data.type === "send_email") {
      const messages = enabledEmailConfigs(config);
      if (!messages.length) issues.push({ severity: "error", code: "send_email_incomplete", node_key: node.id,
        message: `El nodo '${name}' necesita al menos un mensaje habilitado: éxito o fallo.` });
      for (const config of messages) {
        const missing = ["to", "subject"].filter((key) => isBlank(config[key]));
        const hasBodyTable = Array.isArray(config.body_table_node_keys)
          ? config.body_table_node_keys.length > 0
          : !isBlank(config.body_table_node_keys);
        if (isBlank(config.body) && !hasBodyTable) missing.push("body");
        if (missing.length > 0) {
          issues.push({
            severity: "error",
            code: "send_email_incomplete",
            node_key: node.id,
            message: `El nodo '${name}' necesita: ${missing.join(", ")}.`,
          });
        }
        const recipientFields = [
          ["to", "destinatarios"],
          ["cc", "CC"],
          ["hidden_recipients", "BCC"],
          ["bcc", "BCC"],
        ] as const;
        const recipientValues: Array<string | string[] | null | undefined> = [];
        for (const [key, label] of recipientFields) {
          const value = config[key];
          const normalizedValue = Array.isArray(value) ? value.map(String) : value == null ? undefined : String(value);
          recipientValues.push(normalizedValue);
          const parsed = parseEmailRecipients(normalizedValue);
          for (const error of parsed.errors) {
            issues.push({
              severity: "error",
              code: "send_email_invalid_recipient",
              node_key: node.id,
              message: `El nodo '${name}' tiene ${label} inválido: ${error}`,
            });
          }
        }
        const localAttachments = Array.isArray(config.attachments)
          ? config.attachments.map(String).map((item) => item.trim()).filter(Boolean)
          : String(config.attachments ?? "").split(/[\n,;]+/).map((item) => item.trim()).filter(Boolean);
        const generatedAttachmentKeys = [config.attachment_node_keys, config.html_attachment_node_keys]
          .some((value) => Array.isArray(value) ? value.length > 0 : !isBlank(value));
        const configuredAttachments = localAttachments.length > 0 || generatedAttachmentKeys ||
          config.auto_attach_upstream_html === true || config.auto_attach_flow_html === true;
        const unsafeAttachment = localAttachments.find((path) => unsafeEmailAttachmentExtension(path));
        if (unsafeAttachment) {
          issues.push({
            severity: "error",
            code: "send_email_unsafe_attachment",
            node_key: node.id,
            message: `El nodo '${name}' contiene un adjunto local bloqueado por seguridad: ${unsafeAttachment}.`,
          });
        }
        const blockedRecipients = emailsOutsideAttachmentSafeDomains(recipientValues);
        if (configuredAttachments && blockedRecipients.length > 0) {
          issues.push({
            severity: "error",
            code: "send_email_external_attachments",
            node_key: node.id,
            message: `El nodo '${name}' tiene adjuntos y destinatarios fuera de ${ATTACHMENT_SAFE_EMAIL_DOMAINS.map((domain) => `@${domain}`).join(", ")}. Por seguridad, quita los adjuntos o envia sin dominios externos.`,
          });
        }
      }
    }
    if (data.type === "sub_workflow") {
      if (!config.workflow_id) {
        issues.push({
          severity: "error",
          code: "sub_workflow_missing_target",
          node_key: node.id,
          message: `El nodo '${name}' necesita workflow_id.`,
        });
      } else if (Number(config.workflow_id) === workflowId) {
        issues.push({
          severity: "error",
          code: "sub_workflow_self_reference",
          node_key: node.id,
          message: `El nodo '${name}' no puede ejecutar este mismo workflow.`,
        });
      }
    }
    if (data.type === "harbor") {
      const operation = String(config.operation || "migrate_to_cdp").trim();
      if (["migrate_to_cdp", "migrate_to_onprem"].includes(operation) &&
          "target_process_zone" in config && isBlank(config.target_process_zone)) {
        issues.push({
          severity: "error",
          code: "harbor_incomplete",
          node_key: node.id,
          message: `El nodo '${name}' necesita una zona de proceso destino.`,
        });
      }
    }
    if (data.type === "query_lz") {
      const missing = [];
      if (isBlank(config.connection_id)) missing.push("conexión Impala ODBC");
      if (isBlank(config.sql)) missing.push("SQL");
      if (missing.length > 0) {
        issues.push({
          severity: "error",
          code: "query_lz_incomplete",
          node_key: node.id,
          message: `El nodo '${name}' necesita: ${missing.join(", ")}.`,
        });
      } else {
        const sqlError = validateQueryLzSql(String(config.sql ?? ""), config.return_statement_index);
        if (sqlError) {
          issues.push({
            severity: "error",
            code: "query_lz_disallowed_sql",
            node_key: node.id,
            message: sqlError,
          });
        }
      }
    }
    if (data.type === "data_quality_lz") {
      for (const error of qualityConfigErrors(config)) {
        issues.push({ severity: "error", code: "data_quality_lz_incomplete", node_key: node.id, message: `El nodo '${name}': ${error}` });
      }
    }
    if (data.type === "table_ingestion_stats") {
      const tables = Array.isArray(config.tables)
        ? config.tables.map(String).map((item) => item.trim()).filter(Boolean)
        : String(config.tables ?? "").split(/[\n,;]+/).map((item) => item.trim()).filter(Boolean);
      const missing: string[] = [];
      if (isBlank(config.connection_id)) missing.push("conexión Impala ODBC");
      if (!tables.length) missing.push("al menos una tabla");
      if (missing.length) {
        issues.push({
          severity: "error",
          code: "table_ingestion_stats_incomplete",
          node_key: node.id,
          message: `El nodo '${name}' necesita: ${missing.join(", ")}.`,
        });
      }
      const unsafeTable = tables.find((table) => !/^[A-Za-z_][A-Za-z0-9_$]*(?:\.[A-Za-z_][A-Za-z0-9_$]*){0,2}$/.test(table));
      if (unsafeTable || tables.length > 500) {
        issues.push({
          severity: "error",
          code: "table_ingestion_stats_incomplete",
          node_key: node.id,
          message: unsafeTable
            ? `El nodo '${name}' contiene un identificador de tabla no permitido: ${unsafeTable}.`
            : `El nodo '${name}' admite máximo 500 tablas.`,
        });
      }
    }
    if (data.type === "flow_control") {
      const mode = String(config.mode ?? "join") === "split" ? "split" : "join";
      const count = Math.trunc(Number(config.branch_count ?? 2) || 2);
      const inputCount = incoming.get(node.id) ?? 0;
      const outputCount = outgoing.get(node.id) ?? 0;
      const validShape = count >= 2 && count <= 5 && (
        mode === "join" ? inputCount === count && outputCount === 1 : inputCount === 1 && outputCount === count
      );
      if (!validShape) {
        issues.push({
          severity: "error",
          code: "flow_control_incomplete",
          node_key: node.id,
          message: mode === "join"
            ? `El nodo '${name}' debe tener exactamente ${count} entradas y una salida.`
            : `El nodo '${name}' debe tener exactamente una entrada y ${count} salidas.`,
        });
      }
    }
    if (data.type === "sparky") {
      const environment = String(config.environment ?? "onpremise");
      const uploadMode = String(config.upload_mode ?? "dataframe");
      const missing = [];
      if (!["onpremise", "cloud"].includes(environment)) missing.push("ambiente Sparky válido");
      if (!["dataframe", "csv", "excel"].includes(uploadMode)) missing.push("modo de carga válido");
      if (isBlank(config.connection_id)) missing.push("conexión Impala ODBC");
      if (isBlank(config.target_table)) missing.push("tabla destino");
      if (environment === "onpremise" && isBlank(config.password_secret_id)) {
        missing.push("password desde Bóveda");
      }
      if (environment === "cloud" && isBlank(config.project_name)) {
        missing.push("project name");
      }
      if (uploadMode === "dataframe" && isBlank(config.input_path)) {
        missing.push("dataset de entrada");
      }
      if ((uploadMode === "csv" || uploadMode === "excel") && isBlank(config.file_path)) {
        missing.push("archivo local");
      }
      if (missing.length > 0) {
        issues.push({
          severity: "error",
          code: "sparky_incomplete",
          node_key: node.id,
          message: `El nodo '${name}' necesita: ${missing.join(", ")}.`,
        });
      }
    }
    if (data.type === "run_cdp_job") {
      const missing = [];
      if (isBlank(config.cml_host)) missing.push("dominio CML");
      if (isBlank(config.job_id) || isBlank(config.project_id)) {
        missing.push("job de Cloudera");
      }
      if (isBlank(config.api_key_secret_id)) missing.push("API key desde Bóveda");
      if (missing.length > 0) {
        issues.push({
          severity: "error",
          code: "run_cdp_job_incomplete",
          node_key: node.id,
          message: `El nodo '${name}' necesita: ${missing.join(", ")}.`,
        });
      }
    }
    if (data.type === "atlas_generator_yaml") {
      const missing = [];
      const autoJoin =
        config.auto_join && typeof config.auto_join === "object"
          ? (config.auto_join as Record<string, unknown>)
          : {};
      const yamlSource = firstText(config, [
        "yaml_path",
        "yaml_text_override",
        "yaml_text",
        "yaml_content",
      ]);
      if (isBlank(yamlSource)) {
        missing.push("ruta YAML");
      }
      const hasLegacyAutoJoin =
        !isBlank(autoJoin.output_table) || !isBlank(config.auto_join_output_table);
      const configureAutoJoin =
        config.configure_auto_join === true ||
        (config.configure_auto_join === undefined && hasLegacyAutoJoin);
      if (configureAutoJoin && isBlank(autoJoin.output_table) && isBlank(config.auto_join_output_table)) {
        missing.push("auto_join.output_table");
      }
      const frequency = String(config.frequency ?? "monthly").toLowerCase();
      if (!["monthly", "daily", "yearly"].includes(frequency)) {
        missing.push("frequency monthly/daily/yearly");
      }
      if (missing.length > 0) {
        issues.push({
          severity: "error",
          code: "atlas_generator_yaml_incomplete",
          node_key: node.id,
          message: `El nodo '${name}' necesita: ${missing.join(", ")}.`,
        });
      }
    }
    if (data.type === "branch" && isBlank(config.expression)) {
      issues.push({
        severity: "error",
        code: "branch_missing_expression",
        node_key: node.id,
        message: `El nodo '${name}' necesita una expresión.`,
      });
    }
    if (data.type === "branch" && !isBlank(config.expression)) {
      const outgoingEdges = edges.filter((edge) => edge.source === node.id);
      const hasTruePath = outgoingEdges.some(
        (edge) => (((edge.data as any)?.condition as EdgeIn["condition"]) ?? "on_success") === "on_success",
      );
      const hasFalsePath = outgoingEdges.some(
        (edge) => ((edge.data as any)?.condition as EdgeIn["condition"]) === "on_failure",
      );
      if (!hasTruePath) {
        issues.push({
          severity: "warning",
          code: "branch_missing_true_path",
          node_key: node.id,
          message: `El nodo '${name}' no tiene salida TRUE conectada.`,
        });
      }
      if (!hasFalsePath) {
        issues.push({
          severity: "warning",
          code: "branch_missing_false_path",
          node_key: node.id,
          message: `El nodo '${name}' no tiene salida FALSE conectada.`,
        });
      }
    }
    if (data.type === "human_approval") {
      const timeoutMinutes = Number(config.timeout_minutes ?? 0);
      const timeoutAction = String(config.timeout_action ?? "reject");
      if (!Number.isFinite(timeoutMinutes) || timeoutMinutes < 0 || timeoutMinutes > 525_600) {
        issues.push({
          severity: "error",
          code: "human_approval_incomplete",
          node_key: node.id,
          message: `El nodo '${name}' tiene un vencimiento inválido.`,
        });
      }
      if (!["approve", "reject"].includes(timeoutAction)) {
        issues.push({
          severity: "error",
          code: "human_approval_incomplete",
          node_key: node.id,
          message: `El nodo '${name}' tiene una política de vencimiento inválida.`,
        });
      }
      const insideLoop = nodes.some((candidate) => {
        const candidateData = candidate.data as unknown as SfNodeData;
        if (candidateData.type !== "loop_start") return false;
        if (!reachableFrom(candidate.id, children).has(node.id)) return false;
        return nodes.some((possibleEnd) => {
          const endData = possibleEnd.data as unknown as SfNodeData;
          return endData.type === "loop_end" && reachableFrom(node.id, children).has(possibleEnd.id);
        });
      });
      if (insideLoop) {
        issues.push({
          severity: "error",
          code: "human_approval_in_loop",
          node_key: node.id,
          message: `El nodo '${name}' no puede ubicarse dentro de un bloque Loop.`,
        });
      }
      const outgoingEdges = edges.filter((edge) => edge.source === node.id);
      const hasApprovedPath = outgoingEdges.some(
        (edge) => (((edge.data as any)?.condition as EdgeIn["condition"]) ?? "on_success") === "on_success",
      );
      const hasRejectedPath = outgoingEdges.some(
        (edge) => ((edge.data as any)?.condition as EdgeIn["condition"]) === "on_failure",
      );
      if (!hasApprovedPath) {
        issues.push({
          severity: "warning",
          code: "human_approval_missing_approved_path",
          node_key: node.id,
          message: `El nodo '${name}' no tiene salida Aprobado conectada.`,
        });
      }
      if (!hasRejectedPath) {
        issues.push({
          severity: "warning",
          code: "human_approval_missing_rejected_path",
          node_key: node.id,
          message: `El nodo '${name}' no tiene salida Rechazado conectada.`,
        });
      }
    }
    if (data.type === "sensor") {
      const sensorType = normalizeSensorType(config.sensor_type);
      const missing = [];
      if (sensorType === "recurrence") {
        const recurrenceMode = String(config.recurrence_mode ?? "interval") === "once" ? "once" : "interval";
        if (recurrenceMode === "interval") {
          const recurrenceSeconds = Number(config.poke_interval_seconds ?? 0);
          if (!Number.isFinite(recurrenceSeconds) || recurrenceSeconds < 1) {
            missing.push("recurrencia del sensor");
          }
        }
      }
      if (sensorType === TABLE_CONDITION) {
        if (isBlank(config.connection_id)) missing.push("conexión Impala ODBC");
        if (isBlank(config.condition_table)) missing.push("tabla");
        if (isBlank(config.condition_column)) missing.push("columna del campo");
        if (isBlank(config.condition_value)) missing.push("valor esperado");
        if (sensorUsesExpectedDate(config)) {
          if (isBlank(config.condition_date_column)) missing.push("columna de fecha");
          if (isBlank(config.condition_date)) missing.push("fecha esperada");
        }
      }
      if (sensorType === "query_lz_ingestion") {
        const ingestionMode = String(
          config.ingestion_mode ??
            (!isBlank(config.expected_dates) && isBlank(config.target_sql)
              ? "parameters"
              : "reference_table"),
        );
        if (isBlank(config.connection_id)) missing.push("conexión Impala ODBC");
        if (ingestionMode === "table_has_date") {
          if (isBlank(config.table ?? config.stats_table)) missing.push("tabla en SHOW TABLE STATS");
          const dateExpression = config.date_expression ?? config.date_column ?? config.stats_date_expression;
          const targetDate = config.target_date ?? config.expected_date ?? config.stats_target_date;
          if (isBlank(dateExpression)) missing.push("columnas o expresión de fecha en SHOW TABLE STATS");
          if (
            !isBlank(dateExpression) &&
            isBlank(targetDate) &&
            !isStatsPredicateExpression(dateExpression)
          ) {
            missing.push("fecha esperada");
          }
        } else if (ingestionMode === "compare_tables") {
          if (isBlank(config.source_table)) missing.push("tabla fuente");
          if (isBlank(config.target_table)) missing.push("tabla resultado");
          if (isBlank(config.source_date_expression ?? config.source_date_column)) {
            missing.push("fecha en stats de la tabla fuente");
          }
          if (isBlank(config.target_date_expression ?? config.target_date_column)) {
            missing.push("fecha en stats de la tabla resultado");
          }
        } else if (isBlank(config.source_sql)) {
          missing.push(ingestionMode === "parameters" ? "SQL tabla disponible" : "SQL referencia");
        }
        if (ingestionMode === "parameters") {
          if (isBlank(config.expected_dates)) missing.push("parámetros esperados");
        } else if (ingestionMode === "reference_table" && isBlank(config.target_sql)) {
          missing.push("SQL destino");
        }
      }
      if (missing.length > 0) {
        issues.push({
          severity: "error",
          code: "sensor_incomplete",
          node_key: node.id,
          message: `El nodo '${name}' necesita: ${missing.join(", ")}.`,
        });
      }
      const outputMode = normalizeSensorOutputMode(config);
      const outgoingEdges = edges.filter((edge) => edge.source === node.id);
      const hasTruePath = outgoingEdges.some(
        (edge) => (((edge.data as any)?.condition as EdgeIn["condition"]) ?? "on_success") === "on_success",
      );
      const hasFalsePath = outgoingEdges.some(
        (edge) => ((edge.data as any)?.condition as EdgeIn["condition"]) === "on_failure",
      );
      if ((outputMode === "true" || outputMode === "both") && !hasTruePath) {
        issues.push({
          severity: "warning",
          code: "sensor_missing_true_path",
          node_key: node.id,
          message: `El nodo '${name}' tiene habilitada la salida TRUE, pero no está conectada.`,
        });
      }
      if ((outputMode === "false" || outputMode === "both") && !hasFalsePath) {
        issues.push({
          severity: "warning",
          code: "sensor_missing_false_path",
          node_key: node.id,
          message: `El nodo '${name}' tiene habilitada la salida FALSE, pero no está conectada.`,
        });
      }
    }

    if (isEtlNodeType(data.type)) {
      const missing: string[] = [];
      if (["etl_read_csv", "etl_read_excel", "etl_read_parquet"].includes(data.type)) {
        if (isBlank(config.path)) missing.push("archivo de entrada");
      } else if (data.type === "etl_join" || data.type === "etl_dataset_comparison") {
        if (isBlank(config.left_path)) missing.push("dataset izquierdo");
        if (isBlank(config.right_path)) missing.push("dataset derecho");
        if (data.type === "etl_join" && !hasListValue(config.on) && !hasListValue(config.left_on)) {
          missing.push("llaves de join");
        }
        if (data.type === "etl_dataset_comparison" && !hasMappingValue(config.key_map) && !hasListValue(config.keys)) {
          missing.push("mapa de llaves");
        }
      } else if (data.type === "etl_union") {
        const paths = Array.isArray(config.input_paths) ? config.input_paths.filter((item) => !isBlank(item)) : [];
        if (paths.length < 2) missing.push("al menos dos datasets");
      } else if (data.type === "etl_psi") {
        if (!hasSingleEtlInput(config)) missing.push("dataset de entrada");
      } else if (!hasSingleEtlInput(config)) {
        missing.push("dataset de entrada");
      }

      if (data.type === "etl_select_columns" && !hasListValue(config.columns)) {
        missing.push("columnas a seleccionar");
      }
      if (data.type === "etl_rename_columns" && !hasMappingValue(config.columns)) {
        missing.push("mapa de renombrado");
      }
      if (data.type === "etl_filter_rows" && !hasValidFilter(config.filters)) {
        missing.push("filtros completos");
      }
      if (data.type === "etl_sort_rows" && !hasListValue(config.columns) && !hasListValue(config.by)) {
        missing.push("columnas de ordenamiento");
      }
      if (data.type === "etl_cast_types" && !hasMappingValue(config.types)) {
        missing.push("tipos de columna");
      }
      if (data.type === "etl_add_column") {
        const mode = String(config.mode ?? "literal");
        if (isBlank(config.name)) missing.push("nombre de columna");
        if (mode === "literal" && isBlank(config.value)) missing.push("valor literal");
        if (mode === "copy" && isBlank(config.source)) missing.push("columna origen");
        if (mode === "concat" && !hasListValue(config.columns)) missing.push("columnas a concatenar");
        if (["add", "subtract", "multiply", "divide"].includes(mode)) {
          if (isBlank(config.left)) missing.push("operando izquierdo");
          if (isBlank(config.right)) missing.push("operando derecho");
        }
      }
      if (data.type === "etl_group_by") {
        if (!hasListValue(config.keys) && !hasListValue(config.by)) missing.push("llaves de agrupación");
        if (!hasValidAggregation(config.aggregations)) missing.push("agregaciones");
      }
      if (data.type === "etl_psi") {
        if (isBlank(config.date_column) && isBlank(config.period_column)) missing.push("columna de fecha o periodo");
      }
      if (data.type === "etl_model_backtesting") {
        if (isBlank(config.y_true_column) && isBlank(config.target_column) && isBlank(config.target)) missing.push("variable objetivo");
        if (isBlank(config.y_proba_column) && isBlank(config.score_column) && isBlank(config.proba_column) && isBlank(config.score)) missing.push("score");
      }
      if (data.type === "etl_model_scoring") {
        if (isBlank(config.model_path)) missing.push("archivo de modelo");
      }
      if (["etl_write_csv", "etl_write_excel", "etl_write_parquet"].includes(data.type)) {
        if (isBlank(config.output_path)) missing.push("archivo de salida");
      }
      appendEtlIssue(issues, node, name, missing);
    }

    if ((incoming.get(node.id) ?? 0) === 0 && (outgoing.get(node.id) ?? 0) === 0 && nodes.length > 1) {
      issues.push({
        severity: "warning",
        code: "isolated_node",
        message: `El nodo '${name}' está aislado.`,
      });
    }
  }

  const rootCount = nodes.filter((node) => (incoming.get(node.id) ?? 0) === 0).length;
  if (nodes.length > 1 && rootCount === 0) {
    issues.push({
      severity: "error",
      code: "no_root_node",
      message: "El workflow necesita al menos un nodo de inicio.",
    });
  }

  return issues;
}
