"""Structured node events saved by the execution worker."""
from __future__ import annotations

import json
from typing import Any

NODE_EVENT_LOG_PREFIX = "::dagflow:node "


def encode_node_event(payload: dict[str, Any]) -> str:
    return NODE_EVENT_LOG_PREFIX + json.dumps(payload, sort_keys=True)


def parse_node_event_line(line: str) -> dict[str, Any] | None:
    if not line.startswith(NODE_EVENT_LOG_PREFIX):
        return None
    try:
        payload = json.loads(line[len(NODE_EVENT_LOG_PREFIX):])
    except json.JSONDecodeError:
        return None
    return payload if isinstance(payload, dict) else None
