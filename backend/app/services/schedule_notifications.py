from __future__ import annotations

import importlib
import sys
from datetime import datetime
from typing import Any

from sqlalchemy.orm import Session

from ..models.schedule import Schedule
from ..models.user import User
from .outlook_com import send_html_email


def _recipients(value: Any) -> list[str]:
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    return [item.strip() for item in str(value or "").split(",") if item.strip()]


def _load_tulki_outlook_manager() -> tuple[type, str]:
    candidates = (
        ("tulki.mail_manager", "OutlookManager"),
        ("tulki.mailmanager", "OutlookManager"),
        ("tulki.mail_manager", "MailManager"),
        ("tulki.mailmanager", "MailManager"),
    )
    errors: list[str] = []
    for module_name, class_name in candidates:
        try:
            module = importlib.import_module(module_name)
            manager = getattr(module, class_name)
            return manager, f"{module_name}.{class_name}"
        except Exception as exc:
            errors.append(f"{module_name}.{class_name}: {exc}")
    raise ImportError("; ".join(errors))


def _co_initialize_for_windows() -> object | None:
    if not sys.platform.startswith("win"):
        return None
    try:
        import pythoncom  # type: ignore[import-not-found]
        pythoncom.CoInitialize()
        return pythoncom
    except Exception:
        return None


def _co_uninitialize(pythoncom_module: object | None) -> None:
    if pythoncom_module is None:
        return
    try:
        getattr(pythoncom_module, "CoUninitialize")()
    except Exception:
        pass


def send_schedule_skip_notification(
    db: Session,
    schedule: Schedule,
    *,
    logical_date: datetime,
    reason: str,
) -> str | None:
    config = schedule.condition_config or {}
    if not bool(config.get("notify_on_skip")):
        return None

    recipients = _recipients(config.get("notify_recipients"))
    if not recipients and schedule.owner_id:
        owner = db.get(User, schedule.owner_id)
        if owner and owner.email:
            recipients = [owner.email]
    if not recipients:
        return "Notificación omitida: no hay destinatarios configurados."

    workflow_name = getattr(schedule.workflow, "name", None) or f"workflow {schedule.workflow_id}"
    subject = str(config.get("notify_subject") or "").strip() or (
        f"Dagflow: rutina no ejecutada - {workflow_name}"
    )
    body_template = str(config.get("notify_body") or "").strip()
    body = body_template or (
        "<p>Dagflow no ejecutó la rutina programada.</p>"
        "<ul>"
        f"<li><b>Flujo:</b> {workflow_name}</li>"
        f"<li><b>Schedule:</b> {schedule.name}</li>"
        f"<li><b>Hora lógica:</b> {logical_date.isoformat(sep=' ', timespec='seconds')}</li>"
        f"<li><b>Motivo:</b> {reason}</li>"
        "</ul>"
    )
    replacements = {
        "workflow_name": workflow_name,
        "schedule_name": schedule.name,
        "logical_date": logical_date.isoformat(sep=" ", timespec="seconds"),
        "reason": reason,
    }
    for key, value in replacements.items():
        subject = subject.replace(f"${key}", str(value))
        body = body.replace(f"${key}", str(value))

    try:
        Manager, _import_path = _load_tulki_outlook_manager()
    except ImportError:
        send_html_email(recipients=recipients, subject=subject, html_body=body)
        return f"Notificación Outlook enviada a {', '.join(recipients)}."
    pythoncom_module = _co_initialize_for_windows()
    try:
        Manager().send_mail(recipients=recipients, subject=subject, html_body=body)
    finally:
        _co_uninitialize(pythoncom_module)
    return f"Notificación Tulki enviada a {', '.join(recipients)}."
