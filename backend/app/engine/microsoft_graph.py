"""Small Microsoft Graph client using stdlib urllib."""
from __future__ import annotations

import base64
import json
import mimetypes
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

from ..models.integration_connection import IntegrationConnection


class MicrosoftGraphError(RuntimeError):
    pass


class MicrosoftGraphSubmissionUncertain(MicrosoftGraphError):
    """Graph may have accepted sendMail; automatically submitting again is unsafe."""


# Graph write requests are limited to 4 MB. Direct Outlook attachments must be
# smaller than 3 MB; larger files need a draft and an upload session.
_GRAPH_JSON_REQUEST_LIMIT_BYTES = 4_000_000
_GRAPH_DIRECT_ATTACHMENT_LIMIT_BYTES = 3_000_000


@dataclass
class OutlookMessage:
    id: str
    subject: str
    body_preview: str
    body: str
    from_address: str
    received_at: Optional[str] = None


class MicrosoftGraphClient:
    def __init__(self, connection: IntegrationConnection, *, client_secret: Optional[str] = None) -> None:
        self.connection = connection
        self._client_secret = client_secret
        self._token: Optional[str] = None

    def _access_token(self) -> str:
        if self._token:
            return self._token
        url = (
            "https://login.microsoftonline.com/"
            f"{urllib.parse.quote(self.connection.tenant_id)}/oauth2/v2.0/token"
        )
        body = urllib.parse.urlencode(
            {
                "client_id": self.connection.client_id,
                "client_secret": self._client_secret or self.connection.client_secret,
                "scope": "https://graph.microsoft.com/.default",
                "grant_type": "client_credentials",
            }
        ).encode("utf-8")
        data = self._request(url, method="POST", body=body, form=True)
        token = data.get("access_token")
        if not token:
            raise MicrosoftGraphError("Microsoft Graph did not return an access token")
        self._token = str(token)
        return self._token

    def validate_credentials(self) -> None:
        """Acquire an app-only token without reading or sending mail."""
        self._access_token()

    def _file_attachment_payload(self, path_value: str) -> dict[str, Any]:
        path = Path(path_value).expanduser()
        if not path.is_file():
            raise MicrosoftGraphError(f"No se encontró el archivo adjunto: {path}")
        try:
            size = path.stat().st_size
        except OSError as exc:
            raise MicrosoftGraphError(f"No se pudo consultar el archivo adjunto {path}: {exc}") from exc
        if size >= _GRAPH_DIRECT_ATTACHMENT_LIMIT_BYTES:
            raise MicrosoftGraphError(
                f"El adjunto {path.name} ocupa {size} bytes. Microsoft Graph requiere "
                "archivos menores de 3 MB para este envío directo; reduce el archivo "
                "o compártelo mediante un enlace."
            )
        try:
            content = path.read_bytes()
        except OSError as exc:
            raise MicrosoftGraphError(f"No se pudo leer el archivo adjunto {path}: {exc}") from exc
        if len(content) >= _GRAPH_DIRECT_ATTACHMENT_LIMIT_BYTES:
            raise MicrosoftGraphError(
                f"El adjunto {path.name} cambió mientras se preparaba el correo y "
                "ahora supera el límite de 3 MB para el envío directo."
            )
        content_type = mimetypes.guess_type(str(path))[0] or "application/octet-stream"
        return {
            "@odata.type": "#microsoft.graph.fileAttachment",
            "name": path.name,
            "contentType": content_type,
            "contentBytes": base64.b64encode(content).decode("ascii"),
        }

    def _graph_request(
        self,
        path: str,
        *,
        method: str = "GET",
        payload: Optional[dict[str, Any]] = None,
    ) -> Any:
        url = f"https://graph.microsoft.com/v1.0{path}"
        body = json.dumps(payload).encode("utf-8") if payload is not None else None
        return self._request(url, method=method, body=body, token=self._access_token())

    def _request(
        self,
        url: str,
        *,
        method: str,
        body: Optional[bytes],
        token: Optional[str] = None,
        form: bool = False,
    ) -> Any:
        sending_mail = method == "POST" and url.startswith("https://graph.microsoft.com/") and url.endswith("/sendMail")
        headers = {"Accept": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        if body is not None:
            headers["Content-Type"] = (
                "application/x-www-form-urlencoded" if form else "application/json"
            )
        req = urllib.request.Request(url, data=body, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                if sending_mail:
                    if resp.status == 202:
                        return {}
                    raise MicrosoftGraphSubmissionUncertain(
                        f"Microsoft Graph no confirmó la aceptación del correo (HTTP {resp.status}). "
                        "Revisa Elementos enviados antes de intentar enviarlo de nuevo."
                    )
                raw = resp.read()
                if not raw:
                    return {}
                return json.loads(raw.decode("utf-8"))
        except urllib.error.HTTPError as exc:
            if sending_mail and 500 <= exc.code < 600:
                raise MicrosoftGraphSubmissionUncertain(
                    f"Microsoft Graph respondió HTTP {exc.code} durante el envío. "
                    "El correo podría haberse aceptado: revisa Elementos enviados "
                    "antes de intentar enviarlo de nuevo."
                ) from exc
            hints = {
                400: "Revisa el buzón emisor, los destinatarios y el contenido del mensaje.",
                401: "Verifica las credenciales de la conexión Microsoft Graph.",
                403: "Verifica el consentimiento Mail.Send y el acceso al buzón emisor.",
                404: "Verifica que el buzón emisor exista y sea accesible.",
                413: "Reduce el texto o los adjuntos del correo; la solicitud excede el límite de Graph.",
                429: "Graph limitó las solicitudes; espera antes de un nuevo intento.",
            }
            hint = hints.get(exc.code, "Revisa la configuración de Microsoft Graph.")
            raise MicrosoftGraphError(f"Microsoft Graph HTTP {exc.code}. {hint}") from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            if sending_mail:
                raise MicrosoftGraphSubmissionUncertain(
                    "Se perdió la confirmación de Microsoft Graph durante el envío. "
                    "El correo podría haberse aceptado: revisa Elementos enviados "
                    "antes de intentar enviarlo de nuevo."
                ) from exc
            raise MicrosoftGraphError(f"No se pudo conectar a Microsoft Graph: {exc}") from exc

    def send_mail(
        self,
        *,
        mailbox: Optional[str],
        to: list[str],
        cc: Optional[list[str]] = None,
        bcc: Optional[list[str]] = None,
        subject: str,
        body: str,
        html: bool = False,
        attachments: Optional[list[str]] = None,
    ) -> None:
        sender_mailbox = str(mailbox or self.connection.default_mailbox or "").strip()
        if not sender_mailbox:
            raise MicrosoftGraphError("Selecciona un buzón emisor para Microsoft Graph antes de enviar.")
        mailbox_id = urllib.parse.quote(sender_mailbox, safe="")
        message = {
            "subject": subject,
            "body": {
                "contentType": "HTML" if html else "Text",
                "content": body,
            },
            "toRecipients": [
                {"emailAddress": {"address": recipient}}
                for recipient in to
            ],
            "ccRecipients": [
                {"emailAddress": {"address": recipient}}
                for recipient in (cc or [])
            ],
            "bccRecipients": [
                {"emailAddress": {"address": recipient}}
                for recipient in (bcc or [])
            ],
        }
        attachment_payloads = [
            self._file_attachment_payload(path)
            for path in (attachments or [])
            if str(path or "").strip()
        ]
        if attachment_payloads:
            message["attachments"] = attachment_payloads
        payload = {"message": message, "saveToSentItems": True}
        request_size = len(json.dumps(payload).encode("utf-8"))
        if request_size > _GRAPH_JSON_REQUEST_LIMIT_BYTES:
            raise MicrosoftGraphError(
                f"El correo genera una solicitud JSON de {request_size} bytes y supera "
                "el límite de 4 MB de Microsoft Graph. Reduce el texto o los adjuntos."
            )
        self._graph_request(
            f"/users/{mailbox_id}/sendMail",
            method="POST",
            payload=payload,
        )

    def unread_messages(self, *, mailbox: Optional[str], folder: str = "inbox", top: int = 10) -> list[OutlookMessage]:
        mailbox_id = urllib.parse.quote(mailbox or self.connection.default_mailbox, safe="")
        folder_id = urllib.parse.quote((folder or "inbox").strip().lower(), safe="")
        params = urllib.parse.urlencode(
            {
                "$filter": "isRead eq false",
                "$top": str(top),
                "$select": "id,subject,bodyPreview,body,from,receivedDateTime",
                "$orderby": "receivedDateTime desc",
            }
        )
        data = self._graph_request(
            f"/users/{mailbox_id}/mailFolders/{folder_id}/messages?{params}"
        )
        messages = []
        for item in data.get("value", []):
            sender = (
                item.get("from", {})
                .get("emailAddress", {})
                .get("address", "")
            )
            body = item.get("body", {}).get("content") or ""
            messages.append(
                OutlookMessage(
                    id=str(item["id"]),
                    subject=item.get("subject") or "",
                    body_preview=item.get("bodyPreview") or "",
                    body=body,
                    from_address=sender,
                    received_at=item.get("receivedDateTime"),
                )
            )
        return messages

    def mark_message_read(self, *, mailbox: Optional[str], message_id: str) -> None:
        mailbox_id = urllib.parse.quote(mailbox or self.connection.default_mailbox, safe="")
        msg_id = urllib.parse.quote(message_id, safe="")
        self._graph_request(
            f"/users/{mailbox_id}/messages/{msg_id}",
            method="PATCH",
            payload={"isRead": True},
        )
