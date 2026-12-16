"""Validation rules for workflow graph payloads."""
from __future__ import annotations

from collections import Counter, defaultdict, deque
from typing import Iterable, Literal

from pydantic import BaseModel

from ..models.node import NodeType, node_type_value
from ..schemas.workflow import EdgeIn, NodeIn
from ..services.corporate_identity import (
    ATTACHMENT_SAFE_EMAIL_DOMAINS,
    CorporateIdentityError,
    email_recipients_outside_attachment_safe_domains,
    parse_email_recipients,
)
from ..services.schedule_conditions import stats_expression_is_predicate
from ..services.runtime_security import (
    RuntimeSecurityError,
    email_attachment_name_is_blocked,
)
from ..services.shell_execution import validate_shell_config
from ..services.table_ingestion_stats import normalize_filters as normalize_ingestion_filters
from ..services.table_ingestion_stats import normalize_table_list
from ..services.data_quality_lz import validate_config as validate_quality_lz_config
from ..services.schedule_conditions import validate_stats_expression
from ..services.xcom import referenced_xcom_node_keys
from .execution_policy import validate_query_lz_executable_sql
from .email_messages import email_dependency_config, enabled_email_configs
from .sensor_contract import TABLE_CONDITION
from .sensor_table_condition import missing_table_condition_fields

GraphIssueSeverity = Literal["error", "warning"]


class GraphIssue(BaseModel):
    severity: GraphIssueSeverity
    code: str
    message: str
    node_key: str | None = None
    edge_key: str | None = None


CONFIGURATION_ISSUE_CODES = {
    "python_project_missing_project",
    "python_project_missing_main_file",
    "python_project_invalid_main_file",
    "python_script_missing_path",
    "shell_missing_command",
    "shell_invalid_command",
    "http_missing_url",
    "email_trigger_unsupported",
    "send_email_incomplete",
    "send_email_invalid_recipient",
    "send_email_external_attachments",
    "send_email_unsafe_attachment",
    "sub_workflow_missing_target",
    "query_lz_incomplete",
    "harbor_incomplete",
    "run_cdp_job_incomplete",
    "atlas_generator_yaml_incomplete",
    "branch_missing_expression",
    "branch_missing_true_path",
    "branch_missing_false_path",
    "sensor_incomplete",
    "flow_control_incomplete",
    "human_approval_incomplete",
    "human_approval_in_loop",
    "table_ingestion_stats_incomplete",
    "data_quality_lz_incomplete",
    "loop_incomplete",
    "etl_incomplete",
    "xcom_missing_visible_edge",
    "xcom_missing_node",
}


def is_configuration_issue(issue: GraphIssue) -> bool:
    return issue.code in CONFIGURATION_ISSUE_CODES


def _is_blank(value: object) -> bool:
    return value is None or str(value).strip() == ""


def _has_python_script_path(config: dict) -> bool:
    if not _is_blank(config.get("script_path")):
        return True
    scripts = config.get("scripts")
    if not isinstance(scripts, list):
        return False
    for item in scripts:
        if not isinstance(item, dict) or item.get("enabled") is False:
            continue
        if not _is_blank(item.get("path") or item.get("script_path")):
            return True
    return False


def _edge_key(edge: EdgeIn) -> str:
    return f"{edge.source_node_key}->{edge.target_node_key}"


def _is_loop_back_edge(edge: EdgeIn, nodes_by_key: dict[str, NodeIn]) -> bool:
    source = nodes_by_key.get(edge.source_node_key)
    target = nodes_by_key.get(edge.target_node_key)
    return (
        source is not None
        and target is not None
        and str(source.type) == NodeType.LOOP_END.value
        and str(target.type) == NodeType.LOOP_START.value
    )


def _has_cycle(nodes: list[NodeIn], edges: list[EdgeIn]) -> list[str]:
    node_keys = {node.node_key for node in nodes}
    nodes_by_key = {node.node_key: node for node in nodes}
    indegree = {key: 0 for key in node_keys}
    children: dict[str, list[str]] = defaultdict(list)
    for edge in edges:
        if edge.source_node_key not in node_keys or edge.target_node_key not in node_keys:
            continue
        if _is_loop_back_edge(edge, nodes_by_key):
            continue
        indegree[edge.target_node_key] += 1
        children[edge.source_node_key].append(edge.target_node_key)

    queue = deque([key for key, value in indegree.items() if value == 0])
    seen = 0
    while queue:
        key = queue.popleft()
        seen += 1
        for child in children[key]:
            indegree[child] -= 1
            if indegree[child] == 0:
                queue.append(child)

    if seen == len(node_keys):
        return []
    return [key for key, value in indegree.items() if value > 0]


def _reachable_from(start_key: str, links: dict[str, list[str]]) -> set[str]:
    seen: set[str] = set()
    stack = list(links.get(start_key, []))
    while stack:
        key = stack.pop()
        if key in seen:
            continue
        seen.add(key)
        stack.extend(links.get(key, []))
    return seen


def _validate_query_lz_sql(sql: str, return_statement_index: object | None = None) -> str | None:
    return validate_query_lz_executable_sql(sql, return_statement_index=return_statement_index)


def _has_list_value(value: object) -> bool:
    if isinstance(value, (list, tuple, set)):
        return any(str(item or "").strip() for item in value)
    return bool(str(value or "").strip())


def _has_mapping_value(value: object) -> bool:
    if not isinstance(value, dict):
        return False
    return any(str(key or "").strip() and str(item or "").strip() for key, item in value.items())


def _has_valid_filter(value: object) -> bool:
    if not isinstance(value, list):
        return False
    for item in value:
        if not isinstance(item, dict):
            continue
        op = str(item.get("op") or "==").strip().lower()
        op_needs_value = op not in {"is_null", "is_not_null", "null", "not_null"}
        if str(item.get("column") or "").strip() and str(item.get("op") or "").strip() and (
            not op_needs_value or str(item.get("value") or "").strip()
        ):
            return True
    return False


def _has_valid_aggregation(value: object) -> bool:
    if not isinstance(value, list):
        return False
    aggregations = [item for item in value if isinstance(item, dict)]
    if not aggregations:
        return False
    for item in aggregations:
        op = str(item.get("op") or item.get("function") or "").strip().lower()
        column = str(item.get("column") or "").strip()
        if not op or (op != "count" and not column):
            return False
    return True


def _has_single_etl_input(config: dict) -> bool:
    return any(
        str(config.get(key) or "").strip()
        for key in ("input_path", "input_node_key", "dataset_node_key")
    )


def _xcom_reference_config_for_node(node: NodeIn) -> dict | list:
    config = dict(node.config or {})
    if node.type == NodeType.SEND_EMAIL:
        return email_dependency_config(config)
    if node_type_value(node.type) != NodeType.SUPER_NODE.value:
        return config
    return {
        key: value
        for key, value in config.items()
        if key not in {"internal_nodes", "internal_edges", "internal_notes"}
    }


def validate_graph_payload(
    *,
    workflow_id: int,
    nodes: Iterable[NodeIn],
    edges: Iterable[EdgeIn],
) -> list[GraphIssue]:
    nodes = list(nodes)
    edges = list(edges)
    issues: list[GraphIssue] = []

    node_keys = [node.node_key for node in nodes]
    node_counts = Counter(node_keys)
    duplicate_nodes = [key for key, count in node_counts.items() if count > 1]
    for key in duplicate_nodes:
        issues.append(
            GraphIssue(
                severity="error",
                code="duplicate_node_key",
                node_key=key,
                message=f"El node_key '{key}' está duplicado.",
            )
        )

    nodes_by_key = {node.node_key: node for node in nodes}
    valid_conditions = {"on_success", "on_failure", "always"}
    edge_counts = Counter(_edge_key(edge) for edge in edges)

    for edge in edges:
        edge_key = _edge_key(edge)
        if edge_counts[edge_key] > 1:
            issues.append(
                GraphIssue(
                    severity="warning",
                    code="duplicate_edge",
                    edge_key=edge_key,
                    message=f"La conexión {edge_key} está duplicada.",
                )
            )
        if edge.source_node_key == edge.target_node_key:
            issues.append(
                GraphIssue(
                    severity="error",
                    code="self_edge",
                    edge_key=edge_key,
                    node_key=edge.source_node_key,
                    message="Un nodo no puede conectarse consigo mismo.",
                )
            )
        if edge.source_node_key not in nodes_by_key:
            issues.append(
                GraphIssue(
                    severity="error",
                    code="missing_edge_source",
                    edge_key=edge_key,
                    message=f"La conexión {edge_key} apunta a un nodo origen inexistente.",
                )
            )
        if edge.target_node_key not in nodes_by_key:
            issues.append(
                GraphIssue(
                    severity="error",
                    code="missing_edge_target",
                    edge_key=edge_key,
                    message=f"La conexión {edge_key} apunta a un nodo destino inexistente.",
                )
            )
        if edge.condition not in valid_conditions:
            issues.append(
                GraphIssue(
                    severity="error",
                    code="invalid_edge_condition",
                    edge_key=edge_key,
                    message=f"La condición '{edge.condition}' no es válida.",
                )
            )
        source_node = nodes_by_key.get(edge.source_node_key)
        if (
            source_node is not None
            and node_type_value(source_node.type) in {
                NodeType.SENSOR.value,
                NodeType.HUMAN_APPROVAL.value,
            }
            and edge.condition not in {"on_success", "on_failure"}
        ):
            source_label = (
                "Sensor"
                if node_type_value(source_node.type) == NodeType.SENSOR.value
                else "Aprobación humana"
            )
            issues.append(
                GraphIssue(
                    severity="error",
                    code=(
                        "sensor_invalid_output_condition"
                        if node_type_value(source_node.type) == NodeType.SENSOR.value
                        else "conditional_node_invalid_output_condition"
                    ),
                    edge_key=edge_key,
                    node_key=edge.source_node_key,
                    message=(
                        f"La conexión {edge_key} sale de {source_label} y debe usar "
                        "exclusivamente la ruta TRUE o FALSE."
                    ),
                )
            )

    cycle_keys = _has_cycle(nodes, edges)
    if cycle_keys:
        issues.append(
            GraphIssue(
                severity="error",
                code="cycle_detected",
                message=f"El grafo tiene un ciclo que involucra: {', '.join(cycle_keys)}.",
            )
        )

    dependency_edges = [edge for edge in edges if not _is_loop_back_edge(edge, nodes_by_key)]
    incoming_by_key = Counter(edge.target_node_key for edge in dependency_edges)
    outgoing_by_key = Counter(edge.source_node_key for edge in dependency_edges)
    children_by_key: dict[str, list[str]] = defaultdict(list)
    parents_by_key: dict[str, list[str]] = defaultdict(list)
    for edge in dependency_edges:
        children_by_key[edge.source_node_key].append(edge.target_node_key)
        parents_by_key[edge.target_node_key].append(edge.source_node_key)

    dataset_producer_types = {
        NodeType.QUERY_LZ.value,
        NodeType.NEXO.value,
        NodeType.PARADOX.value,
        NodeType.MIMIC.value,
        NodeType.SEMANTIC.value,
        NodeType.DATA_QUALITY_LZ.value,
        NodeType.TABLE_INGESTION_STATS.value,
        NodeType.PYTHON_SCRIPT.value,
        *(node_type.value for node_type in NodeType if node_type.value.startswith("etl_")),
    }

    def has_unambiguous_upstream_dataset(node_key: str) -> bool:
        """Allow a write node to use one connected dataset across control nodes."""
        producers: set[str] = set()
        pending = list(parents_by_key.get(node_key, []))
        visited = {node_key}
        while pending:
            parent_key = pending.pop()
            if parent_key in visited:
                continue
            visited.add(parent_key)
            parent = nodes_by_key.get(parent_key)
            if parent is None:
                continue
            if node_type_value(parent.type) in dataset_producer_types:
                producers.add(parent_key)
            else:
                pending.extend(parents_by_key.get(parent_key, []))
        return len(producers) == 1

    reachable_by_source: dict[str, set[str]] = {}

    def has_visible_dependency_path(source_key: str, target_key: str) -> bool:
        reachable = reachable_by_source.setdefault(
            source_key,
            _reachable_from(source_key, children_by_key),
        )
        return target_key in reachable

    for node in nodes:
        for dependency_key in sorted(referenced_xcom_node_keys(_xcom_reference_config_for_node(node))):
            if dependency_key == node.node_key:
                continue
            if dependency_key not in nodes_by_key:
                issues.append(
                    GraphIssue(
                        severity="error",
                        code="xcom_missing_node",
                        node_key=node.node_key,
                        message=(
                            f"El nodo '{node.name}' referencia XCom de '{dependency_key}', "
                            "pero ese nodo no existe en el canvas."
                        ),
                    )
                )
                continue
            if not has_visible_dependency_path(dependency_key, node.node_key):
                dependency_name = nodes_by_key[dependency_key].name
                issues.append(
                    GraphIssue(
                        severity="error",
                        code="xcom_missing_visible_edge",
                        node_key=node.node_key,
                        message=(
                            f"El nodo '{node.name}' referencia datos de '{dependency_name}' "
                            "pero no tiene una ruta visible desde ese nodo. Conecta los nodos "
                            "en el canvas o limpia esa referencia en la configuración."
                        ),
                    )
                )

        if node.type == NodeType.LOOP_START:
            from ..services.loop_periods import monthly_loop_values, uses_monthly_range
            if uses_monthly_range(node.config or {}):
                try:
                    monthly_loop_values(node.config)
                except RuntimeError as exc:
                    issues.append(GraphIssue(severity="error", code="loop_incomplete", node_key=node.node_key, message=str(exc)))
            downstream = _reachable_from(node.node_key, children_by_key)
            has_loop_end_after = any(
                nodes_by_key.get(key) is not None
                and nodes_by_key[key].type == NodeType.LOOP_END
                for key in downstream
            )
            if not has_loop_end_after:
                issues.append(
                    GraphIssue(
                        severity="error",
                        code="loop_incomplete",
                        node_key=node.node_key,
                        message=f"El nodo '{node.name}' abre un ciclo, pero no tiene un Loop End conectado después.",
                    )
                )
        elif node.type == NodeType.LOOP_END:
            upstream = _reachable_from(node.node_key, parents_by_key)
            has_loop_start_before = any(
                nodes_by_key.get(key) is not None
                and nodes_by_key[key].type == NodeType.LOOP_START
                for key in upstream
            )
            if not has_loop_start_before:
                issues.append(
                    GraphIssue(
                        severity="error",
                        code="loop_incomplete",
                        node_key=node.node_key,
                        message=f"El nodo '{node.name}' cierra un ciclo, pero no tiene un Loop Start conectado antes.",
                    )
                )

    for node in nodes:
        config = node.config or {}
        if node.type == NodeType.PYTHON_PROJECT:
            if not config.get("project_id"):
                issues.append(
                    GraphIssue(
                        severity="error",
                        code="python_project_missing_project",
                        node_key=node.node_key,
                        message=f"El nodo '{node.name}' necesita un proyecto.",
                    )
                )
            if config.get("execution_mode") == "file":
                main_file = str(config.get("main_file") or "").strip().replace("\\", "/")
                if not main_file:
                    issues.append(
                        GraphIssue(
                            severity="error",
                            code="python_project_missing_main_file",
                            node_key=node.node_key,
                            message=f"El nodo '{node.name}' necesita un archivo principal .py.",
                        )
                    )
                elif (
                    main_file.startswith("/")
                    or (len(main_file) > 1 and main_file[1] == ":")
                    or ".." in main_file.split("/")
                    or not main_file.lower().endswith(".py")
                ):
                    issues.append(
                        GraphIssue(
                            severity="error",
                            code="python_project_invalid_main_file",
                            node_key=node.node_key,
                            message=f"El nodo '{node.name}' necesita una ruta .py relativa al proyecto.",
                        )
                    )
        elif node.type == NodeType.PYTHON_SCRIPT:
            if not _has_python_script_path(config):
                issues.append(
                    GraphIssue(
                        severity="error",
                        code="python_script_missing_path",
                        node_key=node.node_key,
                        message=f"El nodo '{node.name}' necesita al menos un script .py activo.",
                    )
                )
        elif node.type == NodeType.SHELL_COMMAND:
            if config.get("shell_mode", "protected") == "protected" and not config.get("command"):
                issues.append(GraphIssue(
                    severity="error", code="shell_missing_command", node_key=node.node_key,
                    message=f"El nodo '{node.name}' necesita al menos una sentencia.",
                ))
            else:
                try:
                    validate_shell_config(config)
                except (RuntimeSecurityError, ValueError) as exc:
                    issues.append(GraphIssue(
                        severity="error", code="shell_invalid_command", node_key=node.node_key,
                        message=f"El nodo '{node.name}' tiene una configuración inválida: {exc}",
                    ))
        elif node.type == NodeType.HTTP_REQUEST:
            if not config.get("url"):
                issues.append(
                    GraphIssue(
                        severity="error",
                        code="http_missing_url",
                        node_key=node.node_key,
                        message=f"El nodo '{node.name}' necesita URL.",
                    )
                )
        elif node.type == NodeType.EMAIL_TRIGGER:
            issues.append(
                GraphIssue(
                    severity="error",
                    code="email_trigger_unsupported",
                    node_key=node.node_key,
                    message=(
                        f"El nodo legacy '{node.name}' no tiene un receptor de correo disponible. "
                        "Elimínalo o reemplázalo por un Sensor soportado antes de ejecutar."
                    ),
                )
            )
        elif node.type == NodeType.SEND_EMAIL:
            message_configs = enabled_email_configs(config)
            if not message_configs:
                issues.append(GraphIssue(severity="error", code="send_email_incomplete", node_key=node.node_key,
                                         message=f"El nodo '{node.name}' necesita al menos un mensaje habilitado: éxito o fallo."))
            for config in message_configs:
                missing = [key for key in ("to", "subject") if not str(config.get(key) or "").strip()]
                if not str(config.get("body") or "").strip() and not _has_list_value(config.get("body_table_node_keys")):
                    missing.append("body")
                if missing:
                    issues.append(
                        GraphIssue(
                            severity="error",
                            code="send_email_incomplete",
                            node_key=node.node_key,
                            message=f"El nodo '{node.name}' necesita: {', '.join(missing)}.",
                        )
                    )
                recipient_fields = (
                    ("to", "destinatarios"),
                    ("cc", "CC"),
                    ("hidden_recipients", "BCC"),
                    ("bcc", "BCC"),
                )
                parsed_recipients: list[str] = []
                for key, label in recipient_fields:
                    value = config.get(key)
                    if not value:
                        continue
                    try:
                        parsed_recipients.extend(parse_email_recipients(value))
                    except CorporateIdentityError as exc:
                        issues.append(
                            GraphIssue(
                                severity="error",
                                code="send_email_invalid_recipient",
                                node_key=node.node_key,
                                message=f"El nodo '{node.name}' tiene {label} inválido: {exc}",
                            )
                        )
                configured_attachments = any(
                    bool(config.get(key))
                    for key in (
                        "attachments",
                        "attachment_node_keys",
                        "html_attachment_node_keys",
                        "auto_attach_upstream_html",
                        "auto_attach_flow_html",
                    )
                )
                blocked_recipients = email_recipients_outside_attachment_safe_domains(parsed_recipients)
                if configured_attachments and blocked_recipients:
                    safe_domains = ", ".join(f"@{domain}" for domain in sorted(ATTACHMENT_SAFE_EMAIL_DOMAINS))
                    issues.append(
                        GraphIssue(
                            severity="error",
                            code="send_email_external_attachments",
                            node_key=node.node_key,
                            message=(
                                f"El nodo '{node.name}' tiene adjuntos y destinatarios fuera de {safe_domains}. "
                                "Por seguridad, quita los adjuntos o envia sin dominios externos."
                            ),
                        )
                    )
                local_attachments = config.get("attachments") or []
                if isinstance(local_attachments, str):
                    local_attachments = [item.strip() for item in local_attachments.split(",") if item.strip()]
                if isinstance(local_attachments, (list, tuple, set)):
                    blocked_paths = [str(path) for path in local_attachments if email_attachment_name_is_blocked(str(path))]
                    if blocked_paths:
                        issues.append(
                            GraphIssue(
                                severity="error",
                                code="send_email_unsafe_attachment",
                                node_key=node.node_key,
                                message=(
                                    f"El nodo '{node.name}' contiene adjuntos bloqueados por seguridad: "
                                    + ", ".join(blocked_paths)
                                ),
                            )
                        )
        elif node.type == NodeType.SUB_WORKFLOW:
            target = config.get("workflow_id")
            if not target:
                issues.append(
                    GraphIssue(
                        severity="error",
                        code="sub_workflow_missing_target",
                        node_key=node.node_key,
                        message=f"El nodo '{node.name}' necesita workflow_id.",
                    )
                )
            elif int(target) == workflow_id:
                issues.append(
                    GraphIssue(
                        severity="error",
                        code="sub_workflow_self_reference",
                        node_key=node.node_key,
                        message=f"El nodo '{node.name}' no puede ejecutar este mismo workflow.",
                    )
                )
        elif node.type == NodeType.QUERY_LZ:
            missing = []
            if not config.get("connection_id"):
                missing.append("conexión Impala ODBC")
            if not config.get("sql"):
                missing.append("SQL")
            if missing:
                issues.append(
                    GraphIssue(
                        severity="error",
                        code="query_lz_incomplete",
                        node_key=node.node_key,
                        message=f"El nodo '{node.name}' necesita: {', '.join(missing)}.",
                    )
                )
            else:
                sql_error = _validate_query_lz_sql(
                    str(config.get("sql") or ""),
                    config.get("return_statement_index"),
                )
                if sql_error:
                    issues.append(
                        GraphIssue(
                            severity="error",
                            code="query_lz_disallowed_sql",
                            node_key=node.node_key,
                            message=sql_error,
                        )
                    )
        elif node.type == NodeType.DATA_QUALITY_LZ:
            try:
                validate_quality_lz_config(config)
            except (ValueError, TypeError) as exc:
                issues.append(GraphIssue(severity="error", code="data_quality_lz_incomplete", node_key=node.node_key, message=f"El nodo '{node.name}': {exc}"))
        elif node.type == NodeType.TABLE_INGESTION_STATS:
            missing = []
            if not config.get("connection_id"):
                missing.append("conexión Impala ODBC")
            if not _has_list_value(config.get("tables")):
                missing.append("lista de tablas")
            if missing:
                issues.append(
                    GraphIssue(
                        severity="error",
                        code="table_ingestion_stats_incomplete",
                        node_key=node.node_key,
                        message=f"El nodo '{node.name}' necesita: {', '.join(missing)}.",
                    )
                )
            else:
                try:
                    normalize_table_list(config.get("tables"))
                    normalize_ingestion_filters(config.get("filters"))
                except ValueError as exc:
                    issues.append(
                        GraphIssue(
                            severity="error",
                            code="table_ingestion_stats_incomplete",
                            node_key=node.node_key,
                            message=f"El nodo '{node.name}' no es válido: {exc}",
                        )
                    )
        elif node.type == NodeType.HARBOR:
            operation = str(config.get("operation") or "migrate_to_cdp").strip()
            if operation in {"migrate_to_cdp", "migrate_to_onprem"} and (
                "target_process_zone" in config and _is_blank(config.get("target_process_zone"))
            ):
                issues.append(
                    GraphIssue(
                        severity="error",
                        code="harbor_incomplete",
                        node_key=node.node_key,
                        message=f"El nodo '{node.name}' necesita una zona de proceso destino.",
                    )
                )
        elif node.type == NodeType.RUN_CDP_JOB:
            missing = []
            if not config.get("cml_host"):
                missing.append("dominio CML")
            if not config.get("project_id"):
                missing.append("project_id")
            if not config.get("job_id"):
                missing.append("job_id")
            if not config.get("api_key_secret_id"):
                missing.append("API key desde Secrets Vault")
            if missing:
                issues.append(
                    GraphIssue(
                        severity="error",
                        code="run_cdp_job_incomplete",
                        node_key=node.node_key,
                        message=f"El nodo '{node.name}' necesita: {', '.join(missing)}.",
                    )
                )
        elif node.type == NodeType.ATLAS_GENERATOR_YAML:
            missing = []
            if not str(config.get("yaml_path") or "").strip() and not str(config.get("yaml_text_override") or "").strip():
                missing.append("ruta YAML")
            auto_join = config.get("auto_join") if isinstance(config.get("auto_join"), dict) else {}
            auto_join_output = str(auto_join.get("output_table") or config.get("auto_join_output_table") or "").strip()
            legacy_auto_join = bool(auto_join_output)
            configure_auto_join = (
                config.get("configure_auto_join") is True
                or ("configure_auto_join" not in config and legacy_auto_join)
            )
            if configure_auto_join and not auto_join_output:
                missing.append("auto_join.output_table")
            frequency = str(config.get("frequency") or "monthly").strip().lower()
            if frequency not in {"monthly", "daily", "yearly"}:
                missing.append("frequency monthly/daily/yearly")
            if missing:
                issues.append(
                    GraphIssue(
                        severity="error",
                        code="atlas_generator_yaml_incomplete",
                        node_key=node.node_key,
                        message=f"El nodo '{node.name}' necesita: {', '.join(missing)}.",
                    )
                )
        elif node.type == NodeType.FLOW_CONTROL:
            mode = "split" if str(config.get("mode") or "join").strip().lower() == "split" else "join"
            try:
                branch_count = int(config.get("branch_count") or 2)
            except (TypeError, ValueError):
                branch_count = 0
            incoming_count = incoming_by_key.get(node.node_key, 0)
            outgoing_count = outgoing_by_key.get(node.node_key, 0)
            details: list[str] = []
            if branch_count not in {2, 3, 4, 5}:
                details.append("branch_count debe estar entre 2 y 5")
            elif mode == "join":
                if incoming_count != branch_count:
                    details.append(f"requiere exactamente {branch_count} entradas conectadas")
                if outgoing_count != 1:
                    details.append("requiere exactamente una salida unificada")
            else:
                if incoming_count != 1:
                    details.append("requiere exactamente una entrada")
                if outgoing_count != branch_count:
                    details.append(f"requiere exactamente {branch_count} salidas conectadas")
            completion_policy = str(config.get("completion_policy") or "all_success").strip().lower()
            if mode == "join" and completion_policy not in {"all_success", "all_done"}:
                details.append("completion_policy debe ser all_success o all_done")
            if details:
                issues.append(
                    GraphIssue(
                        severity="error",
                        code="flow_control_incomplete",
                        node_key=node.node_key,
                        message=f"El nodo '{node.name}' no está completo: {', '.join(details)}.",
                    )
                )
        elif node.type == NodeType.HUMAN_APPROVAL:
            try:
                timeout_minutes = int(config.get("timeout_minutes") or 0)
            except (TypeError, ValueError):
                timeout_minutes = -1
            timeout_action = str(config.get("timeout_action") or "reject").strip().lower()
            details: list[str] = []
            if timeout_minutes < 0 or timeout_minutes > 525_600:
                details.append("timeout_minutes debe estar entre 0 y 525600")
            if timeout_action not in {"approve", "reject"}:
                details.append("timeout_action debe ser approve o reject")
            inside_loop = any(
                node.node_key in _reachable_from(loop_start.node_key, children_by_key)
                and any(
                    loop_end.node_key in _reachable_from(node.node_key, children_by_key)
                    for loop_end in nodes
                    if loop_end.type == NodeType.LOOP_END
                )
                for loop_start in nodes
                if loop_start.type == NodeType.LOOP_START
            )
            if inside_loop:
                details.append("no puede ubicarse dentro de un bloque Loop")
            if details:
                issues.append(
                    GraphIssue(
                        severity="error",
                        code="human_approval_incomplete",
                        node_key=node.node_key,
                        message=f"El nodo '{node.name}' no está completo: {', '.join(details)}.",
                    )
                )
        elif node.type == NodeType.BRANCH:
            if not str(config.get("expression") or "").strip():
                issues.append(
                    GraphIssue(
                        severity="error",
                        code="branch_missing_expression",
                        node_key=node.node_key,
                        message=f"El nodo '{node.name}' necesita una expresión.",
                    )
                )
            else:
                outgoing_edges = [edge for edge in edges if edge.source_node_key == node.node_key]
                has_true_path = any((edge.condition or "on_success") == "on_success" for edge in outgoing_edges)
                has_false_path = any(edge.condition == "on_failure" for edge in outgoing_edges)
                if not has_true_path:
                    issues.append(
                        GraphIssue(
                            severity="warning",
                            code="branch_missing_true_path",
                            node_key=node.node_key,
                            message=f"El nodo '{node.name}' no tiene salida TRUE conectada.",
                        )
                    )
                if not has_false_path:
                    issues.append(
                        GraphIssue(
                            severity="warning",
                            code="branch_missing_false_path",
                            node_key=node.node_key,
                            message=f"El nodo '{node.name}' no tiene salida FALSE conectada.",
                        )
                    )
        elif node.type == NodeType.SENSOR:
            sensor_type = str(config.get("sensor_type") or "query_lz_ingestion")
            missing = []
            if sensor_type in {"file_exists", "file_missing"} and not config.get("path"):
                missing.append("path")
            if sensor_type == "http_status" and not config.get("url"):
                missing.append("URL")
            if sensor_type == "recurrence":
                recurrence_mode = "once" if str(config.get("recurrence_mode") or "").strip().lower() == "once" else "interval"
                if recurrence_mode == "interval":
                    try:
                        recurrence_seconds = int(config.get("poke_interval_seconds") or 0)
                    except (TypeError, ValueError):
                        recurrence_seconds = 0
                    if recurrence_seconds < 1:
                        missing.append("recurrencia del sensor")
            if sensor_type == TABLE_CONDITION:
                missing.extend(missing_table_condition_fields(config))
            if sensor_type == "query_lz_ingestion":
                ingestion_mode = str(
                    config.get("ingestion_mode")
                    or (
                        "parameters"
                        if str(config.get("expected_dates") or "").strip()
                        and not str(config.get("target_sql") or "").strip()
                        else "reference_table"
                    )
                )
                if not config.get("connection_id"):
                    missing.append("conexión Impala ODBC")
                if ingestion_mode == "table_has_date":
                    if not str(config.get("table") or config.get("stats_table") or "").strip():
                        missing.append("tabla en SHOW TABLE STATS")
                    date_expression = str(
                        config.get("date_expression")
                        or config.get("date_column")
                        or config.get("stats_date_expression")
                        or ""
                    ).strip()
                    target_date = str(
                        config.get("target_date")
                        or config.get("expected_date")
                        or config.get("stats_target_date")
                        or ""
                    ).strip()
                    if not date_expression:
                        missing.append("columnas o expresión de fecha en SHOW TABLE STATS")
                    if date_expression and not target_date and not stats_expression_is_predicate(date_expression):
                        missing.append("fecha esperada")
                elif ingestion_mode == "compare_tables":
                    if not str(config.get("source_table") or "").strip():
                        missing.append("tabla fuente")
                    if not str(config.get("target_table") or "").strip():
                        missing.append("tabla resultado")
                    if not str(
                        config.get("source_date_expression")
                        or config.get("source_date_column")
                        or ""
                    ).strip():
                        missing.append("fecha en stats de la tabla fuente")
                    if not str(
                        config.get("target_date_expression")
                        or config.get("target_date_column")
                        or ""
                    ).strip():
                        missing.append("fecha en stats de la tabla resultado")
                elif not str(config.get("source_sql") or "").strip():
                    missing.append(
                        "SQL tabla disponible" if ingestion_mode == "parameters" else "SQL referencia"
                    )
                if ingestion_mode == "parameters":
                    if not str(config.get("expected_dates") or "").strip():
                        missing.append("parámetros esperados")
                elif ingestion_mode == "reference_table" and not str(config.get("target_sql") or "").strip():
                    missing.append("SQL destino")
            if missing:
                issues.append(
                    GraphIssue(
                        severity="error",
                        code="sensor_incomplete",
                        node_key=node.node_key,
                        message=f"El nodo '{node.name}' necesita: {', '.join(missing)}.",
                    )
                )
        elif node_type_value(node.type).startswith("etl_"):
            missing = []
            if node.type in {NodeType.ETL_READ_CSV, NodeType.ETL_READ_EXCEL, NodeType.ETL_READ_PARQUET}:
                if not str(config.get("path") or "").strip():
                    missing.append("archivo de entrada")
            elif node.type in {NodeType.ETL_JOIN, NodeType.ETL_DATASET_COMPARISON}:
                if not str(config.get("left_path") or "").strip():
                    missing.append("dataset izquierdo")
                if not str(config.get("right_path") or "").strip():
                    missing.append("dataset derecho")
                if node.type == NodeType.ETL_JOIN and not (_has_list_value(config.get("on")) or _has_list_value(config.get("left_on"))):
                    missing.append("llaves de join")
                if node.type == NodeType.ETL_DATASET_COMPARISON and not (
                    _has_mapping_value(config.get("key_map")) or _has_list_value(config.get("keys"))
                ):
                    missing.append("mapa de llaves")
            elif node.type == NodeType.ETL_UNION:
                paths = config.get("input_paths") or config.get("paths") or []
                if not isinstance(paths, list):
                    paths = [paths]
                if len([item for item in paths if str(item or "").strip()]) < 2:
                    missing.append("al menos dos datasets")
            elif node.type == NodeType.ETL_PSI:
                if not _has_single_etl_input(config):
                    missing.append("dataset de entrada")
                if not str(config.get("date_column") or config.get("period_column") or "").strip():
                    missing.append("columna de fecha o periodo")
            else:
                if not _has_single_etl_input(config) and not (
                    node.type in {NodeType.ETL_WRITE_CSV, NodeType.ETL_WRITE_EXCEL, NodeType.ETL_WRITE_PARQUET}
                    and has_unambiguous_upstream_dataset(node.node_key)
                ):
                    missing.append("dataset de entrada")
            if node.type == NodeType.ETL_SELECT_COLUMNS and not _has_list_value(config.get("columns")):
                missing.append("columnas a seleccionar")
            if node.type == NodeType.ETL_RENAME_COLUMNS and not _has_mapping_value(config.get("columns") or config.get("mapping")):
                missing.append("mapa de renombrado")
            if node.type == NodeType.ETL_FILTER_ROWS and not _has_valid_filter(config.get("filters")):
                missing.append("filtros completos")
            if node.type == NodeType.ETL_SORT_ROWS and not (_has_list_value(config.get("columns")) or _has_list_value(config.get("by"))):
                missing.append("columnas de ordenamiento")
            if node.type == NodeType.ETL_CAST_TYPES and not _has_mapping_value(config.get("types")):
                missing.append("tipos de columna")
            if node.type == NodeType.ETL_ADD_COLUMN:
                mode = str(config.get("mode") or "literal")
                if not str(config.get("name") or "").strip():
                    missing.append("nombre de columna")
                if mode == "literal" and not str(config.get("value") or "").strip():
                    missing.append("valor literal")
                if mode == "copy" and not str(config.get("source") or "").strip():
                    missing.append("columna origen")
                if mode in {"add", "subtract", "multiply", "divide"}:
                    if not str(config.get("left") or "").strip():
                        missing.append("operando izquierdo")
                    if not str(config.get("right") or "").strip():
                        missing.append("operando derecho")
            if node.type == NodeType.ETL_GROUP_BY:
                if not (_has_list_value(config.get("keys")) or _has_list_value(config.get("by"))):
                    missing.append("llaves de agrupación")
                if not _has_valid_aggregation(config.get("aggregations")):
                    missing.append("agregaciones")
            if node.type == NodeType.ETL_MODEL_BACKTESTING:
                if not str(config.get("y_true_column") or config.get("target_column") or config.get("target") or "").strip():
                    missing.append("variable objetivo")
                if not str(
                    config.get("y_proba_column")
                    or config.get("score_column")
                    or config.get("proba_column")
                    or config.get("score")
                    or ""
                ).strip():
                    missing.append("score")
            if node.type == NodeType.ETL_MODEL_SCORING:
                if not str(config.get("model_path") or "").strip():
                    missing.append("archivo de modelo")
            if node.type in {NodeType.ETL_WRITE_CSV, NodeType.ETL_WRITE_EXCEL, NodeType.ETL_WRITE_PARQUET}:
                if not str(config.get("output_path") or "").strip():
                    missing.append("archivo de salida")
            if missing:
                issues.append(
                    GraphIssue(
                        severity="error",
                        code="etl_incomplete",
                        node_key=node.node_key,
                        message=f"El nodo '{node.name}' necesita: {', '.join(missing)}.",
                    )
                )

        if incoming_by_key[node.node_key] == 0 and outgoing_by_key[node.node_key] == 0 and len(nodes) > 1:
            issues.append(
                GraphIssue(
                    severity="warning",
                    code="isolated_node",
                    message=f"El nodo '{node.name}' está aislado.",
                )
            )

    root_count = sum(1 for node in nodes if incoming_by_key[node.node_key] == 0)
    if len(nodes) > 1 and root_count == 0:
        issues.append(
            GraphIssue(
                severity="error",
                code="no_root_node",
                message="El workflow necesita al menos un nodo de inicio.",
            )
        )

    return issues
