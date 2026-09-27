"""Bounded, explanatory views over quality profiles, never over business rows."""
from __future__ import annotations

from typing import Any

from . import report_presentation as p

STATUS_LABELS = {
    "ok": "Cumple", "warning": "Advertencia", "failed": "Incumple",
    "unavailable": "Sin comparación", "error": "Error de consulta", "observed": "Informativo",
}
RESULT_LABELS = {
    "table": "Tabla", "column": "Variable", "control": "Control", "status": "Resultado",
    "current_period": "Período actual", "reference_period": "Período de referencia",
    "current_value": "Valor actual", "reference_value": "Valor de referencia",
    "change": "Variación o valor evaluado", "comparison": "Tipo de comparación", "limit": "Umbral",
    "direction": "Dirección evaluada", "detail": "Detalle", "action": "Acción",
    "current_rows": "Registros actuales", "reference_rows": "Registros de referencia", "reference_reused": "Referencia reutilizada",
    "analysis_mode": "Modalidad",
}
VALUE_LABELS = {
    "status": STATUS_LABELS,
    "comparison": {"value_max": "Máximo permitido", "change_pct": "Cambio porcentual (%)", "change_pp": "Cambio en puntos porcentuales", "change_abs": "Cambio absoluto"},
    "direction": {"both": "Aumento o disminución", "increase": "Solo aumento", "decrease": "Solo disminución"},
    "action": {"warn": "Advertir", "fail": "Detener con fallo", "report": "Solo informar"},
    "reference_reused": {"True": "Sí", "False": "No", "true": "Sí", "false": "No"},
    "analysis_mode": {"range": "Evolución por período", "pair": "Comparación de cortes"},
}
SUMMARY_COLUMNS = ["Tabla", "Período actual", "Variable", "Control", "Resultado", "Valor actual", "Valor de referencia", "Detalle"]
ISSUE_STATES = {"failed", "warning", "unavailable", "error"}
PRIORITY = {"error": 0, "failed": 1, "unavailable": 2, "warning": 3, "observed": 4, "ok": 5}


def evaluation(row: dict[str, Any]) -> str:
    if row.get("status") == "observed" and row.get("change") is None and row.get("detail"):
        return str(row["detail"])
    if row.get("status") in {"error", "unavailable"}:
        return str(row.get("detail") or "No fue posible evaluar el control.")
    mode = row.get("comparison")
    unit = " %" if mode == "change_pct" or (mode == "value_max" and str(row.get("control", "")).endswith("(%)")) else " p.p." if mode == "change_pp" else ""
    value = p.number(row.get("change")) + unit
    if row.get("action") == "report" or row.get("limit") is None:
        return f"{'Valor' if mode == 'value_max' else 'Cambio'}: {value}. Solo informativo."
    direction = row.get("direction", "both")
    comparison = "Máximo" if mode == "value_max" else "Cambio permitido ±" if direction == "both" else "Máximo aumento" if direction == "increase" else "Máxima disminución"
    return f"{'Valor' if mode == 'value_max' else 'Cambio'}: {value} · {comparison} {p.number(row.get('limit'))}{unit}." + (f" {row['detail']}" if row.get("detail") else "")


def build_report(rows: list[dict[str, Any]], generated_at: str) -> dict[str, Any]:
    counts = {status: 0 for status in STATUS_LABELS}
    grouped: dict[str, dict[str, Any]] = {}
    controls: dict[str, dict[str, Any]] = {}
    hotspots: dict[tuple[str, str, str], dict[str, Any]] = {}
    periods: dict[tuple[str, str], dict[str, Any]] = {}
    range_mode = any(row.get("analysis_mode") == "range" for row in rows)
    for row in rows:
        status = str(row.get("status", "unavailable"))
        if status not in counts:
            status = "unavailable"
        counts[status] += 1
        name = str(row.get("table") or "Sin tabla")
        item = grouped.setdefault(name, {"table": name, "counts": {s: 0 for s in STATUS_LABELS}, "status": "ok", "current_period": row.get("current_period"), "reference_period": row.get("reference_period"), "current_rows": row.get("current_rows"), "reference_rows": row.get("reference_rows")})
        item["counts"][status] += 1
        if str(row.get("current_period") or "") > str(item.get("current_period") or ""):
            item.update({key: row.get(key) for key in ("current_period", "reference_period", "current_rows", "reference_rows")})
        if PRIORITY[status] < PRIORITY[item["status"]]:
            item["status"] = status
        control = str(row.get("control") or "Evaluación de tabla")
        summary = controls.setdefault(control, {"control": control, "total": 0, "issues": 0})
        summary["total"] += 1
        summary["issues"] += status in ISSUE_STATES
        if status in ISSUE_STATES:
            hotspot = hotspots.setdefault((name, control, status), {
                "table": name, "control": control, "status": status,
                "count": 0, "columns": set(), "examples": [],
            })
            hotspot["count"] += 1
            hotspot["columns"].add(str(row.get("column") or "—"))
            if len(hotspot["examples"]) < 3:
                hotspot["examples"].append({
                    key: row.get(key) for key in (
                        "column", "current_value", "reference_value", "current_period", "reference_period",
                    )
                } | {"explanation": evaluation(row)[:2000]})
        if range_mode and row.get("current_period"):
            key = (name, str(row["current_period"]))
            point = periods.setdefault(key, {"table": name, "period": key[1], "rows": row.get("current_rows"), "counts": {s: 0 for s in STATUS_LABELS}})
            point["counts"][status] += 1
    assessed = counts["ok"] + counts["warning"] + counts["failed"]
    issues = sorted((r for r in rows if r.get("status") in ISSUE_STATES), key=lambda r: PRIORITY.get(str(r.get("status")), 9))
    # Keep the app's dashboard bounded even for 10,000 variables. Full values
    # remain in the paginated parquet dataset and Spanish CSV, not in the DOM.
    findings = [{key: row.get(key) for key in ("table", "column", "control", "status", "current_value", "reference_value", "current_period", "reference_period")}
                | {"explanation": evaluation(row)[:2000]} for row in issues[:100]]
    priority_hotspots = sorted(hotspots.values(), key=lambda item: (
        PRIORITY[item["status"]], -item["count"], item["table"], item["control"],
    ))
    return {"kind": "data_quality_lz", "version": 2, "generated_at": generated_at, "range_mode": range_mode,
            "summary": {"total": len(rows), "counts": counts, "table_count": len(grouped),
                        "tables_with_issues": sum(any(t["counts"][s] for s in ISSUE_STATES) for t in grouped.values()),
                        "assessed": assessed, "pass_rate": round(100 * counts["ok"] / assessed, 1) if assessed else None,
                        "issue_count": len(issues)},
            "tables": list(grouped.values()), "controls": list(controls.values()), "findings": findings,
            "hotspots": [{key: value for key, value in item.items() if key != "columns"} | {"column_count": len(item["columns"])}
                         for item in priority_hotspots[:50]],
            "hotspots_total": len(priority_hotspots), "hotspots_limit": 50,
            "periods": [periods[key] for key in sorted(periods)],
            "findings_total": len(issues), "findings_limit": 100}


def report_table(rows: list[dict[str, Any]], *, limit: int | None = None) -> str:
    cells = []
    for row in rows[:limit] if limit else rows:
        context = p.escape(row.get("table")) + f'<div style="font-size:12px;color:#65758a;margin-top:5px">{p.escape(row.get("column") or "Toda la tabla")}</div>'
        control = p.escape(row.get("control")) + f'<div style="font-size:11px;color:#65758a;margin-top:5px">{p.escape(p.period(row.get("reference_period")))} → {p.escape(p.period(row.get("current_period")))}</div>'
        values = f'<strong>{p.escape(p.number(row.get("current_value")))}</strong><div style="font-size:11px;color:#65758a;margin-top:5px">Referencia: {p.escape(p.number(row.get("reference_value")))}</div>'
        status = str(row.get("status"))
        cells.append([context, control, values, p.escape(evaluation(row)), p.badge(STATUS_LABELS.get(status, "Sin comparación"), "good" if status == "ok" else "warn" if status == "warning" else "neutral" if status == "observed" else "bad")])
    notice = f'<p style="font:12px Arial;color:#65758a">Se muestran {limit} de {len(rows)} controles. El CSV contiene el detalle completo.</p>' if limit and len(rows) > limit else ""
    return p.table(["TABLA / VARIABLE", "CONTROL / PERÍODO", "VALOR ACTUAL", "EVALUACIÓN", "RESULTADO"], cells, empty="Sin incidencias para mostrar. Revisa el resumen de cobertura.") + notice


def email_report(rows: list[dict[str, Any]], generated_at: str, *, only_issues: bool = True) -> str:
    report = build_report(rows, generated_at)
    summary, counts = report["summary"], report["summary"]["counts"]
    selected = sorted((r for r in rows if not only_issues or r.get("status") in ISSUE_STATES), key=lambda r: PRIORITY.get(str(r.get("status")), 9))
    return p.card("Calidad de datos", f"{summary['table_count']} tablas · {summary['total']} controles · {p.timestamp(generated_at)}", [
        ("Cumplen", counts["ok"], "#166347"), ("Requieren revisión", counts["warning"] + counts["failed"], "#875a09"),
        ("Sin evaluación", counts["unavailable"] + counts["error"], "#a62f38"),
    ], report_table(selected, limit=30), note=f"{counts['observed']} controles informativos no se califican como aprobados. " + ("Se muestran primero las incidencias. " if only_issues else "") + "Los controles sin comparación o con errores no cuentan como cumplidos. El informe adjunto y el CSV permiten ampliar el detalle.")


def report_document(rows: list[dict[str, Any]], generated_at: str) -> str:
    report = build_report(rows, generated_at)
    cells = []
    for item in report["tables"]:
        counts = item["counts"]
        cells.append([p.escape(item["table"]), p.escape(p.period(item["current_period"])), p.escape(p.number(item["current_rows"], 0)),
                      p.escape(p.number(item["reference_rows"], 0)), p.escape(counts["ok"]), p.escape(sum(counts[s] for s in ISSUE_STATES))])
    overview = p.card("Resumen por tabla", "Volúmenes del último corte y su referencia; los controles e incidencias abarcan todo el rango." if report["range_mode"] else "Volúmenes del período actual y de referencia. Cada tabla se cuenta una sola vez, aunque tenga varios controles.", [
        ("Tablas revisadas", report["summary"]["table_count"], "#152c43"),
        ("Tablas por revisar", report["summary"]["tables_with_issues"], "#875a09"),
    ], p.table(["TABLA", "ÚLTIMO PERÍODO" if report["range_mode"] else "PERÍODO ACTUAL", "REGISTROS ACTUALES", "REGISTROS REFERENCIA", "CUMPLEN", "INCIDENCIAS"], cells))
    evolution = ""
    if report["range_mode"]:
        points = report["periods"]
        evolution = p.card("Evolución por período", "Controles de cada corte. Los cambios se comparan con el corte calendario inmediatamente anterior; el primero es línea base.", [], p.table(
            ["TABLA", "PERÍODO", "REGISTROS", "CUMPLEN", "POR REVISAR"],
            [[p.escape(point["table"]), p.escape(p.period(point["period"])), p.escape(p.number(point["rows"], 0)), p.escape(point["counts"]["ok"]), p.escape(sum(point["counts"][s] for s in ISSUE_STATES))] for point in points[:200]],
        ), note=f"Se muestran {min(200, len(points))} de {len(points)} cortes. Los valores ausentes no equivalen a cero; consulta el consolidado para el detalle completo.")
    explanation = " La evolución representa los períodos del rango solicitado, no un historial de ejecuciones." if report["range_mode"] else " El informe describe los cortes evaluados, no una serie histórica."
    return p.document("Calidad de datos", email_report(rows, generated_at) + overview + evolution + '<p style="font:12px Arial;color:#65758a">Nulidad: sobre todos los registros. Ceros, negativos, rangos y categorías: sobre valores no nulos. Valores distintos es una aproximación.' + explanation + '</p>')
