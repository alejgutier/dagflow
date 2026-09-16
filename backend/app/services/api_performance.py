from __future__ import annotations

from collections import defaultdict, deque
from math import ceil
import re
from threading import RLock
from typing import Any


_ID_SEGMENT = re.compile(r"(?<=/)(?:\d+|[0-9a-fA-F]{16,})(?=/|$)")


def _percentile(values: list[float], percentile: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    index = max(0, min(len(ordered) - 1, ceil(percentile * len(ordered)) - 1))
    return ordered[index]


def _route_key(method: str, path: str) -> str:
    normalized = _ID_SEGMENT.sub(":id", path)
    return f"{method.upper()} {normalized}"


def _budget_ms(path: str) -> float:
    if path.endswith("/bootstrap"):
        return 1_200.0
    if "/executions/" in path or path.endswith("/state"):
        return 500.0
    return 750.0


class ApiPerformanceCollector:
    """Bounded, process-local latency telemetry without request data or PII."""

    def __init__(self, max_samples: int = 240) -> None:
        self._max_samples = max_samples
        self._samples: dict[str, deque[float]] = defaultdict(
            lambda: deque(maxlen=self._max_samples)
        )
        self._paths: dict[str, str] = {}
        self._lock = RLock()

    def record(self, method: str, path: str, elapsed_ms: float) -> None:
        key = _route_key(method, path)
        with self._lock:
            self._paths[key] = path
            self._samples[key].append(max(0.0, float(elapsed_ms)))

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            rows = []
            for key, samples in self._samples.items():
                values = list(samples)
                if not values:
                    continue
                path = self._paths.get(key, key.split(" ", 1)[-1])
                budget = _budget_ms(path)
                p50 = _percentile(values, 0.50)
                p95 = _percentile(values, 0.95)
                rows.append(
                    {
                        "route": key,
                        "samples": len(values),
                        "p50_ms": round(p50, 1),
                        "p95_ms": round(p95, 1),
                        "max_ms": round(max(values), 1),
                        "budget_ms": budget,
                        "within_budget": p95 <= budget,
                    }
                )
        rows.sort(key=lambda row: (not row["within_budget"], -row["p95_ms"], row["route"]))
        return {
            "contract": "dagflow.api_performance.v1",
            "window_samples_per_route": self._max_samples,
            "routes": rows,
        }


api_performance_collector = ApiPerformanceCollector()
