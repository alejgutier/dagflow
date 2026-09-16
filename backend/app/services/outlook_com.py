"""Windows Outlook COM fallback for packaged desktop notifications."""
from __future__ import annotations

import sys
from typing import Iterable


def send_html_email(*, recipients: Iterable[str], subject: str, html_body: str) -> None:
    if not sys.platform.startswith("win"):
        raise RuntimeError("Outlook COM solo está disponible en Windows.")
    try:
        import pythoncom  # type: ignore[import-not-found]
        import win32com.client  # type: ignore[import-not-found]
    except Exception as exc:
        raise RuntimeError(
            "Outlook COM requiere pywin32 dentro del ejecutable de Dagflow."
        ) from exc

    pythoncom.CoInitialize()
    try:
        outlook = win32com.client.Dispatch("Outlook.Application")
        mail = outlook.CreateItem(0)
        mail.To = "; ".join(str(item).strip() for item in recipients if str(item).strip())
        mail.Subject = str(subject)
        mail.HTMLBody = str(html_body)
        mail.Send()
    finally:
        try:
            pythoncom.CoUninitialize()
        except Exception:
            pass
