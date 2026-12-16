"""Root sensor watcher.

Runs lightweight polling threads for root sensor nodes. The node still executes
inside the workflow run and publishes XCom, but this manager is what wakes the
workflow when the external condition becomes true.
"""
from __future__ import annotations

import logging
import threading
import json
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any, Dict, Optional, Tuple

from sqlalchemy import select

from ..database import SessionLocal
from ..models.edge import Edge
from ..models.integration_connection import IntegrationConnection, IntegrationProvider
from ..models.node import Node, NodeType
from ..models.workflow import Workflow
from ..services.schedule_conditions import dates_from_impala_table_stats, stats_expression_is_predicate
from ..services.variable_resolver import resolve_variables, resolve_workflow_parameters
from .executors import (
    ExecutionContext,
    _partition_sensor_expected_dates,
    _query_lz_ingestion_mode,
    _query_lz_sensor_dsn,
    _run_impala_result_query,
    _sensor_date_selection_mode,
    _sensor_output_mode,
    _sensor_route_for_condition,
    _split_sensor_expected_dates,
    _validate_impala_result_sql,
    _value_exists_in_result,
)
from .sensor_contract import TABLE_CONDITION, WATCHABLE_SENSOR_TYPES
from .sensor_table_condition import check_table_condition

logger = logging.getLogger(__name__)

_ROUTE_TOKEN_SEPARATOR = "::"


def _watcher_trigger_dates(
    config: dict,
    matched_dates: list[str],
    missing_dates: list[str],
) -> tuple[str, list[str]]:
    output_mode = _sensor_output_mode(config)
    if output_mode == "both":
        return "both", [
            *[f"true{_ROUTE_TOKEN_SEPARATOR}{value}" for value in matched_dates],
            *[f"false{_ROUTE_TOKEN_SEPARATOR}{value}" for value in missing_dates],
        ]
    if output_mode == "false":
        return "missing", list(missing_dates)
    return "matched", list(matched_dates)


def _decode_watcher_trigger_dates(
    config: dict,
    trigger_dates: list[str],
) -> tuple[list[str], list[str], list[str]]:
    output_mode = _sensor_output_mode(config)
    matched_dates: list[str] = []
    missing_dates: list[str] = []
    selected_dates: list[str] = []
    for token in trigger_dates:
        route = output_mode
        value = token
        if output_mode == "both" and _ROUTE_TOKEN_SEPARATOR in token:
            route, value = token.split(_ROUTE_TOKEN_SEPARATOR, 1)
        if value not in selected_dates:
            selected_dates.append(value)
        target = missing_dates if route == "false" else matched_dates
        if value not in target:
            target.append(value)
    return selected_dates, matched_dates, missing_dates


def _watcher_key(workflow_id: int, node_key: str) -> str:
    return f"{workflow_id}:{node_key}"


def _sensor_type(config: dict) -> str:
    return str(config.get("sensor_type") or "query_lz_ingestion").strip()


def _sensor_enabled(config: dict) -> bool:
    return config.get("enabled") is not False


def _sensor_recurrence_mode(config: dict) -> str:
    return "once" if str(config.get("recurrence_mode") or "").strip().lower() == "once" else "interval"


def _sensor_interval_seconds(config: dict, *, minimum: int) -> int:
    try:
        value = int(config.get("poke_interval_seconds") or 300)
    except (TypeError, ValueError):
        value = 300
    return max(minimum, value)


def _is_root_sensor(workflow_id: int, node: Node, incoming_targets: set[str]) -> bool:
    config = node.config or {}
    sensor_type = _sensor_type(config)
    return (
        node.workflow_id == workflow_id
        and node.type == NodeType.SENSOR
        and _sensor_enabled(config)
        and sensor_type in WATCHABLE_SENSOR_TYPES
        and _sensor_recurrence_mode(config) != "once"
        and node.node_key not in incoming_targets
    )


def _parse_auto_resume_at(value: Any) -> datetime | None:
    if not value:
        return None
    if isinstance(value, datetime):
        parsed = value
    else:
        text = str(value).strip()
        if not text:
            return None
        if text.endswith("Z"):
            text = text[:-1] + "+00:00"
        try:
            parsed = datetime.fromisoformat(text)
        except ValueError:
            return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _auto_resume_due_sensors(db, workflow_id: int) -> list[str]:
    now = datetime.now(timezone.utc)
    resumed: list[str] = []
    nodes = db.scalars(
        select(Node)
        .where(Node.workflow_id == workflow_id)
        .where(Node.type == NodeType.SENSOR)
        .order_by(Node.id)
    ).all()
    for node in nodes:
        config = dict(node.config or {})
        if _sensor_enabled(config):
            continue
        resume_at = _parse_auto_resume_at(config.get("auto_resume_at"))
        if resume_at is None or resume_at > now:
            continue
        config["enabled"] = True
        config.pop("auto_resume_at", None)
        config.pop("auto_resume_timezone", None)
        node.config = config
        db.add(node)
        resumed.append(node.node_key)
    if resumed:
        db.commit()
        logger.info("Auto-resumed sensors for workflow=%s nodes=%s", workflow_id, ",".join(resumed))
    return resumed


class SensorWatcherManager:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._watchers: Dict[str, Tuple[threading.Event, threading.Thread]] = {}
        self._last_triggered_signature: Dict[str, str] = {}
        self._config_signatures: Dict[str, str] = {}
        self._states: Dict[str, Dict[str, Any]] = {}
        self._running = False
        self._maintenance_stop_event = threading.Event()
        self._maintenance_thread: threading.Thread | None = None

    def start(self) -> None:
        with self._lock:
            self._running = True
            self._maintenance_stop_event.clear()
        self.sync_all()
        self._start_maintenance_thread()
        logger.info("Sensor watcher manager started")

    def shutdown(self) -> None:
        with self._lock:
            self._running = False
            self._maintenance_stop_event.set()
            watchers = list(self._watchers.items())
            maintenance_thread = self._maintenance_thread
            self._maintenance_thread = None
            self._watchers.clear()
            self._last_triggered_signature.clear()
            self._config_signatures.clear()
            self._states.clear()
        for _key, (stop_event, thread) in watchers:
            stop_event.set()
            thread.join(timeout=2)
        if maintenance_thread is not None:
            maintenance_thread.join(timeout=2)
        logger.info("Sensor watcher manager shut down")

    def _start_maintenance_thread(self) -> None:
        with self._lock:
            if self._maintenance_thread and self._maintenance_thread.is_alive():
                return
            thread = threading.Thread(
                target=self._maintenance_loop,
                name="dagflow-sensor-watch-maintenance",
                daemon=True,
            )
            self._maintenance_thread = thread
            thread.start()

    def _maintenance_loop(self) -> None:
        while not self._maintenance_stop_event.wait(60):
            with self._lock:
                if not self._running:
                    return
            try:
                self.sync_all()
            except Exception as exc:
                logger.warning("Sensor watcher maintenance sync failed: %s", exc)

    def sync_all(self) -> None:
        with SessionLocal() as db:
            workflows = db.scalars(select(Workflow).where(Workflow.development_mode.is_(False))).all()
            active_keys: set[str] = set()
            for workflow in workflows:
                if not workflow.is_active:
                    continue
                _auto_resume_due_sensors(db, workflow.id)
                incoming_targets = {
                    edge.target_node_key
                    for edge in db.scalars(
                        select(Edge).where(Edge.workflow_id == workflow.id)
                    ).all()
                }
                nodes = db.scalars(select(Node).where(Node.workflow_id == workflow.id)).all()
                for node in nodes:
                    if _is_root_sensor(workflow.id, node, incoming_targets):
                        active_keys.add(_watcher_key(workflow.id, node.node_key))
                        self._ensure_watcher(workflow.id, node.node_key, dict(node.config or {}))
            self._stop_missing(active_keys)

    def sync_workflow(self, workflow_id: int) -> None:
        with SessionLocal() as db:
            workflow = db.get(Workflow, workflow_id)
            active_keys: set[str] = set()
            if workflow and workflow.is_active and not workflow.development_mode:
                _auto_resume_due_sensors(db, workflow_id)
                incoming_targets = {
                    edge.target_node_key
                    for edge in db.scalars(
                        select(Edge).where(Edge.workflow_id == workflow_id)
                    ).all()
                }
                nodes = db.scalars(select(Node).where(Node.workflow_id == workflow_id)).all()
                for node in nodes:
                    if _is_root_sensor(workflow_id, node, incoming_targets):
                        active_keys.add(_watcher_key(workflow_id, node.node_key))
                        self._ensure_watcher(workflow_id, node.node_key, dict(node.config or {}))

        with self._lock:
            keys = [key for key in self._watchers if key.startswith(f"{workflow_id}:")]
        for key in keys:
            if key not in active_keys:
                self._stop_watcher(key)

    def sensor_snapshot(self, workflow_id: int, node_key: str) -> dict[str, Any] | None:
        key = _watcher_key(workflow_id, node_key)
        with self._lock:
            state = self._states.get(key)
            return dict(state) if state else None

    def _set_state(
        self,
        key: str,
        *,
        status: str,
        last_check_at: datetime | None | object = ...,
        next_check_at: datetime | None | object = ...,
        error_message: str | None | object = ...,
    ) -> None:
        with self._lock:
            current = dict(self._states.get(key) or {})
            current["status"] = status
            if last_check_at is not ...:
                current["last_check_at"] = last_check_at
            if next_check_at is not ...:
                current["next_check_at"] = next_check_at
            if error_message is not ...:
                current["error_message"] = error_message
            self._states[key] = current

    def _mark_waiting(self, key: str, interval_seconds: int) -> None:
        self._set_state(
            key,
            status="waiting",
            next_check_at=datetime.utcnow() + timedelta(seconds=interval_seconds),
            error_message=None,
        )

    def remove_workflow(self, workflow_id: int) -> None:
        with self._lock:
            keys = [key for key in self._watchers if key.startswith(f"{workflow_id}:")]
        for key in keys:
            self._stop_watcher(key)

    def _ensure_watcher(self, workflow_id: int, node_key: str, node_config: dict) -> None:
        key = _watcher_key(workflow_id, node_key)
        config_signature = json.dumps(node_config, sort_keys=True, default=str)
        with self._lock:
            if not self._running:
                return
            if key in self._watchers:
                if self._config_signatures.get(key) == config_signature:
                    return
                existing = self._watchers.pop(key)
                self._last_triggered_signature.pop(key, None)
                self._config_signatures.pop(key, None)
                existing[0].set()
            else:
                existing = None
            stop_event = threading.Event()
            sensor_type = _sensor_type(node_config)
            minimum_interval = 1 if sensor_type == "recurrence" else 30
            interval = _sensor_interval_seconds(node_config, minimum=minimum_interval)
            self._states[key] = {
                "status": "waiting",
                "last_check_at": None,
                "next_check_at": datetime.utcnow() + timedelta(seconds=interval),
                "error_message": None,
            }
            thread = threading.Thread(
                target=self._watch_loop,
                args=(key, workflow_id, node_key, node_config, stop_event),
                name=f"dagflow-sensor-watch-{key}",
                daemon=True,
            )
            self._watchers[key] = (stop_event, thread)
            self._config_signatures[key] = config_signature
            thread.start()
            logger.info("Sensor watcher started for workflow=%s node=%s", workflow_id, node_key)
        if existing is not None:
            existing[1].join(timeout=2)

    def _stop_missing(self, active_keys: set[str]) -> None:
        with self._lock:
            keys = list(self._watchers.keys())
        for key in keys:
            if key not in active_keys:
                self._stop_watcher(key)

    def _stop_watcher(self, key: str) -> None:
        with self._lock:
            existing = self._watchers.pop(key, None)
            self._last_triggered_signature.pop(key, None)
            self._config_signatures.pop(key, None)
            self._states.pop(key, None)
        if not existing:
            return
        stop_event, thread = existing
        stop_event.set()
        thread.join(timeout=2)
        logger.info("Sensor watcher stopped for %s", key)

    def _watch_loop(
        self,
        key: str,
        workflow_id: int,
        node_key: str,
        node_config: dict,
        stop_event: threading.Event,
    ) -> None:
        sensor_type = _sensor_type(node_config)
        minimum_interval = 1 if sensor_type == "recurrence" else 30
        interval = _sensor_interval_seconds(node_config, minimum=minimum_interval)
        self._mark_waiting(key, interval)
        if stop_event.wait(interval):
            return
        while not stop_event.is_set():
            checked_at = datetime.utcnow()
            self._set_state(
                key,
                status="checking",
                last_check_at=checked_at,
                next_check_at=None,
                error_message=None,
            )
            try:
                self.poll_trigger(key, workflow_id, node_key, node_config, stop_event=stop_event)
            except Exception as exc:
                if stop_event.is_set():
                    return
                self._set_state(
                    key,
                    status="error",
                    last_check_at=checked_at,
                    next_check_at=datetime.utcnow() + timedelta(seconds=interval),
                    error_message=str(exc),
                )
                logger.warning("Sensor watcher failed for workflow %s: %s", workflow_id, exc)
            else:
                if stop_event.is_set():
                    return
                self._mark_waiting(key, interval)
            stop_event.wait(interval)

    def poll_trigger(
        self,
        key: str,
        workflow_id: int,
        node_key: str,
        node_config: dict,
        *,
        stop_event: threading.Event | None = None,
    ) -> None:
        sensor_type = _sensor_type(node_config)
        if sensor_type == "recurrence":
            stamp = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
            trigger_dates = [stamp]
            observed = f"recurrence interval={_sensor_interval_seconds(node_config, minimum=1)}s"
        elif sensor_type == TABLE_CONDITION:
            trigger_dates, observed = self._table_condition_trigger(workflow_id, node_config, stop_event)
        else:
            trigger_dates, observed = self._query_lz_trigger_dates(workflow_id, node_config)
        if stop_event is not None and stop_event.is_set():
            return
        if not trigger_dates:
            self._last_triggered_signature.pop(key, None)
            logger.debug("Sensor watcher %s waiting: %s", key, observed)
            return

        signature = json.dumps(trigger_dates, ensure_ascii=False, separators=(",", ":"))
        previous_signature = self._last_triggered_signature.get(key, "")
        try:
            previous_dates = set(json.loads(previous_signature)) if previous_signature else set()
        except (TypeError, ValueError, json.JSONDecodeError):
            previous_dates = set()
        newly_selected_dates = [value for value in trigger_dates if value not in previous_dates]
        if not newly_selected_dates:
            # Remember removals too, so a date can trigger again if it becomes eligible later.
            self._last_triggered_signature[key] = signature
            logger.debug("Sensor watcher %s has no newly selected dates for signature=%s", key, signature)
            return

        from .runner import ExecutionConcurrencyError, trigger_workflow_run

        with SessionLocal() as db:
            logger.info(
                "Sensor trigger matched workflow=%s node=%s selected_dates=%s",
                workflow_id,
                node_key,
                len(newly_selected_dates),
            )
            date_selection_mode = (
                _sensor_date_selection_mode(node_config)
                if sensor_type == "query_lz_ingestion"
                else "matched"
            )
            # A dual-output sensor represents one coherent partition. A change
            # in either route wakes the workflow, but the execution must receive
            # the complete current TRUE/FALSE snapshot so neither branch loses
            # dates that were already present in the previous poll.
            execution_trigger_dates = (
                trigger_dates
                if _sensor_output_mode(node_config) == "both"
                else newly_selected_dates
            )
            run_config = {
                "dagflow_scope": "sensor_downstream",
                "dagflow_disable_etl_cache_reuse": True,
                "sensor_node_key": node_key,
                "target_node_key": node_key,
                "sensor_output_mode": _sensor_output_mode(node_config),
            }
            if sensor_type != TABLE_CONDITION:
                selected_dates, matched_dates, missing_dates = _decode_watcher_trigger_dates(
                    node_config, execution_trigger_dates,
                )
                run_config.update(
                    sensor_dates=selected_dates,
                    selected_dates=selected_dates,
                    date_selection_mode=date_selection_mode,
                    matched_dates=matched_dates,
                    missing_dates=missing_dates,
                )
            try:
                trigger_workflow_run(
                    db,
                    workflow_id,
                    trigger="sensor",
                    start_node_key=node_key,
                    run_config=run_config,
                )
            except ExecutionConcurrencyError as exc:
                logger.info("Sensor watcher %s skipped by concurrency guard: %s", key, exc)
                return
        self._last_triggered_signature[key] = signature

    def _table_condition_trigger(
        self, workflow_id: int, node_config: dict, stop_event: threading.Event | None,
    ) -> tuple[list[str], str]:
        with SessionLocal() as db:
            workflow = db.get(Workflow, workflow_id)
            if not workflow or not workflow.is_active:
                return [], "workflow inactive"
            parameters = workflow.parameters or {}
            config = resolve_workflow_parameters(node_config, parameters)
            if workflow.owner_id is not None:
                config = resolve_variables(config, db=db, owner_id=workflow.owner_id, parameters=parameters)
            ctx = ExecutionContext(
                db=db, workflow_id=workflow_id, execution_id=0,
                log=lambda _stream, _line: None, cancel_event=stop_event,
            )
            matched, expected_date = check_table_condition(
                _query_lz_sensor_dsn(ctx, config), config,
                timeout_seconds=max(1, int(config.get("query_timeout_seconds") or 60)),
                cancel_event=stop_event,
            )
            route = _sensor_route_for_condition(config, matched)
            # Start a new run when the enabled decision or its expected day changes.
            token = f"{route}:{expected_date or ''}"
            return ([token] if route != "none" else []), f"route={route}"

    def _query_lz_trigger_dates(self, workflow_id: int, node_config: dict) -> tuple[list[str], str]:
        with SessionLocal() as db:
            workflow = db.get(Workflow, workflow_id)
            resolved_config = (
                resolve_workflow_parameters(node_config, workflow.parameters or {})
                if workflow
                else node_config
            )
            mode = _query_lz_ingestion_mode(resolved_config)
            connection_id = resolved_config.get("connection_id")
            source_sql = str(resolved_config.get("source_sql") or "").strip()
            target_sql = str(resolved_config.get("target_sql") or "").strip()
            expected_dates = _split_sensor_expected_dates(resolved_config.get("expected_dates"))
            if not connection_id:
                return [], "incomplete config"
            if mode == "table_has_date":
                table = str(resolved_config.get("table") or resolved_config.get("stats_table") or "").strip()
                expression = str(
                    resolved_config.get("date_expression")
                    or resolved_config.get("date_column")
                    or resolved_config.get("stats_date_expression")
                    or ""
                ).strip()
                table_expected_dates = _split_sensor_expected_dates(
                    resolved_config.get("target_date")
                    or resolved_config.get("expected_date")
                    or resolved_config.get("stats_target_date")
                    or ""
                )
                if not table:
                    return [], "incomplete table stats config"
                if not expression:
                    return [], "incomplete table stats date expression"
                if not table_expected_dates and not stats_expression_is_predicate(expression):
                    return [], "incomplete table stats target date"
            elif mode == "compare_tables":
                source_table = str(resolved_config.get("source_table") or "").strip()
                target_table = str(resolved_config.get("target_table") or "").strip()
                if not source_table or not target_table:
                    return [], "incomplete table stats comparison config"
                source_expression = str(
                    resolved_config.get("source_date_expression")
                    or resolved_config.get("source_date_column")
                    or ""
                ).strip()
                target_expression = str(
                    resolved_config.get("target_date_expression")
                    or resolved_config.get("target_date_column")
                    or ""
                ).strip()
                if not source_expression or not target_expression:
                    return [], "incomplete table stats comparison date expressions"
            else:
                if not source_sql:
                    return [], "incomplete config"
                if mode == "reference_table" and not target_sql:
                    return [], "incomplete reference table config"
                if mode == "parameters" and not expected_dates:
                    return [], "incomplete parameters config"

                _validate_impala_result_sql(source_sql, "source")
                if mode == "reference_table":
                    _validate_impala_result_sql(target_sql, "target")

            conn = db.get(IntegrationConnection, int(connection_id))
            if not conn or not conn.is_active:
                return [], f"connection id={connection_id} not found or inactive"
            if conn.provider != IntegrationProvider.IMPALA_ODBC:
                return [], "connection must be impala_odbc"
            dsn = (conn.config or {}).get("dsn")
            if not dsn:
                return [], "connection has no DSN"

            fake_ctx = SimpleNamespace(log=lambda _stream, _line: None)
            query_timeout = max(1, int(node_config.get("query_timeout_seconds") or 60))
            if mode == "table_has_date":
                available_dates = dates_from_impala_table_stats(
                    dsn=str(dsn),
                    table=table,
                    date_expression=expression,
                    timeout_seconds=query_timeout,
                )
                if table_expected_dates:
                    matched_dates, missing_dates = _partition_sensor_expected_dates(
                        table_expected_dates,
                        available_dates,
                    )
                    selection_mode, selected_dates = _watcher_trigger_dates(
                        resolved_config,
                        matched_dates,
                        missing_dates,
                    )
                else:
                    predicate_matches = _value_exists_in_result("true", available_dates)
                    matched_dates = ["true"] if predicate_matches else []
                    missing_dates = [] if predicate_matches else ["false"]
                    selection_mode, selected_dates = _watcher_trigger_dates(
                        resolved_config,
                        matched_dates,
                        missing_dates,
                    )
                observed = (
                    f"mode=table_has_date table={table} available_dates={len(available_dates)} "
                    f"expected_dates={len(table_expected_dates) if table_expected_dates else 'predicate'} "
                    f"matched_dates={len(matched_dates)} missing_dates={len(missing_dates)} "
                    f"selected={selection_mode}:{len(selected_dates)}"
                )
                return selected_dates, observed

            if mode == "compare_tables":
                source_values = dates_from_impala_table_stats(
                    dsn=str(dsn),
                    table=source_table,
                    date_expression=source_expression,
                    timeout_seconds=query_timeout,
                )
                target_values = dates_from_impala_table_stats(
                    dsn=str(dsn),
                    table=target_table,
                    date_expression=target_expression,
                    timeout_seconds=query_timeout,
                )
                matched_dates, missing_dates = _partition_sensor_expected_dates(
                    source_values,
                    target_values,
                )
                selection_mode, selected_dates = _watcher_trigger_dates(
                    resolved_config,
                    matched_dates,
                    missing_dates,
                )
                observed = (
                    f"mode=compare_tables source_dates={len(source_values)} "
                    f"target_dates={len(target_values)} matched_dates={len(matched_dates)} "
                    f"missing_dates={len(missing_dates)} selected={selection_mode}:{len(selected_dates)}"
                )
                return selected_dates, observed

            source_values, source_observed = _run_impala_result_query(
                fake_ctx,
                dsn=str(dsn),
                sql=source_sql,
                timeout_seconds=query_timeout,
            )
            if source_observed != "ok":
                return [], f"source query: {source_observed}"

            if mode == "parameters":
                matched_dates, missing_expected = _partition_sensor_expected_dates(
                    expected_dates,
                    source_values,
                )
                selection_mode, selected_dates = _watcher_trigger_dates(
                    resolved_config,
                    matched_dates,
                    missing_expected,
                )
                observed = (
                    f"mode=parameters available_dates={len(source_values)} "
                    f"expected_dates={len(expected_dates)} missing_expected={len(missing_expected)} "
                    f"selected={selection_mode}:{len(selected_dates)}"
                )
                return selected_dates, observed

            target_values, target_observed = _run_impala_result_query(
                fake_ctx,
                dsn=str(dsn),
                sql=target_sql,
                timeout_seconds=query_timeout,
            )
            if target_observed != "ok":
                return [], f"target query: {target_observed}"

        matched_dates, missing_dates = _partition_sensor_expected_dates(
            source_values,
            target_values,
        )
        selection_mode, selected_dates = _watcher_trigger_dates(
            resolved_config,
            matched_dates,
            missing_dates,
        )
        observed = (
            f"mode=reference_table source_dates={len(source_values)} target_dates={len(target_values)} "
            f"matched_dates={len(matched_dates)} missing_dates={len(missing_dates)} "
            f"selected={selection_mode}:{len(selected_dates)}"
        )
        return selected_dates, observed


sensor_watcher_manager = SensorWatcherManager()
