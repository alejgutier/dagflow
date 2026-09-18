"""Opt-in Send Email messages. Legacy nodes keep their existing contract."""
from __future__ import annotations

from typing import Any, Mapping

MESSAGE_DEFAULTS = {
    "subject": "", "body": "", "html": True, "attachments": [],
    "attachment_node_keys": [], "html_attachment_node_keys": [],
    "body_table_node_keys": [], "auto_attach_upstream_html": False,
    "auto_attach_flow_html": False,
}
RECIPIENT_ALIASES = {
    "to": ("to", "recipients"),
    "cc": ("cc", "copy_recipients"),
    "hidden_recipients": ("hidden_recipients", "bcc"),
}
RECIPIENT_KEYS = {key for aliases in RECIPIENT_ALIASES.values() for key in aliases}


def uses_result_messages(config: Mapping[str, Any]) -> bool:
    return config.get("message_mode") == "by_result"


def result_message(config: Mapping[str, Any], outcome: str) -> dict:
    messages = config.get("result_messages")
    message = messages.get(outcome) if isinstance(messages, Mapping) else None
    return dict(message) if isinstance(message, Mapping) else {}


def message_enabled(config: Mapping[str, Any], outcome: str | None) -> bool:
    return outcome in {"success", "failure"} and result_message(config, outcome).get("enabled") is True


def select_email_message(config: Mapping[str, Any], outcome: str) -> dict:
    if not uses_result_messages(config):
        return {key: value for key, value in config.items() if key != "result_messages"}
    # Remove inactive templates BEFORE any parameter, variable or XCom lookup.
    common = {key: value for key, value in config.items()
              if key not in MESSAGE_DEFAULTS and key not in {"result_messages", "message_mode"}}
    message = result_message(config, outcome)
    if config.get("share_recipients") is False:
        # Never fall back to the shared list (including legacy aliases). A
        # missing independent recipient is a validation error, not permission
        # to send the message to a different audience.
        common = {key: value for key, value in common.items() if key not in RECIPIENT_KEYS}
        common.update({
            field: next((message[key] for key in aliases if message.get(key) is not None), "")
            for field, aliases in RECIPIENT_ALIASES.items()
        })
    return {**common, **{key: message.get(key, default) for key, default in MESSAGE_DEFAULTS.items()}}


def enabled_email_configs(config: Mapping[str, Any]) -> list[dict]:
    if not uses_result_messages(config):
        return [select_email_message(config, "success")]
    return [select_email_message(config, outcome) for outcome in ("success", "failure")
            if message_enabled(config, outcome)]


def email_dependency_config(config: Mapping[str, Any]) -> Any:
    return enabled_email_configs(config)
