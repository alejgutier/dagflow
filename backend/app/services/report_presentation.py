"""Spanish report presentation. Internal dataset/XCom keys remain stable.

Email fragments deliberately use tables and inline styles (including Outlook),
without scripts, remote assets, web fonts, flexbox or CSS dependencies.
"""
from __future__ import annotations

import html
import math
import csv
from datetime import datetime
from pathlib import Path
from typing import Any, Iterable, Mapping
from zoneinfo import ZoneInfo


def escape(value: Any) -> str:
    return html.escape(str(value if value is not None else "—"), quote=True)


def number(value: Any, decimals: int = 2) -> str:
    if value is None:
        return "—"
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if not math.isfinite(value):
            return "—"
        text = f"{value:,.{decimals}f}".rstrip("0").rstrip(".") if decimals else f"{value:,.0f}"
        return text.translate(str.maketrans({",": ".", ".": ","}))
    return str(value)


MONTHS = ("ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic")


def period(value: Any) -> str:
    raw = str(value or "")
    if raw.isdigit() and len(raw) in (6, 8) and 1 <= int(raw[4:6]) <= 12:
        month = MONTHS[int(raw[4:6]) - 1]
        return f"{int(raw[6:8])} {month} {raw[:4]}" if len(raw) == 8 else f"{month} {raw[:4]}"
    return raw or "—"


def timestamp(value: str) -> str:
    try:
        parsed = datetime.fromisoformat(value)
        bogota = ZoneInfo("America/Bogota")
        parsed = parsed.replace(tzinfo=bogota) if parsed.tzinfo is None else parsed.astimezone(bogota)
        return f"{parsed.day} {MONTHS[parsed.month - 1]} {parsed.year} · {parsed:%H:%M} (Bogotá)"
    except ValueError:
        return value


def badge(label: str, tone: str = "neutral") -> str:
    background, color = {
        "good": ("#e8f5ef", "#166347"), "warn": ("#fff4db", "#875a09"),
        "bad": ("#fdecec", "#a62f38"), "neutral": ("#eef2f6", "#4b5b70"),
    }.get(tone, ("#eef2f6", "#4b5b70"))
    return f'<span style="background-color:{background};color:{color};font-size:12px;font-weight:700;padding:4px 8px;border-radius:4px;display:inline-block">{escape(label)}</span>'


def table(headers: list[str], rows: Iterable[list[str]], *, empty: str = "Sin resultados.") -> str:
    """Cells must already be escaped; only trusted renderers call this helper."""
    head = "".join(f'<th scope="col" style="padding:12px 14px;text-align:left;font-size:11px;letter-spacing:.4px;color:#53657b;background-color:#f0f4f8;border-bottom:2px solid #dbe4ec">{escape(label)}</th>' for label in headers)
    body = []
    for index, cells in enumerate(rows):
        color = "#ffffff" if index % 2 == 0 else "#f8fafc"
        body.append('<tr>' + ''.join(f'<td valign="top" style="padding:13px 14px;background-color:{color};border-bottom:1px solid #e4eaf0;line-height:1.5;word-break:break-word;overflow-wrap:anywhere">{cell}</td>' for cell in cells) + '</tr>')
    if not body:
        body.append(f'<tr><td colspan="{len(headers)}" style="padding:24px;color:#53657b;text-align:center">{escape(empty)}</td></tr>')
    return '<table role="table" cellpadding="0" cellspacing="0" width="100%" style="width:100%;border-collapse:collapse;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#25354a"><thead><tr>' + head + '</tr></thead><tbody>' + ''.join(body) + '</tbody></table>'


def card(title: str, subtitle: str, metrics: list[tuple[str, Any, str]], content: str, *, note: str = "") -> str:
    metric_cells = "".join(
        f'<td width="{100 // max(1, len(metrics))}%" valign="top" style="padding:14px;border-right:1px solid #e4eaf0;background-color:#f8fafc"><div style="font-size:25px;font-weight:700;color:{color}">{escape(number(value))}</div><div style="font-size:12px;color:#53657b;margin-top:4px">{escape(label)}</div></td>'
        for label, value, color in metrics
    )
    return (
        '<table data-dagflow-report="v2" role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:960px;width:100%;margin:20px 0;border:1px solid #dbe4ec;border-top:4px solid #237b75;border-collapse:separate;background-color:#ffffff;font-family:Arial,Helvetica,sans-serif;color:#25354a">'
        '<tr><td style="padding:24px 24px 18px"><div style="font-size:10px;letter-spacing:2px;color:#237b75;font-weight:700">DAGFLOW · INFORME DE DATOS</div>'
        f'<h2 style="font-size:23px;line-height:1.3;margin:8px 0;font-weight:700;color:#152c43">{escape(title)}</h2><p style="margin:0;color:#53657b;font-size:13px;line-height:1.6">{escape(subtitle)}</p></td></tr>'
        f'<tr><td style="padding:0 24px 20px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border:1px solid #e4eaf0;border-collapse:collapse"><tr>{metric_cells}</tr></table></td></tr>'
        f'<tr><td style="padding:0 10px 16px">{content}</td></tr>'
        + (f'<tr><td style="padding:0 24px 20px;color:#65758a;font-size:12px;line-height:1.6">{escape(note)}</td></tr>' if note else "")
        + '</table>'
    )


def document(title: str, content: str) -> str:
    return f'<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{escape(title)}</title></head><body style="margin:0;padding:24px;background-color:#f1f5f9">{content}</body></html>'


def localized_frame(pl: Any, lf: Any, labels: Mapping[str, str], values: Mapping[str, Mapping[str, str]]) -> Any:
    """Localize only the preview projection, never the physical dataset."""
    columns = set(lf.collect_schema().names())
    for column, mapping in values.items():
        if column in columns:
            expr = pl.col(column).cast(pl.String)
            for key, label in mapping.items():
                expr = pl.when(pl.col(column).cast(pl.String) == key).then(pl.lit(label)).otherwise(expr)
            lf = lf.with_columns(expr.alias(column))
    return lf.rename({key: label for key, label in labels.items() if key in columns and label not in columns})


def localized_rows(rows: Iterable[Mapping[str, Any]], labels: Mapping[str, str], values: Mapping[str, Mapping[str, str]]) -> list[dict[str, Any]]:
    return [{label: values.get(key, {}).get(str(row.get(key)), row.get(key)) for key, label in labels.items()} for row in rows]


def write_csv(path: str, rows: Iterable[Mapping[str, Any]], labels: Mapping[str, str], values: Mapping[str, Mapping[str, str]]) -> None:
    with Path(path).open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(labels.values()))
        writer.writeheader()
        for row in localized_rows(rows, labels, values):
            writer.writerow({key: "'" + value if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")) else value for key, value in row.items()})
