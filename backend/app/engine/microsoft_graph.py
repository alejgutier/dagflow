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
            raise MicrosoftGraphError(f"Attachment file not found: {path}")
        content_type = mimetypes.guess_type(str(path))[0] or "application/octet-stream"
        return {
            "@odata.type": "#microsoft.graph.fileAttachment",
            "name": path.name,
            "contentType": content_type,
            "contentBytes": base64.b64encode(path.read_bytes()).decode("ascii"),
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
                raw = resp.read()
                if not raw:
                    return {}
                return json.loads(raw.decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")
            raise MicrosoftGraphError(f"Microsoft Graph HTTP {exc.code}: {detail}") from exc
        except urllib.error.URLError as exc:
            raise MicrosoftGraphError(f"Microsoft Graph connection failed: {exc}") from exc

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
        mailbox_id = urllib.parse.quote(mailbox or self.connection.default_mailbox, safe="")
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
