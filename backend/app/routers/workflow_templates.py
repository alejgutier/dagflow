from __future__ import annotations

import copy
import csv
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, selectinload

from ..auth import get_current_user
from ..config import settings
from ..crud import workflows as crud_workflows
from ..database import get_db
from ..models.edge import Edge
from ..models.node import Node, NodeType
from ..models.user import User
from ..models.workflow import Workflow
from ..schemas.workflow import EdgeIn, NodeIn, WorkflowDetailRead
from ..schemas.workflow_template import (
    WorkflowTemplateCreateRequest,
    WorkflowTemplateRead,
)

router = APIRouter(prefix="/api/workflow-templates", tags=["workflow-templates"])

SAMPLE_DATA_DIR = settings.workspaces_dir.parent / "sample_data"
SCORING_SAMPLE_CSV = SAMPLE_DATA_DIR / "etl_scoring_sample.csv"
BACKTESTING_SAMPLE_CSV = SAMPLE_DATA_DIR / "model_backtesting_sample.csv"
MARKETING_AUDIENCE_SAMPLE_CSV = SAMPLE_DATA_DIR / "marketing_audience_sample.csv"
MARKETING_RESULTS_SAMPLE_CSV = SAMPLE_DATA_DIR / "marketing_results_sample.csv"
QUALITY_EXPECTED_SAMPLE_CSV = SAMPLE_DATA_DIR / "quality_expected_sample.csv"


def _backtesting_rows() -> list[list[object]]:
    rows: list[list[object]] = []
    segments = ("retail", "pyme", "corporate")
    periods = ("2026-01", "2026-02", "2026-03", "2026-04")
    customer_id = 200001
    for period_index, period in enumerate(periods):
        for segment_index, segment in enumerate(segments):
            for offset in range(3):
                score = round(0.16 + ((period_index * 17 + segment_index * 23 + offset * 11) % 77) / 100, 2)
                target = 1 if score >= 0.58 or (segment == "pyme" and offset == 2) else 0
                y_pred = 1 if score >= 0.5 else 0
                amount = round(650 + period_index * 185 + segment_index * 920 + offset * 410.75, 2)
                balance = round(amount * (2.8 + segment_index), 2)
                days_past_due = target * (14 + period_index * 4 + offset * 7)
                risk = round(score * 0.82 + target * 0.08, 2)
                rows.append(
                    [
                        customer_id,
                        period,
                        segment,
                        score,
                        score,
                        target,
                        target,
                        y_pred,
                        amount,
                        balance,
                        days_past_due,
                        risk,
                    ]
                )
                customer_id += 1
    return rows


TEMPLATE_SAMPLE_DATA: dict[Path, tuple[list[str], list[list[object]]]] = {
    SCORING_SAMPLE_CSV: (
        ["customer_id", "segment", "amount", "score", "target", "period", "status"],
        [
            [1001, "retail", 1250.50, 0.91, 1, "2026-01", "active"],
            [1002, "retail", 830.00, 0.18, 0, "2026-01", "active"],
            [1003, "pyme", 2400.00, 0.77, 1, "2026-01", "active"],
            [1004, "pyme", 310.25, 0.33, 0, "2026-01", "inactive"],
            [1005, "corporate", 9210.10, 0.62, 1, "2026-02", "active"],
            [1006, "retail", 450.70, 0.27, 0, "2026-02", "active"],
            [1007, "pyme", 1810.40, 0.49, 0, "2026-03", "active"],
            [1008, "corporate", 11800.00, 0.84, 1, "2026-03", "active"],
        ],
    ),
    QUALITY_EXPECTED_SAMPLE_CSV: (
        ["customer_id", "segment", "amount", "score", "target", "period", "status"],
        [
            [1001, "retail", 1250.50, 0.91, 1, "2026-01", "active"],
            [1002, "retail", 830.00, 0.18, 0, "2026-01", "active"],
            [1003, "pyme", 2400.00, 0.77, 1, "2026-01", "active"],
            [1004, "pyme", 310.25, 0.33, 0, "2026-01", "inactive"],
            [1005, "corporate", 9210.10, 0.62, 1, "2026-02", "active"],
            [1006, "retail", 450.70, 0.27, 0, "2026-02", "active"],
        ],
    ),
    MARKETING_AUDIENCE_SAMPLE_CSV: (
        ["customer_id", "segment", "channel", "amount", "period"],
        [
            [1001, "retail", "email", 1250.50, "2026-01"],
            [1002, "retail", "sms", 830.00, "2026-01"],
            [1003, "pyme", "email", 2400.00, "2026-01"],
            [1005, "corporate", "call", 9210.10, "2026-01"],
            [1008, "corporate", "email", 11800.00, "2026-02"],
        ],
    ),
    MARKETING_RESULTS_SAMPLE_CSV: (
        ["customer_id", "segment", "channel", "converted", "revenue", "period"],
        [
            [1001, "retail", "email", 1, 320.00, "2026-01"],
            [1002, "retail", "sms", 0, 0.00, "2026-01"],
            [1003, "pyme", "email", 1, 880.00, "2026-01"],
            [1005, "corporate", "call", 1, 2100.00, "2026-01"],
            [1008, "corporate", "email", 0, 0.00, "2026-02"],
        ],
    ),
    BACKTESTING_SAMPLE_CSV: (
        [
            "customer_id",
            "period",
            "segment",
            "score",
            "y_proba",
            "target",
            "y_true",
            "y_pred",
            "amount",
            "balance",
            "days_past_due",
            "risk",
        ],
        _backtesting_rows(),
    ),
}


def ensure_template_sample_data() -> None:
    SAMPLE_DATA_DIR.mkdir(parents=True, exist_ok=True)
    for path, (headers, rows) in TEMPLATE_SAMPLE_DATA.items():
        with path.open("w", encoding="utf-8", newline="") as handle:
            writer = csv.writer(handle, lineterminator="\n")
            writer.writerow(headers)
            writer.writerows(rows)

ORIGINAL_NODE_NAMES: dict[str, str] = {
    NodeType.PYTHON_PROJECT.value: "Python project",
    NodeType.PYTHON_SCRIPT.value: "Python script",
    NodeType.SHELL_COMMAND.value: "Shell command",
    NodeType.WAIT.value: "Wait",
    NodeType.HTTP_REQUEST.value: "HTTP request",
    NodeType.SEND_EMAIL.value: "Send Email",
    NodeType.SUB_WORKFLOW.value: "Sub Workflow",
    NodeType.EMAIL_TRIGGER.value: "Email Trigger",
    NodeType.QUERY_LZ.value: "Query LZ",
    NodeType.TABLE_INGESTION_STATS.value: "Ingestion Status",
    NodeType.DATA_QUALITY_LZ.value: "Data Quality LZ",
    NodeType.HARBOR.value: "Harbor",
    NodeType.RUN_CDP_JOB.value: "Run CDP Job",
    NodeType.ATLAS_GENERATOR_YAML.value: "Atlas Generator",
    NodeType.BRANCH.value: "Branch",
    NodeType.SENSOR.value: "Sensor",
    NodeType.SENSOR_CONTROL.value: "Sensor Control",
    NodeType.FLOW_CONTROL.value: "Flow Control",
    NodeType.HUMAN_APPROVAL.value: "Human Approval",
    NodeType.SUPER_NODE.value: "Super nodo",
    NodeType.ETL_READ_CSV.value: "Read CSV",
    NodeType.ETL_READ_EXCEL.value: "Read Excel",
    NodeType.ETL_READ_PARQUET.value: "Read Parquet",
    NodeType.ETL_SELECT_COLUMNS.value: "Select Columns",
    NodeType.ETL_RENAME_COLUMNS.value: "Rename Columns",
    NodeType.ETL_FILTER_ROWS.value: "Filter Rows",
    NodeType.ETL_SORT_ROWS.value: "Sort Rows",
    NodeType.ETL_CAST_TYPES.value: "Cast Types",
    NodeType.ETL_ADD_COLUMN.value: "Add Column",
    NodeType.ETL_DROP_DUPLICATES.value: "Drop Duplicates",
    NodeType.ETL_JOIN.value: "Join",
    NodeType.ETL_UNION.value: "Union",
    NodeType.ETL_GROUP_BY.value: "Group By",
    NodeType.ETL_DATA_QUALITY_PROFILE.value: "Data Quality",
    NodeType.ETL_MISSING_VALUES.value: "Missing Values",
    NodeType.ETL_DUPLICATE_ANALYSIS.value: "Duplicate Analysis",
    NodeType.ETL_PSI.value: "PSI",
    NodeType.ETL_DATASET_COMPARISON.value: "Dataset Comparison",
    NodeType.ETL_MODEL_BACKTESTING.value: "Model Backtesting",
    NodeType.ETL_MODEL_SCORING.value: "Model Scoring",
    NodeType.ETL_WRITE_CSV.value: "Write CSV",
    NodeType.ETL_WRITE_EXCEL.value: "Write Excel",
    NodeType.ETL_WRITE_PARQUET.value: "Write Parquet",
    NodeType.ETL_TABLE_PREVIEW.value: "Table Preview",
}


def original_node_name(node_type: str) -> str:
    raw_type = getattr(node_type, "value", node_type)
    return ORIGINAL_NODE_NAMES.get(str(raw_type), str(raw_type).replace("_", " ").title())


TEMPLATES: list[WorkflowTemplateRead] = [
    WorkflowTemplateRead(
        id="basic-automation",
        name="Starter ETL: limpieza local",
        description="Flujo inicial local: lee un CSV de muestra, filtra registros activos y selecciona columnas clave.",
        category="starter",
        requires_configuration=False,
        tags=["starter", "ETL", "local"],
        estimated_minutes=3,
        onboarding_steps=[
            "Previsualiza la plantilla para entender el orden de nodos.",
            "Crea el flujo y ejecutalo sin configurar rutas externas.",
            "Abre el preview del ultimo nodo para revisar la muestra transformada.",
        ],
        nodes=[
            NodeIn(
                node_key="read_starter_csv",
                name="Read CSV muestra",
                type=NodeType.ETL_READ_CSV,
                config={"path": str(SCORING_SAMPLE_CSV), "separator": ",", "has_header": True},
                position_x=80,
                position_y=120,
            ),
            NodeIn(
                node_key="filter_active",
                name="Filter Rows activos",
                type=NodeType.ETL_FILTER_ROWS,
                config={
                    "input_path": "{{ xcom.read_starter_csv.output_path }}",
                    "input_node_key": "read_starter_csv",
                    "filters": [{"column": "status", "op": "==", "value": "active"}],
                    "combine": "and",
                },
                position_x=360,
                position_y=120,
            ),
            NodeIn(
                node_key="select_business_columns",
                name="Select Columns negocio",
                type=NodeType.ETL_SELECT_COLUMNS,
                config={
                    "input_path": "{{ xcom.filter_active.output_path }}",
                    "input_node_key": "filter_active",
                    "columns": ["customer_id", "segment", "amount", "score", "target", "period", "status"],
                },
                position_x=640,
                position_y=120,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="read_starter_csv", target_node_key="filter_active"),
            EdgeIn(source_node_key="filter_active", target_node_key="select_business_columns"),
        ],
    ),
    WorkflowTemplateRead(
        id="etl-python-project",
        name="Procesamiento Python local",
        description="Plantilla para encadenar un proyecto Python local con un script auxiliar, sin integraciones externas.",
        category="etl",
        requires_configuration=True,
        tags=["python", "procesamiento", "local"],
        estimated_minutes=4,
        onboarding_steps=[
            "Selecciona la plantilla y revisa el preview antes de crear el flujo.",
            "Despues de crearla, configura el proyecto Python local o el script que quieras ejecutar.",
            "Usa rutas locales y variables globales si necesitas parametrizar entradas.",
        ],
        nodes=[
            NodeIn(
                node_key="python_etl",
                name="Proyecto Python",
                type=NodeType.PYTHON_PROJECT,
                config={"project_id": None, "args": "", "force_refresh": False},
                position_x=80,
                position_y=160,
            ),
            NodeIn(
                node_key="python_script",
                name="Script Python local",
                type=NodeType.PYTHON_SCRIPT,
                config={"script_path": "", "scripts": [], "args": "", "cwd": ""},
                position_x=360,
                position_y=160,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="python_etl", target_node_key="python_script"),
        ],
    ),
    WorkflowTemplateRead(
        id="etl-clean-profile",
        name="ETL: limpieza y perfilamiento listo",
        description="Demo local ejecutable: lee un CSV de scoring, filtra registros activos, perfila calidad y deja una salida Parquet administrada.",
        category="etl",
        requires_configuration=False,
        tags=["ETL", "CSV", "calidad", "demo"],
        estimated_minutes=5,
        onboarding_steps=[
            "Crea el flujo desde esta plantilla.",
            "Ejecuta sin configurar rutas: usa el CSV demo local generado por Dagflow.",
            "Previsualiza Filter Rows o Data Quality y descarga el reporte HTML.",
        ],
        nodes=[
            NodeIn(
                node_key="read_csv",
                name="Read CSV",
                type=NodeType.ETL_READ_CSV,
                config={"path": str(SCORING_SAMPLE_CSV), "separator": ",", "has_header": True},
                position_x=80,
                position_y=150,
            ),
            NodeIn(
                node_key="select_columns",
                name="Select Columns",
                type=NodeType.ETL_SELECT_COLUMNS,
                config={
                    "input_path": "{{ xcom.read_csv.output_path }}",
                    "input_node_key": "read_csv",
                    "columns": ["customer_id", "segment", "amount", "score", "target", "period", "status"],
                },
                position_x=390,
                position_y=150,
            ),
            NodeIn(
                node_key="filter_rows",
                name="Filter Rows",
                type=NodeType.ETL_FILTER_ROWS,
                config={
                    "input_path": "{{ xcom.select_columns.output_path }}",
                    "input_node_key": "select_columns",
                    "filters": [{"column": "status", "op": "==", "value": "active"}],
                    "combine": "and",
                },
                position_x=700,
                position_y=150,
            ),
            NodeIn(
                node_key="quality_profile",
                name="Data Quality",
                type=NodeType.ETL_DATA_QUALITY_PROFILE,
                config={
                    "input_path": "{{ xcom.filter_rows.output_path }}",
                    "input_node_key": "filter_rows",
                },
                position_x=1010,
                position_y=230,
            ),
            NodeIn(
                node_key="write_parquet",
                name="Write Parquet",
                type=NodeType.ETL_WRITE_PARQUET,
                config={
                    "input_path": "{{ xcom.filter_rows.output_path }}",
                    "input_node_key": "filter_rows",
                    "output_path": "",
                },
                position_x=1320,
                position_y=150,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="read_csv", target_node_key="select_columns"),
            EdgeIn(source_node_key="select_columns", target_node_key="filter_rows"),
            EdgeIn(source_node_key="filter_rows", target_node_key="quality_profile"),
            EdgeIn(source_node_key="filter_rows", target_node_key="write_parquet"),
        ],
    ),
    WorkflowTemplateRead(
        id="etl-join-compare",
        name="ETL: join y comparación listo",
        description="Demo local ejecutable: une audiencia y resultados de campaña, y compara llaves/campos comunes para revisar cobertura.",
        category="etl",
        requires_configuration=False,
        tags=["Join", "comparacion", "campañas", "demo"],
        estimated_minutes=5,
        onboarding_steps=[
            "Crea el flujo desde esta plantilla.",
            "Ejecuta sin configurar archivos: usa audiencia y resultados de campaña de muestra.",
            "Previsualiza Join y Dataset Comparison para revisar cobertura, diferencias y faltantes.",
        ],
        nodes=[
            NodeIn(
                node_key="read_left",
                name="Read CSV audiencia",
                type=NodeType.ETL_READ_CSV,
                config={"path": str(MARKETING_AUDIENCE_SAMPLE_CSV), "separator": ",", "has_header": True},
                position_x=80,
                position_y=90,
            ),
            NodeIn(
                node_key="read_right",
                name="Read CSV resultados",
                type=NodeType.ETL_READ_CSV,
                config={"path": str(MARKETING_RESULTS_SAMPLE_CSV), "separator": ",", "has_header": True},
                position_x=80,
                position_y=280,
            ),
            NodeIn(
                node_key="join_datasets",
                name="Join",
                type=NodeType.ETL_JOIN,
                config={
                    "left_path": "{{ xcom.read_left.output_path }}",
                    "left_node_key": "read_left",
                    "right_path": "{{ xcom.read_right.output_path }}",
                    "right_node_key": "read_right",
                    "left_on": ["customer_id"],
                    "right_on": ["customer_id"],
                    "how": "inner",
                    "suffix": "_right",
                },
                position_x=430,
                position_y=170,
            ),
            NodeIn(
                node_key="compare_datasets",
                name="Dataset Comparison",
                type=NodeType.ETL_DATASET_COMPARISON,
                config={
                    "left_path": "{{ xcom.read_left.output_path }}",
                    "left_node_key": "read_left",
                    "right_path": "{{ xcom.read_right.output_path }}",
                    "right_node_key": "read_right",
                    "key_map": {"customer_id": "customer_id"},
                    "column_map": {"segment": "segment", "channel": "channel", "period": "period"},
                    "numeric_tolerance": 0,
                    "ignore_case": False,
                    "trim_strings": True,
                    "null_equals_null": True,
                },
                position_x=760,
                position_y=50,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="read_left", target_node_key="join_datasets"),
            EdgeIn(source_node_key="read_right", target_node_key="join_datasets"),
            EdgeIn(source_node_key="read_left", target_node_key="compare_datasets"),
            EdgeIn(source_node_key="read_right", target_node_key="compare_datasets"),
        ],
    ),
    WorkflowTemplateRead(
        id="etl-demo-scoring",
        name="Demo ETL: scoring listo",
        description="Demo ejecutable al instante con CSV demo local: filtra periodos, agrupa por segmento, perfila calidad, calcula backtesting y abre previews.",
        category="etl",
        requires_configuration=False,
        tags=["demo", "sin config", "backtesting"],
        estimated_minutes=3,
        onboarding_steps=[
            "Crea el flujo desde esta plantilla.",
            "Presiona Ejecutar flujo sin configurar rutas.",
            "Haz clic derecho en Group By o Model Backtesting y elige Previsualizar.",
        ],
        nodes=[
            NodeIn(
                node_key="read_sample",
                name="Read CSV Sample",
                type=NodeType.ETL_READ_CSV,
                config={"path": str(BACKTESTING_SAMPLE_CSV), "separator": ",", "has_header": True},
                position_x=80,
                position_y=180,
            ),
            NodeIn(
                node_key="filter_active",
                name="Filter Active",
                type=NodeType.ETL_FILTER_ROWS,
                config={
                    "input_path": "{{ xcom.read_sample.output_path }}",
                    "input_node_key": "read_sample",
                    "filters": [{"column": "period", "op": ">=", "value": "2026-01"}],
                    "combine": "and",
                },
                position_x=390,
                position_y=180,
            ),
            NodeIn(
                node_key="profile_quality",
                name="Data Quality",
                type=NodeType.ETL_DATA_QUALITY_PROFILE,
                config={
                    "input_path": "{{ xcom.filter_active.output_path }}",
                    "input_node_key": "filter_active",
                },
                position_x=720,
                position_y=40,
            ),
            NodeIn(
                node_key="group_segment",
                name="Group By Segment",
                type=NodeType.ETL_GROUP_BY,
                config={
                    "input_path": "{{ xcom.filter_active.output_path }}",
                    "input_node_key": "filter_active",
                    "keys": ["segment"],
                    "aggregations": [
                        {"column": "", "op": "count", "alias": "rows_count"},
                        {"column": "amount", "op": "sum", "alias": "amount_sum"},
                        {"column": "score", "op": "avg", "alias": "score_avg"},
                        {"column": "target", "op": "avg", "alias": "bad_rate"},
                    ],
                },
                position_x=720,
                position_y=180,
            ),
            NodeIn(
                node_key="model_backtesting",
                name="Model Backtesting",
                type=NodeType.ETL_MODEL_BACKTESTING,
                config={
                    "input_path": "{{ xcom.filter_active.output_path }}",
                    "input_node_key": "filter_active",
                    "target_column": "target",
                    "score_column": "score",
                    "threshold": 0.5,
                    "period_column": "period",
                    "segment_column": "segment",
                },
                position_x=720,
                position_y=330,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="read_sample", target_node_key="filter_active"),
            EdgeIn(source_node_key="filter_active", target_node_key="profile_quality"),
            EdgeIn(source_node_key="filter_active", target_node_key="group_segment"),
            EdgeIn(source_node_key="filter_active", target_node_key="model_backtesting"),
        ],
    ),
    WorkflowTemplateRead(
        id="etl-scoring-onboarding",
        name="ETL: scoring y backtesting guiado",
        description=(
            "Flujo local listo para aprender el ciclo de scoring: normaliza tipos, perfila faltantes, agrupa por segmento, "
            "calcula backtesting y deja preview/export Parquet."
        ),
        category="etl",
        requires_configuration=False,
        tags=["scoring", "calidad", "backtesting", "demo"],
        estimated_minutes=5,
        onboarding_steps=[
            "Crea el flujo desde esta plantilla.",
            "Ejecuta con el CSV de backtesting incluido.",
            "Revisa Model Backtesting por periodo y segmento, y descarga el HTML del reporte.",
        ],
        nodes=[
            NodeIn(
                node_key="read_scoring",
                name="Read CSV",
                type=NodeType.ETL_READ_CSV,
                config={"path": str(BACKTESTING_SAMPLE_CSV), "separator": ",", "has_header": True},
                position_x=80,
                position_y=170,
            ),
            NodeIn(
                node_key="cast_scoring",
                name="Cast Types",
                type=NodeType.ETL_CAST_TYPES,
                config={
                    "input_path": "{{ xcom.read_scoring.output_path }}",
                    "input_node_key": "read_scoring",
                    "types": {
                        "target": "Int64",
                        "score": "Float64",
                        "period": "String",
                        "segment": "String",
                    },
                    "strict": False,
                },
                position_x=390,
                position_y=170,
            ),
            NodeIn(
                node_key="missing_values",
                name="Missing Values",
                type=NodeType.ETL_MISSING_VALUES,
                config={
                    "input_path": "{{ xcom.cast_scoring.output_path }}",
                    "input_node_key": "cast_scoring",
                },
                position_x=720,
                position_y=30,
            ),
            NodeIn(
                node_key="group_by_segment",
                name="Group By",
                type=NodeType.ETL_GROUP_BY,
                config={
                    "input_path": "{{ xcom.cast_scoring.output_path }}",
                    "input_node_key": "cast_scoring",
                    "keys": ["segment"],
                    "aggregations": [
                        {"column": "", "op": "count", "alias": "rows_count"},
                        {"column": "score", "op": "avg", "alias": "score_avg"},
                        {"column": "target", "op": "avg", "alias": "bad_rate"},
                    ],
                },
                position_x=720,
                position_y=170,
            ),
            NodeIn(
                node_key="model_backtesting",
                name="Model Backtesting",
                type=NodeType.ETL_MODEL_BACKTESTING,
                config={
                    "input_path": "{{ xcom.cast_scoring.output_path }}",
                    "input_node_key": "cast_scoring",
                    "target_column": "target",
                    "score_column": "score",
                    "threshold": 0.5,
                    "period_column": "period",
                    "segment_column": "segment",
                },
                position_x=720,
                position_y=320,
            ),
            NodeIn(
                node_key="write_parquet",
                name="Write Parquet",
                type=NodeType.ETL_WRITE_PARQUET,
                config={
                    "input_path": "{{ xcom.cast_scoring.output_path }}",
                    "input_node_key": "cast_scoring",
                    "output_path": "",
                },
                position_x=1050,
                position_y=320,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="read_scoring", target_node_key="cast_scoring"),
            EdgeIn(source_node_key="cast_scoring", target_node_key="missing_values"),
            EdgeIn(source_node_key="cast_scoring", target_node_key="group_by_segment"),
            EdgeIn(source_node_key="cast_scoring", target_node_key="model_backtesting"),
            EdgeIn(source_node_key="cast_scoring", target_node_key="write_parquet"),
        ],
    ),
    WorkflowTemplateRead(
        id="etl-industry-risk-monitoring",
        name="Riesgo: monitoreo de scoring listo",
        description="Flujo local ejecutable para validar portafolios de riesgo: tipos, faltantes, backtesting y bad rate por segmento.",
        category="etl",
        requires_configuration=False,
        tags=["riesgo", "scoring", "backtesting", "demo"],
        estimated_minutes=5,
        onboarding_steps=[
            "Crea el flujo desde esta plantilla.",
            "Ejecuta con el CSV de riesgo incluido.",
            "Valida AUC, KS, lift, bad rate por segmento y descarga el HTML de backtesting.",
        ],
        nodes=[
            NodeIn(
                node_key="read_risk_csv",
                name="Read CSV cartera riesgo",
                type=NodeType.ETL_READ_CSV,
                config={"path": str(BACKTESTING_SAMPLE_CSV), "separator": ",", "has_header": True},
                position_x=80,
                position_y=180,
            ),
            NodeIn(
                node_key="cast_risk_types",
                name="Cast Types scoring",
                type=NodeType.ETL_CAST_TYPES,
                config={
                    "input_path": "{{ xcom.read_risk_csv.output_path }}",
                    "input_node_key": "read_risk_csv",
                    "types": {
                        "customer_id": "String",
                        "score": "Float64",
                        "target": "Int64",
                        "period": "String",
                        "segment": "String",
                    },
                    "strict": False,
                },
                position_x=380,
                position_y=180,
            ),
            NodeIn(
                node_key="risk_missing_values",
                name="Missing Values",
                type=NodeType.ETL_MISSING_VALUES,
                config={
                    "input_path": "{{ xcom.cast_risk_types.output_path }}",
                    "input_node_key": "cast_risk_types",
                },
                position_x=700,
                position_y=60,
            ),
            NodeIn(
                node_key="risk_backtesting",
                name="Model Backtesting",
                type=NodeType.ETL_MODEL_BACKTESTING,
                config={
                    "input_path": "{{ xcom.cast_risk_types.output_path }}",
                    "input_node_key": "cast_risk_types",
                    "target_column": "target",
                    "score_column": "score",
                    "threshold": 0.5,
                    "period_column": "period",
                    "segment_column": "segment",
                },
                position_x=700,
                position_y=180,
            ),
            NodeIn(
                node_key="risk_bad_rate_segment",
                name="Group By segmento",
                type=NodeType.ETL_GROUP_BY,
                config={
                    "input_path": "{{ xcom.cast_risk_types.output_path }}",
                    "input_node_key": "cast_risk_types",
                    "keys": ["segment"],
                    "aggregations": [
                        {"column": "", "op": "count", "alias": "rows_count"},
                        {"column": "target", "op": "avg", "alias": "bad_rate"},
                        {"column": "score", "op": "avg", "alias": "score_avg"},
                    ],
                },
                position_x=700,
                position_y=320,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="read_risk_csv", target_node_key="cast_risk_types"),
            EdgeIn(source_node_key="cast_risk_types", target_node_key="risk_missing_values"),
            EdgeIn(source_node_key="cast_risk_types", target_node_key="risk_backtesting"),
            EdgeIn(source_node_key="cast_risk_types", target_node_key="risk_bad_rate_segment"),
        ],
    ),
    WorkflowTemplateRead(
        id="etl-industry-cartera-aging",
        name="Cartera: mora por segmento listo",
        description="Demo local ejecutable para cartera: filtra saldo positivo, revisa duplicados y resume balance/dias de mora por segmento.",
        category="etl",
        requires_configuration=False,
        tags=["cartera", "mora", "cobranza", "demo"],
        estimated_minutes=5,
        onboarding_steps=[
            "Crea el flujo desde esta plantilla.",
            "Ejecuta con el CSV de cartera/riesgo incluido.",
            "Previsualiza Duplicate Analysis y Group By para leer mora y exposición por segmento.",
        ],
        nodes=[
            NodeIn(
                node_key="read_portfolio_csv",
                name="Read CSV cartera",
                type=NodeType.ETL_READ_CSV,
                config={"path": str(BACKTESTING_SAMPLE_CSV), "separator": ",", "has_header": True},
                position_x=80,
                position_y=180,
            ),
            NodeIn(
                node_key="filter_positive_balance",
                name="Filter saldo positivo",
                type=NodeType.ETL_FILTER_ROWS,
                config={
                    "input_path": "{{ xcom.read_portfolio_csv.output_path }}",
                    "input_node_key": "read_portfolio_csv",
                    "filters": [{"column": "balance", "op": ">", "value": "0"}],
                    "combine": "and",
                },
                position_x=390,
                position_y=180,
            ),
            NodeIn(
                node_key="portfolio_duplicates",
                name="Duplicate Analysis",
                type=NodeType.ETL_DUPLICATE_ANALYSIS,
                config={
                    "input_path": "{{ xcom.filter_positive_balance.output_path }}",
                    "input_node_key": "filter_positive_balance",
                    "subset": ["customer_id"],
                },
                position_x=720,
                position_y=60,
            ),
            NodeIn(
                node_key="portfolio_aging_group",
                name="Group By mora",
                type=NodeType.ETL_GROUP_BY,
                config={
                    "input_path": "{{ xcom.filter_positive_balance.output_path }}",
                    "input_node_key": "filter_positive_balance",
                    "keys": ["segment"],
                    "aggregations": [
                        {"column": "", "op": "count", "alias": "customers"},
                        {"column": "balance", "op": "sum", "alias": "balance_sum"},
                        {"column": "days_past_due", "op": "avg", "alias": "dpd_avg"},
                    ],
                },
                position_x=720,
                position_y=180,
            ),
            NodeIn(
                node_key="write_portfolio_parquet",
                name="Write Parquet",
                type=NodeType.ETL_WRITE_PARQUET,
                config={
                    "input_path": "{{ xcom.portfolio_aging_group.output_path }}",
                    "input_node_key": "portfolio_aging_group",
                    "output_path": "",
                },
                position_x=1040,
                position_y=180,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="read_portfolio_csv", target_node_key="filter_positive_balance"),
            EdgeIn(source_node_key="filter_positive_balance", target_node_key="portfolio_duplicates"),
            EdgeIn(source_node_key="filter_positive_balance", target_node_key="portfolio_aging_group"),
            EdgeIn(source_node_key="portfolio_aging_group", target_node_key="write_portfolio_parquet"),
        ],
    ),
    WorkflowTemplateRead(
        id="etl-industry-operations-sla",
        name="Operaciones: actividad por periodo lista",
        description="Demo local ejecutable para operaciones: mide calidad de campos clave y resume volumen/monto por segmento, periodo y estado.",
        category="etl",
        requires_configuration=False,
        tags=["operaciones", "actividad", "calidad", "demo"],
        estimated_minutes=5,
        onboarding_steps=[
            "Crea el flujo desde esta plantilla.",
            "Ejecuta con el CSV operativo incluido.",
            "Usa Missing Values y Group By para revisar cobertura, volumen y estado por periodo.",
        ],
        nodes=[
            NodeIn(
                node_key="read_ops_csv",
                name="Read CSV operaciones",
                type=NodeType.ETL_READ_CSV,
                config={"path": str(SCORING_SAMPLE_CSV), "separator": ",", "has_header": True},
                position_x=80,
                position_y=170,
            ),
            NodeIn(
                node_key="cast_ops_types",
                name="Cast Types SLA",
                type=NodeType.ETL_CAST_TYPES,
                config={
                    "input_path": "{{ xcom.read_ops_csv.output_path }}",
                    "input_node_key": "read_ops_csv",
                    "types": {
                        "customer_id": "String",
                        "segment": "String",
                        "period": "String",
                        "status": "String",
                        "amount": "Float64",
                        "score": "Float64",
                        "target": "Int64",
                    },
                    "strict": False,
                },
                position_x=390,
                position_y=170,
            ),
            NodeIn(
                node_key="ops_missing_values",
                name="Missing Values",
                type=NodeType.ETL_MISSING_VALUES,
                config={
                    "input_path": "{{ xcom.cast_ops_types.output_path }}",
                    "input_node_key": "cast_ops_types",
                },
                position_x=710,
                position_y=50,
            ),
            NodeIn(
                node_key="ops_sla_group",
                name="Group By actividad",
                type=NodeType.ETL_GROUP_BY,
                config={
                    "input_path": "{{ xcom.cast_ops_types.output_path }}",
                    "input_node_key": "cast_ops_types",
                    "keys": ["segment", "period", "status"],
                    "aggregations": [
                        {"column": "", "op": "count", "alias": "records"},
                        {"column": "amount", "op": "sum", "alias": "amount_sum"},
                        {"column": "score", "op": "avg", "alias": "score_avg"},
                        {"column": "target", "op": "avg", "alias": "target_rate"},
                    ],
                },
                position_x=710,
                position_y=170,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="read_ops_csv", target_node_key="cast_ops_types"),
            EdgeIn(source_node_key="cast_ops_types", target_node_key="ops_missing_values"),
            EdgeIn(source_node_key="cast_ops_types", target_node_key="ops_sla_group"),
        ],
    ),
    WorkflowTemplateRead(
        id="etl-industry-marketing-campaign",
        name="Marketing: campañas y conversión lista",
        description="Demo local ejecutable: une audiencia con resultados de campaña y calcula conversión e ingreso por canal.",
        category="etl",
        requires_configuration=False,
        tags=["marketing", "conversion", "join", "demo"],
        estimated_minutes=5,
        onboarding_steps=[
            "Crea el flujo desde esta plantilla.",
            "Ejecuta con los CSV de audiencia y resultados incluidos.",
            "Previsualiza Join y Group By para revisar conversión, ingreso y cobertura por canal.",
        ],
        nodes=[
            NodeIn(
                node_key="read_audience",
                name="Read CSV audiencia",
                type=NodeType.ETL_READ_CSV,
                config={"path": str(MARKETING_AUDIENCE_SAMPLE_CSV), "separator": ",", "has_header": True},
                position_x=80,
                position_y=80,
            ),
            NodeIn(
                node_key="read_campaign_results",
                name="Read CSV resultados",
                type=NodeType.ETL_READ_CSV,
                config={"path": str(MARKETING_RESULTS_SAMPLE_CSV), "separator": ",", "has_header": True},
                position_x=80,
                position_y=270,
            ),
            NodeIn(
                node_key="join_campaign",
                name="Join campaña",
                type=NodeType.ETL_JOIN,
                config={
                    "left_path": "{{ xcom.read_audience.output_path }}",
                    "left_node_key": "read_audience",
                    "right_path": "{{ xcom.read_campaign_results.output_path }}",
                    "right_node_key": "read_campaign_results",
                    "left_on": ["customer_id"],
                    "right_on": ["customer_id"],
                    "how": "left",
                    "suffix": "_result",
                },
                position_x=430,
                position_y=170,
            ),
            NodeIn(
                node_key="marketing_group",
                name="Group By canal",
                type=NodeType.ETL_GROUP_BY,
                config={
                    "input_path": "{{ xcom.join_campaign.output_path }}",
                    "input_node_key": "join_campaign",
                    "keys": ["channel"],
                    "aggregations": [
                        {"column": "", "op": "count", "alias": "contacts"},
                        {"column": "converted", "op": "avg", "alias": "conversion_rate"},
                        {"column": "revenue", "op": "sum", "alias": "revenue_sum"},
                    ],
                },
                position_x=760,
                position_y=170,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="read_audience", target_node_key="join_campaign"),
            EdgeIn(source_node_key="read_campaign_results", target_node_key="join_campaign"),
            EdgeIn(source_node_key="join_campaign", target_node_key="marketing_group"),
        ],
    ),
    WorkflowTemplateRead(
        id="etl-industry-quality-gate",
        name="Calidad: data quality gate listo",
        description="Demo local ejecutable: perfila calidad, faltantes, duplicados y compara observado contra esperado con llave de cliente.",
        category="etl",
        requires_configuration=False,
        tags=["calidad", "comparacion", "perfilamiento", "demo"],
        estimated_minutes=6,
        onboarding_steps=[
            "Crea el flujo desde esta plantilla.",
            "Ejecuta con los CSV observado y esperado incluidos.",
            "Descarga los HTML de calidad/faltantes/duplicados y revisa Dataset Comparison antes de liberar la data.",
        ],
        nodes=[
            NodeIn(
                node_key="read_observed",
                name="Read CSV observado",
                type=NodeType.ETL_READ_CSV,
                config={"path": str(SCORING_SAMPLE_CSV), "separator": ",", "has_header": True},
                position_x=80,
                position_y=90,
            ),
            NodeIn(
                node_key="read_expected",
                name="Read CSV esperado",
                type=NodeType.ETL_READ_CSV,
                config={"path": str(QUALITY_EXPECTED_SAMPLE_CSV), "separator": ",", "has_header": True},
                position_x=80,
                position_y=300,
            ),
            NodeIn(
                node_key="quality_profile_gate",
                name="Data Quality",
                type=NodeType.ETL_DATA_QUALITY_PROFILE,
                config={
                    "input_path": "{{ xcom.read_observed.output_path }}",
                    "input_node_key": "read_observed",
                },
                position_x=410,
                position_y=40,
            ),
            NodeIn(
                node_key="missing_gate",
                name="Missing Values",
                type=NodeType.ETL_MISSING_VALUES,
                config={
                    "input_path": "{{ xcom.read_observed.output_path }}",
                    "input_node_key": "read_observed",
                },
                position_x=410,
                position_y=170,
            ),
            NodeIn(
                node_key="duplicates_gate",
                name="Duplicate Analysis",
                type=NodeType.ETL_DUPLICATE_ANALYSIS,
                config={
                    "input_path": "{{ xcom.read_observed.output_path }}",
                    "input_node_key": "read_observed",
                    "subset": [],
                },
                position_x=410,
                position_y=300,
            ),
            NodeIn(
                node_key="compare_quality_gate",
                name="Dataset Comparison",
                type=NodeType.ETL_DATASET_COMPARISON,
                config={
                    "left_path": "{{ xcom.read_observed.output_path }}",
                    "left_node_key": "read_observed",
                    "right_path": "{{ xcom.read_expected.output_path }}",
                    "right_node_key": "read_expected",
                    "key_map": {"customer_id": "customer_id"},
                    "column_map": {
                        "segment": "segment",
                        "amount": "amount",
                        "score": "score",
                        "target": "target",
                        "period": "period",
                        "status": "status",
                    },
                    "numeric_tolerance": 0,
                    "ignore_case": False,
                    "trim_strings": True,
                    "null_equals_null": True,
                },
                position_x=750,
                position_y=170,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="read_observed", target_node_key="quality_profile_gate"),
            EdgeIn(source_node_key="read_observed", target_node_key="missing_gate"),
            EdgeIn(source_node_key="read_observed", target_node_key="duplicates_gate"),
            EdgeIn(source_node_key="read_observed", target_node_key="compare_quality_gate"),
            EdgeIn(source_node_key="read_expected", target_node_key="compare_quality_gate"),
        ],
    ),
    WorkflowTemplateRead(
        id="etl-production-model-scoring",
        name="Scoring productivo con validación",
        description="Patrón productivo: prepara variables, valida artefacto de modelo, califica por lotes y revisa backtesting/calidad del resultado.",
        category="etl",
        requires_configuration=True,
        tags=["scoring", "modelo", "validacion", "produccion"],
        estimated_minutes=8,
        onboarding_steps=[
            "Configura Model Scoring con tu .pkl/.joblib y presiona Validar modelo antes de ejecutar.",
            "Confirma columnas esperadas, versión sklearn, bucket opcional y tamaño de lote.",
            "Ejecuta y revisa Backtesting/Data Quality sobre la salida calificada.",
        ],
        nodes=[
            NodeIn(
                node_key="read_scoring_input",
                name="Read CSV",
                type=NodeType.ETL_READ_CSV,
                config={"path": str(BACKTESTING_SAMPLE_CSV), "separator": ",", "has_header": True},
                position_x=80,
                position_y=170,
            ),
            NodeIn(
                node_key="cast_scoring_input",
                name="Cast Types",
                type=NodeType.ETL_CAST_TYPES,
                config={
                    "input_path": "{{ xcom.read_scoring_input.output_path }}",
                    "input_node_key": "read_scoring_input",
                    "types": {"amount": "Float64", "risk": "Float64", "target": "Int64", "period": "String", "segment": "String"},
                    "strict": False,
                },
                position_x=380,
                position_y=170,
            ),
            NodeIn(
                node_key="score_model",
                name="Model Scoring",
                type=NodeType.ETL_MODEL_SCORING,
                config={
                    "input_path": "{{ xcom.cast_scoring_input.output_path }}",
                    "input_node_key": "cast_scoring_input",
                    "model_path": "",
                    "model_format": "auto",
                    "feature_source": "auto",
                    "prediction_column": "prediction",
                    "proba_column": "score_model",
                    "bucket_column": "segment",
                    "batch_size": 1000000,
                    "sklearn_version_policy": "warn",
                    "append_input": True,
                },
                position_x=690,
                position_y=170,
            ),
            NodeIn(
                node_key="scoring_quality",
                name="Data Quality",
                type=NodeType.ETL_DATA_QUALITY_PROFILE,
                config={
                    "input_path": "{{ xcom.score_model.output_path }}",
                    "input_node_key": "score_model",
                },
                position_x=1000,
                position_y=60,
            ),
            NodeIn(
                node_key="scoring_backtesting",
                name="Model Backtesting",
                type=NodeType.ETL_MODEL_BACKTESTING,
                config={
                    "input_path": "{{ xcom.score_model.output_path }}",
                    "input_node_key": "score_model",
                    "target_column": "target",
                    "score_column": "score_model",
                    "threshold": 0.5,
                    "period_column": "period",
                    "segment_column": "segment",
                },
                position_x=1000,
                position_y=250,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="read_scoring_input", target_node_key="cast_scoring_input"),
            EdgeIn(source_node_key="cast_scoring_input", target_node_key="score_model"),
            EdgeIn(source_node_key="score_model", target_node_key="scoring_quality"),
            EdgeIn(source_node_key="score_model", target_node_key="scoring_backtesting"),
        ],
    ),
    WorkflowTemplateRead(
        id="etl-monthly-psi-monitoring",
        name="Monitoreo PSI mensual",
        description="Monitoreo local ejecutable: compara estabilidad de variables entre periodos y abre un reporte PSI descargable.",
        category="monitoring",
        requires_configuration=False,
        tags=["PSI", "monitoreo", "mensual", "drift"],
        estimated_minutes=6,
        onboarding_steps=[
            "Crea el flujo y ejecútalo con el dataset de scoring incluido.",
            "Abre el preview de PSI y selecciona una variable para entender su deriva.",
            "Descarga el reporte HTML de PSI para compartirlo.",
        ],
        nodes=[
            NodeIn(
                node_key="read_psi_dataset",
                name="Read CSV",
                type=NodeType.ETL_READ_CSV,
                config={"path": str(BACKTESTING_SAMPLE_CSV), "separator": ",", "has_header": True},
                position_x=80,
                position_y=160,
            ),
            NodeIn(
                node_key="cast_psi_dataset",
                name="Cast Types",
                type=NodeType.ETL_CAST_TYPES,
                config={
                    "input_path": "{{ xcom.read_psi_dataset.output_path }}",
                    "input_node_key": "read_psi_dataset",
                    "types": {"period": "String", "amount": "Float64", "score": "Float64", "target": "Int64"},
                    "strict": False,
                },
                position_x=380,
                position_y=160,
            ),
            NodeIn(
                node_key="monthly_psi",
                name="PSI",
                type=NodeType.ETL_PSI,
                config={
                    "input_path": "{{ xcom.cast_psi_dataset.output_path }}",
                    "input_node_key": "cast_psi_dataset",
                    "date_column": "period",
                    "columns": ["score", "amount", "target", "segment"],
                    "expected_period": "",
                    "actual_period": "",
                },
                position_x=690,
                position_y=160,
            ),
            NodeIn(
                node_key="psi_quality_context",
                name="Data Quality",
                type=NodeType.ETL_DATA_QUALITY_PROFILE,
                config={
                    "input_path": "{{ xcom.cast_psi_dataset.output_path }}",
                    "input_node_key": "cast_psi_dataset",
                },
                position_x=690,
                position_y=315,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="read_psi_dataset", target_node_key="cast_psi_dataset"),
            EdgeIn(source_node_key="cast_psi_dataset", target_node_key="monthly_psi"),
            EdgeIn(source_node_key="cast_psi_dataset", target_node_key="psi_quality_context"),
        ],
    ),
    WorkflowTemplateRead(
        id="etl-data-quality-observability",
        name="Calidad de datos integral",
        description="Perfilamiento integral: tipos, faltantes, duplicados, comparación contra esperado y salida administrada.",
        category="etl",
        requires_configuration=False,
        tags=["calidad", "observabilidad", "duplicados", "comparacion"],
        estimated_minutes=7,
        onboarding_steps=[
            "Ejecuta la plantilla con datos incluidos.",
            "Revisa Missing Values, Duplicate Analysis y Dataset Comparison.",
            "Usa los reportes HTML como checklist antes de publicar un dataset.",
        ],
        nodes=[
            NodeIn(
                node_key="read_quality_observed",
                name="Read CSV",
                type=NodeType.ETL_READ_CSV,
                config={"path": str(SCORING_SAMPLE_CSV), "separator": ",", "has_header": True},
                position_x=80,
                position_y=120,
            ),
            NodeIn(
                node_key="read_quality_expected",
                name="Read CSV",
                type=NodeType.ETL_READ_CSV,
                config={"path": str(QUALITY_EXPECTED_SAMPLE_CSV), "separator": ",", "has_header": True},
                position_x=80,
                position_y=315,
            ),
            NodeIn(
                node_key="cast_quality_observed",
                name="Cast Types",
                type=NodeType.ETL_CAST_TYPES,
                config={
                    "input_path": "{{ xcom.read_quality_observed.output_path }}",
                    "input_node_key": "read_quality_observed",
                    "types": {"amount": "Float64", "score": "Float64", "target": "Int64", "period": "String"},
                    "strict": False,
                },
                position_x=380,
                position_y=120,
            ),
            NodeIn(
                node_key="profile_quality_integral",
                name="Data Quality",
                type=NodeType.ETL_DATA_QUALITY_PROFILE,
                config={"input_path": "{{ xcom.cast_quality_observed.output_path }}", "input_node_key": "cast_quality_observed"},
                position_x=690,
                position_y=40,
            ),
            NodeIn(
                node_key="missing_quality_integral",
                name="Missing Values",
                type=NodeType.ETL_MISSING_VALUES,
                config={"input_path": "{{ xcom.cast_quality_observed.output_path }}", "input_node_key": "cast_quality_observed"},
                position_x=690,
                position_y=180,
            ),
            NodeIn(
                node_key="duplicates_quality_integral",
                name="Duplicate Analysis",
                type=NodeType.ETL_DUPLICATE_ANALYSIS,
                config={"input_path": "{{ xcom.cast_quality_observed.output_path }}", "input_node_key": "cast_quality_observed", "subset": ["customer_id"]},
                position_x=690,
                position_y=320,
            ),
            NodeIn(
                node_key="compare_quality_integral",
                name="Dataset Comparison",
                type=NodeType.ETL_DATASET_COMPARISON,
                config={
                    "left_path": "{{ xcom.cast_quality_observed.output_path }}",
                    "left_node_key": "cast_quality_observed",
                    "right_path": "{{ xcom.read_quality_expected.output_path }}",
                    "right_node_key": "read_quality_expected",
                    "key_map": {"customer_id": "customer_id"},
                    "column_map": {"segment": "segment", "amount": "amount", "score": "score", "period": "period", "status": "status"},
                    "trim_strings": True,
                    "null_equals_null": True,
                },
                position_x=1010,
                position_y=180,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="read_quality_observed", target_node_key="cast_quality_observed"),
            EdgeIn(source_node_key="cast_quality_observed", target_node_key="profile_quality_integral"),
            EdgeIn(source_node_key="cast_quality_observed", target_node_key="missing_quality_integral"),
            EdgeIn(source_node_key="cast_quality_observed", target_node_key="duplicates_quality_integral"),
            EdgeIn(source_node_key="cast_quality_observed", target_node_key="compare_quality_integral"),
            EdgeIn(source_node_key="read_quality_expected", target_node_key="compare_quality_integral"),
        ],
    ),
    WorkflowTemplateRead(
        id="etl-loop-by-bucket",
        name="Loop por bucket de dataset",
        description="Patrón tipo KNIME: toma buckets desde una columna, ejecuta un bloque por cada valor y resume al cerrar el loop.",
        category="etl",
        requires_configuration=False,
        tags=["loop", "bucket", "segmento", "etl"],
        estimated_minutes=7,
        onboarding_steps=[
            "Ejecuta Read CSV para que Loop Start detecte columnas.",
            "Abre Loop Start y confirma la columna segment como bucket.",
            "Usa ***loop.item dentro del bloque para filtrar cada vuelta.",
        ],
        nodes=[
            NodeIn(
                node_key="read_bucket_source",
                name="Read CSV",
                type=NodeType.ETL_READ_CSV,
                config={"path": str(SCORING_SAMPLE_CSV), "separator": ",", "has_header": True},
                position_x=80,
                position_y=170,
            ),
            NodeIn(
                node_key="bucket_loop_start",
                name="Loop Start",
                type=NodeType.LOOP_START,
                config={
                    "iteration_mode": "dataset_column",
                    "input_node_key": "read_bucket_source",
                    "dataset_node_key": "read_bucket_source",
                    "iteration_column": "segment",
                    "dataset_unique_values": True,
                    "dataset_drop_nulls": True,
                    "max_iterations": 500,
                    "fail_fast": True,
                },
                position_x=380,
                position_y=170,
            ),
            NodeIn(
                node_key="filter_current_bucket",
                name="Filter Rows",
                type=NodeType.ETL_FILTER_ROWS,
                config={
                    "input_path": "{{ xcom.read_bucket_source.output_path }}",
                    "input_node_key": "read_bucket_source",
                    "filters": [{"column": "segment", "op": "==", "value": "***loop.item"}],
                    "combine": "and",
                },
                position_x=690,
                position_y=170,
            ),
            NodeIn(
                node_key="bucket_summary",
                name="Group By",
                type=NodeType.ETL_GROUP_BY,
                config={
                    "input_path": "{{ xcom.filter_current_bucket.output_path }}",
                    "input_node_key": "filter_current_bucket",
                    "keys": ["segment"],
                    "aggregations": [
                        {"column": "", "op": "count", "alias": "rows_count"},
                        {"column": "amount", "op": "sum", "alias": "amount_sum"},
                        {"column": "score", "op": "avg", "alias": "score_avg"},
                    ],
                },
                position_x=1000,
                position_y=170,
            ),
            NodeIn(
                node_key="bucket_loop_end",
                name="Loop End",
                type=NodeType.LOOP_END,
                config={"loop_start_node_key": "bucket_loop_start"},
                position_x=1310,
                position_y=170,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="read_bucket_source", target_node_key="bucket_loop_start"),
            EdgeIn(source_node_key="bucket_loop_start", target_node_key="filter_current_bucket"),
            EdgeIn(source_node_key="filter_current_bucket", target_node_key="bucket_summary"),
            EdgeIn(source_node_key="bucket_summary", target_node_key="bucket_loop_end"),
        ],
    ),
    WorkflowTemplateRead(
        id="lz-etl-report-pipeline",
        name="Query LZ → ETL → reporte",
        description="Patrón de consulta gobernada: Query LZ produce cache, ETL limpia columnas y genera un reporte de calidad.",
        category="etl",
        requires_configuration=True,
        tags=["Query LZ", "ETL", "reporte", "Impala"],
        estimated_minutes=8,
        onboarding_steps=[
            "Configura la conexión Impala ODBC en Query LZ.",
            "Usa el constructor SQL para seleccionar columnas y filtrar particiones.",
            "Ejecuta y revisa el reporte Data Quality antes de exportar.",
        ],
        nodes=[
            NodeIn(
                node_key="query_lz_source",
                name="Query LZ",
                type=NodeType.QUERY_LZ,
                config={
                    "connection_id": None,
                    "sql": "select customer_id, segment, amount, score, target, period, status\nfrom zona.tabla_scoring\nwhere periodo = '$añomes'",
                    "request_timeout_seconds": 120,
                },
                position_x=80,
                position_y=170,
            ),
            NodeIn(
                node_key="cast_lz_dataset",
                name="Cast Types",
                type=NodeType.ETL_CAST_TYPES,
                config={
                    "input_path": "{{ xcom.query_lz_source.output_path }}",
                    "input_node_key": "query_lz_source",
                    "types": {"amount": "Float64", "score": "Float64", "target": "Int64", "period": "String"},
                    "strict": False,
                },
                position_x=390,
                position_y=170,
            ),
            NodeIn(
                node_key="filter_lz_ready",
                name="Filter Rows",
                type=NodeType.ETL_FILTER_ROWS,
                config={
                    "input_path": "{{ xcom.cast_lz_dataset.output_path }}",
                    "input_node_key": "cast_lz_dataset",
                    "filters": [{"column": "status", "op": "==", "value": "active"}],
                    "combine": "and",
                },
                position_x=700,
                position_y=170,
            ),
            NodeIn(
                node_key="quality_lz_report",
                name="Data Quality",
                type=NodeType.ETL_DATA_QUALITY_PROFILE,
                config={"input_path": "{{ xcom.filter_lz_ready.output_path }}", "input_node_key": "filter_lz_ready"},
                position_x=1010,
                position_y=85,
            ),
            NodeIn(
                node_key="write_lz_parquet",
                name="Write Parquet",
                type=NodeType.ETL_WRITE_PARQUET,
                config={"input_path": "{{ xcom.filter_lz_ready.output_path }}", "input_node_key": "filter_lz_ready", "output_path": ""},
                position_x=1010,
                position_y=255,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="query_lz_source", target_node_key="cast_lz_dataset"),
            EdgeIn(source_node_key="cast_lz_dataset", target_node_key="filter_lz_ready"),
            EdgeIn(source_node_key="filter_lz_ready", target_node_key="quality_lz_report"),
            EdgeIn(source_node_key="filter_lz_ready", target_node_key="write_lz_parquet"),
        ],
    ),
    WorkflowTemplateRead(
        id="resilient-monitor",
        name="Monitoreo ETL: calidad local",
        description="Monitorea una muestra local con perfil de calidad y valores faltantes para revisar alertas de datos.",
        category="monitoring",
        requires_configuration=False,
        tags=["monitoreo", "calidad", "ETL", "local"],
        estimated_minutes=4,
        onboarding_steps=[
            "Revisa el preview para ver los nodos de monitoreo.",
            "Crea el flujo y ejecutalo con el CSV demo local generado por Dagflow.",
            "Abre los reportes de Data Quality y Missing Values para revisar alertas.",
        ],
        nodes=[
            NodeIn(
                node_key="read_monitor_csv",
                name="Read CSV monitoreo",
                type=NodeType.ETL_READ_CSV,
                config={"path": str(SCORING_SAMPLE_CSV), "separator": ",", "has_header": True},
                position_x=80,
                position_y=160,
            ),
            NodeIn(
                node_key="quality_monitor",
                name="Data Quality",
                type=NodeType.ETL_DATA_QUALITY_PROFILE,
                config={
                    "input_path": "{{ xcom.read_monitor_csv.output_path }}",
                    "input_node_key": "read_monitor_csv",
                },
                position_x=380,
                position_y=90,
            ),
            NodeIn(
                node_key="missing_monitor",
                name="Missing Values",
                type=NodeType.ETL_MISSING_VALUES,
                config={
                    "input_path": "{{ xcom.read_monitor_csv.output_path }}",
                    "input_node_key": "read_monitor_csv",
                },
                position_x=380,
                position_y=230,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="read_monitor_csv", target_node_key="quality_monitor"),
            EdgeIn(source_node_key="read_monitor_csv", target_node_key="missing_monitor"),
        ],
    ),
    WorkflowTemplateRead(
        id="impala-sensor-cdp-email",
        name="Sensor + CDP Job + alertas",
        description="Espera una condición en Impala, ejecuta un job de Cloudera AI y notifica éxito o fallo por correo.",
        category="etl",
        requires_configuration=True,
        nodes=[
            NodeIn(
                node_key="wait_for_ingestion",
                name="Sensor de ingestión",
                type=NodeType.SENSOR,
                config={
                    "sensor_type": "query_lz_ingestion",
                    "ingestion_mode": "parameters",
                    "connection_id": None,
                    "source_sql": "select distinct fecha_ingestion from zona.tabla_fuente",
                    "target_sql": "",
                    "expected_dates": "$fechahoy",
                    "poke_interval_seconds": 300,
                    "sensor_timeout_minutes": 60,
                    "request_timeout_seconds": 30,
                },
                position_x=80,
                position_y=170,
            ),
            NodeIn(
                node_key="run_cdp_job",
                name="Ejecutar job CDP",
                type=NodeType.RUN_CDP_JOB,
                config={
                    "api_mode": "v2",
                    "cml_host": "",
                    "api_key_secret_id": None,
                    "project_id": "",
                    "project_name": "",
                    "job_id": "",
                    "job_name": "",
                    "wait_for_completion": True,
                    "poll_interval_seconds": 15,
                    "request_timeout_seconds": 60,
                },
                position_x=390,
                position_y=170,
            ),
            NodeIn(
                node_key="email_success",
                name="Email éxito",
                type=NodeType.SEND_EMAIL,
                config={
                    "to": "",
                    "subject": "Dagflow: job CDP finalizado correctamente",
                    "body": "El flujo terminó correctamente. Revisa la ejecución en Dagflow para ver el detalle.",
                },
                position_x=710,
                position_y=80,
            ),
            NodeIn(
                node_key="email_failure",
                name="Email fallo",
                type=NodeType.SEND_EMAIL,
                config={
                    "to": "",
                    "subject": "Dagflow: job CDP falló",
                    "body": "El flujo falló. Revisa la ejecución en Dagflow para ver logs y causa raíz.",
                },
                position_x=710,
                position_y=260,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="wait_for_ingestion", target_node_key="run_cdp_job", condition="on_success"),
            EdgeIn(source_node_key="run_cdp_job", target_node_key="email_success", condition="on_success"),
            EdgeIn(source_node_key="run_cdp_job", target_node_key="email_failure", condition="on_failure"),
        ],
    ),
    WorkflowTemplateRead(
        id="lz-quality-gate-email",
        name="Quality gate LZ con alertas",
        description="Consulta una métrica en Impala, evalúa una condición y envía alertas separadas para éxito o fallo.",
        category="etl",
        requires_configuration=True,
        nodes=[
            NodeIn(
                node_key="read_lz_metric",
                name="Leer métrica LZ",
                type=NodeType.QUERY_LZ,
                config={
                    "connection_id": None,
                    "sql": (
                        "select count(*) as registros\n"
                        "from zona.tabla_control\n"
                        "where fecha_proceso = '$fechahoy'"
                    ),
                    "request_timeout_seconds": 60,
                },
                position_x=80,
                position_y=160,
            ),
            NodeIn(
                node_key="business_gate",
                name="Validar regla",
                type=NodeType.BRANCH,
                config={
                    "expression": "true",
                    "notes": "Ajusta esta expresión con la regla de negocio esperada.",
                },
                position_x=390,
                position_y=160,
            ),
            NodeIn(
                node_key="gate_success",
                name="Aviso OK",
                type=NodeType.SEND_EMAIL,
                config={
                    "to": "",
                    "subject": "Dagflow: validación LZ exitosa",
                    "body": "La validación de calidad terminó correctamente.",
                },
                position_x=700,
                position_y=80,
            ),
            NodeIn(
                node_key="gate_failure",
                name="Aviso fallo",
                type=NodeType.SEND_EMAIL,
                config={
                    "to": "",
                    "subject": "Dagflow: validación LZ no cumplida",
                    "body": "La condición de calidad no se cumplió. Revisa logs y datos de entrada.",
                },
                position_x=700,
                position_y=250,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="read_lz_metric", target_node_key="business_gate", condition="on_success"),
            EdgeIn(source_node_key="read_lz_metric", target_node_key="gate_failure", condition="on_failure", label="consulta falló"),
            EdgeIn(source_node_key="business_gate", target_node_key="gate_success", condition="on_success", label="true"),
            EdgeIn(source_node_key="business_gate", target_node_key="gate_failure", condition="on_failure", label="false"),
        ],
    ),
    WorkflowTemplateRead(
        id="harbor-onprem-cdp-validation",
        name="Harbor OnPremise → CDP validado",
        description="Transporta datos con Harbor, valida la tabla destino y notifica el resultado operativo.",
        category="etl",
        requires_configuration=True,
        nodes=[
            NodeIn(
                node_key="move_to_cdp",
                name="Mover datos a CDP",
                type=NodeType.HARBOR,
                config={
                    "operation": "migrate_to_cdp",
                    "source_connection_id": None,
                    "target_connection_id": None,
                    "source_table": "",
                    "target_table": "",
                    "process_zone": "",
                    "target_process_zone": "",
                    "file_format": "parquet",
                },
                position_x=90,
                position_y=170,
            ),
            NodeIn(
                node_key="validate_target",
                name="Validar destino",
                type=NodeType.QUERY_LZ,
                config={
                    "connection_id": None,
                    "sql": "select count(*) as registros from zona.tabla_destino",
                    "request_timeout_seconds": 60,
                },
                position_x=410,
                position_y=170,
            ),
            NodeIn(
                node_key="notify_harbor_ok",
                name="Notificar OK",
                type=NodeType.SEND_EMAIL,
                config={
                    "to": "",
                    "subject": "Dagflow: carga Harbor completada",
                    "body": "La transferencia Harbor y la validación destino terminaron correctamente.",
                },
                position_x=730,
                position_y=90,
            ),
            NodeIn(
                node_key="notify_harbor_fail",
                name="Notificar fallo",
                type=NodeType.SEND_EMAIL,
                config={
                    "to": "",
                    "subject": "Dagflow: carga Harbor falló",
                    "body": "La transferencia o validación Harbor falló. Revisa logs para diagnóstico.",
                },
                position_x=730,
                position_y=255,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="move_to_cdp", target_node_key="validate_target", condition="on_success"),
            EdgeIn(source_node_key="move_to_cdp", target_node_key="notify_harbor_fail", condition="on_failure"),
            EdgeIn(source_node_key="validate_target", target_node_key="notify_harbor_ok", condition="on_success"),
            EdgeIn(source_node_key="validate_target", target_node_key="notify_harbor_fail", condition="on_failure"),
        ],
    ),
    WorkflowTemplateRead(
        id="atlas-yaml-lineage",
        name="Atlas YAML + trazabilidad",
        description="Ejecuta atlas-generator desde YAML y separa notificación de éxito/fallo.",
        category="automation",
        requires_configuration=True,
        nodes=[
            NodeIn(
                node_key="atlas_generator",
                name="Atlas Generator",
                type=NodeType.ATLAS_GENERATOR_YAML,
                config={
                    "yaml_path": "",
                    "install_atlas_generator": True,
                    "frequency": "monthly",
                    "forced_date": "",
                },
                position_x=100,
                position_y=165,
            ),
            NodeIn(
                node_key="atlas_success",
                name="Linaje publicado",
                type=NodeType.SEND_EMAIL,
                config={
                    "to": "",
                    "subject": "Dagflow: Atlas Generator OK",
                    "body": "El YAML de Atlas se ejecutó correctamente.",
                },
                position_x=430,
                position_y=85,
            ),
            NodeIn(
                node_key="atlas_failure",
                name="Linaje con error",
                type=NodeType.SEND_EMAIL,
                config={
                    "to": "",
                    "subject": "Dagflow: Atlas Generator falló",
                    "body": "Atlas Generator falló. Revisa la ruta YAML, dependencias y logs.",
                },
                position_x=430,
                position_y=245,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="atlas_generator", target_node_key="atlas_success", condition="on_success"),
            EdgeIn(source_node_key="atlas_generator", target_node_key="atlas_failure", condition="on_failure"),
        ],
    ),
    WorkflowTemplateRead(
        id="cdp-job-fallback",
        name="CDP Job con fallback",
        description="Ejecuta un job de Cloudera AI y activa un camino alternativo ante fallo.",
        category="automation",
        requires_configuration=True,
        nodes=[
            NodeIn(
                node_key="run_cdp_primary",
                name="Job principal CDP",
                type=NodeType.RUN_CDP_JOB,
                config={
                    "api_mode": "v2",
                    "cml_host": "",
                    "api_key_secret_id": None,
                    "project_id": "",
                    "project_name": "",
                    "job_id": "",
                    "job_name": "",
                    "wait_for_completion": True,
                    "poll_interval_seconds": 15,
                    "request_timeout_seconds": 60,
                },
                position_x=90,
                position_y=165,
            ),
            NodeIn(
                node_key="success_email",
                name="Confirmar éxito",
                type=NodeType.SEND_EMAIL,
                config={
                    "to": "",
                    "subject": "Dagflow: CDP Job completado",
                    "body": "El job principal finalizó correctamente.",
                },
                position_x=410,
                position_y=85,
            ),
            NodeIn(
                node_key="fallback_wait",
                name="Esperar antes de fallback",
                type=NodeType.WAIT,
                config={"seconds": 30},
                position_x=410,
                position_y=245,
            ),
            NodeIn(
                node_key="fallback_email",
                name="Escalar fallo",
                type=NodeType.SEND_EMAIL,
                config={
                    "to": "",
                    "subject": "Dagflow: CDP Job requiere revisión",
                    "body": "El job principal falló y se activó el camino de fallback.",
                },
                position_x=715,
                position_y=245,
            ),
        ],
        edges=[
            EdgeIn(source_node_key="run_cdp_primary", target_node_key="success_email", condition="on_success"),
            EdgeIn(source_node_key="run_cdp_primary", target_node_key="fallback_wait", condition="on_failure"),
            EdgeIn(source_node_key="fallback_wait", target_node_key="fallback_email", condition="on_success"),
        ],
    ),
]


def _normalize_template_node_names() -> None:
    for template in TEMPLATES:
        for node in template.nodes:
            node.name = original_node_name(node.type)


_normalize_template_node_names()

TEMPLATE_ID_ALIASES = {
    "etl-polars-clean-profile": "etl-clean-profile",
    "etl-polars-join-compare": "etl-join-compare",
    "etl-polars-demo-scoring": "etl-demo-scoring",
    "etl-polars-scoring-onboarding": "etl-scoring-onboarding",
}


def _template_by_id(template_id: str) -> WorkflowTemplateRead | None:
    resolved_id = TEMPLATE_ID_ALIASES.get(template_id, template_id)
    return next((template for template in TEMPLATES if template.id == resolved_id), None)


def _workflow_name_exists(db: Session, name: str) -> bool:
    return db.scalar(select(Workflow.id).where(Workflow.name == name, Workflow.development_mode.is_(False))) is not None


def _unique_workflow_name(db: Session, base: str) -> str:
    if not _workflow_name_exists(db, base):
        return base
    candidate = f"{base} (template)"
    if not _workflow_name_exists(db, candidate):
        return candidate
    suffix = datetime.utcnow().strftime("%Y%m%d-%H%M%S")
    return f"{base} (template {suffix})"


@router.get("", response_model=list[WorkflowTemplateRead])
def list_templates():
    ensure_template_sample_data()
    return TEMPLATES


@router.post(
    "/{template_id}/create",
    response_model=WorkflowDetailRead,
    status_code=status.HTTP_201_CREATED,
)
def create_from_template(
    template_id: str,
    payload: WorkflowTemplateCreateRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    ensure_template_sample_data()
    template = _template_by_id(template_id)
    if not template:
        raise HTTPException(status_code=404, detail="Template not found")

    name = _unique_workflow_name(db, payload.name or template.name)
    workflow = Workflow(
        name=name,
        description=template.description,
        is_active=payload.is_active,
        owner_id=user.id,
    )
    db.add(workflow)
    db.flush()
    db.execute(delete(Edge).where(Edge.workflow_id == workflow.id))
    db.execute(delete(Node).where(Node.workflow_id == workflow.id))

    for node in template.nodes:
        db.add(Node(workflow_id=workflow.id, **copy.deepcopy(node.model_dump())))
    for edge in template.edges:
        db.add(Edge(workflow_id=workflow.id, **copy.deepcopy(edge.model_dump())))
    db.commit()

    created = db.scalar(
        select(Workflow)
        .options(selectinload(Workflow.nodes), selectinload(Workflow.edges))
        .where(Workflow.id == workflow.id)
    )
    if created is None:
        raise HTTPException(status_code=500, detail="Template workflow was not created")
    crud_workflows.attach_access_flags(db, created, user.id)
    return created
