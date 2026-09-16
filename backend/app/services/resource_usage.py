from __future__ import annotations

import sys
import threading
import time
from dataclasses import dataclass, field
from typing import Any

try:  # pragma: no cover - availability depends on the runtime image.
    import psutil  # type: ignore
except Exception:  # pragma: no cover
    psutil = None  # type: ignore

try:
    import resource
except Exception:  # pragma: no cover - Windows fallback.
    resource = None  # type: ignore


def _ru_maxrss_bytes(value: int) -> int:
    if value <= 0:
        return 0
    # macOS reports bytes; Linux reports KiB.
    return int(value if sys.platform == "darwin" else value * 1024)


def _usage_cpu_seconds(who: int) -> float | None:
    if resource is None:
        return None
    try:
        usage = resource.getrusage(who)
    except Exception:
        return None
    return float(getattr(usage, "ru_utime", 0.0) or 0.0) + float(getattr(usage, "ru_stime", 0.0) or 0.0)


def _usage_peak_rss_bytes(who: int) -> int | None:
    if resource is None:
        return None
    try:
        usage = resource.getrusage(who)
    except Exception:
        return None
    return _ru_maxrss_bytes(int(getattr(usage, "ru_maxrss", 0) or 0))


def _thread_cpu_seconds() -> float | None:
    if resource is None or not hasattr(resource, "RUSAGE_THREAD"):
        return None
    return _usage_cpu_seconds(resource.RUSAGE_THREAD)


@dataclass
class NodeResourceSampler:
    interval_seconds: float = 0.25
    _stop_event: threading.Event = field(default_factory=threading.Event, init=False)
    _thread: threading.Thread | None = field(default=None, init=False)
    _started_at: float = field(default=0.0, init=False)
    _process_cpu_start: float | None = field(default=None, init=False)
    _children_cpu_start: float | None = field(default=None, init=False)
    _thread_cpu_start: float | None = field(default=None, init=False)
    _peak_rss_bytes: int = field(default=0, init=False)
    _peak_children_rss_bytes: int = field(default=0, init=False)
    _cpu_percent_samples: list[float] = field(default_factory=list, init=False)
    _sampler: str = field(default="resource", init=False)
    _psutil_process: Any | None = field(default=None, init=False)
    _psutil_children_by_pid: dict[int, Any] = field(default_factory=dict, init=False)

    def start(self) -> None:
        self._started_at = time.monotonic()
        self._process_cpu_start = _usage_cpu_seconds(resource.RUSAGE_SELF) if resource is not None else None
        self._children_cpu_start = _usage_cpu_seconds(resource.RUSAGE_CHILDREN) if resource is not None else None
        self._thread_cpu_start = _thread_cpu_seconds()
        fallback_peak = _usage_peak_rss_bytes(resource.RUSAGE_SELF) if resource is not None else None
        if fallback_peak:
            self._peak_rss_bytes = max(self._peak_rss_bytes, fallback_peak)
        if psutil is None:
            return
        self._sampler = "psutil"
        try:
            self._psutil_process = psutil.Process()
            self._psutil_process.cpu_percent(None)
            for child in self._psutil_process.children(recursive=True):
                try:
                    self._psutil_children_by_pid[int(child.pid)] = child
                    child.cpu_percent(None)
                except Exception:
                    continue
        except Exception:
            self._sampler = "resource"
            return
        self._thread = threading.Thread(target=self._run, name="dagflow-node-resource-sampler", daemon=True)
        self._thread.start()

    def _run(self) -> None:
        while not self._stop_event.wait(self.interval_seconds):
            self._sample_psutil()

    def _sample_psutil(self) -> None:
        if psutil is None:
            return
        try:
            process = self._psutil_process or psutil.Process()
            self._psutil_process = process
            children = []
            for child in process.children(recursive=True):
                try:
                    pid = int(child.pid)
                except Exception:
                    continue
                existing = self._psutil_children_by_pid.get(pid)
                if existing is None:
                    self._psutil_children_by_pid[pid] = child
                    try:
                        child.cpu_percent(None)
                    except Exception:
                        pass
                    existing = child
                children.append(existing)
            live_child_pids = {int(getattr(child, "pid", 0) or 0) for child in children}
            self._psutil_children_by_pid = {
                pid: child for pid, child in self._psutil_children_by_pid.items() if pid in live_child_pids
            }
            processes = [process, *children]
            total_rss = 0
            children_rss = 0
            cpu_percent = 0.0
            for index, item in enumerate(processes):
                try:
                    rss = int(item.memory_info().rss)
                    cpu_percent += float(item.cpu_percent(None) or 0.0)
                except Exception:
                    continue
                total_rss += rss
                if index > 0:
                    children_rss += rss
            if total_rss > 0:
                self._peak_rss_bytes = max(self._peak_rss_bytes, total_rss)
            if children_rss > 0:
                self._peak_children_rss_bytes = max(self._peak_children_rss_bytes, children_rss)
            if cpu_percent >= 0:
                self._cpu_percent_samples.append(round(cpu_percent, 3))
        except Exception:
            return

    def stop(self) -> dict[str, Any]:
        self._stop_event.set()
        if self._thread is not None:
            self._thread.join(timeout=max(0.1, self.interval_seconds * 2))
            self._sample_psutil()
        wall_seconds = max(0.0, time.monotonic() - self._started_at) if self._started_at else 0.0
        process_cpu_end = _usage_cpu_seconds(resource.RUSAGE_SELF) if resource is not None else None
        children_cpu_end = _usage_cpu_seconds(resource.RUSAGE_CHILDREN) if resource is not None else None
        thread_cpu_end = _thread_cpu_seconds()
        fallback_peak = _usage_peak_rss_bytes(resource.RUSAGE_SELF) if resource is not None else None
        if fallback_peak:
            self._peak_rss_bytes = max(self._peak_rss_bytes, fallback_peak)

        cpu_seconds = None
        if process_cpu_end is not None and self._process_cpu_start is not None:
            cpu_seconds = max(0.0, process_cpu_end - self._process_cpu_start)
            if children_cpu_end is not None and self._children_cpu_start is not None:
                cpu_seconds += max(0.0, children_cpu_end - self._children_cpu_start)
        thread_cpu_seconds = None
        if thread_cpu_end is not None and self._thread_cpu_start is not None:
            thread_cpu_seconds = max(0.0, thread_cpu_end - self._thread_cpu_start)

        avg_cpu_percent = None
        peak_cpu_percent = None
        if self._cpu_percent_samples:
            avg_cpu_percent = round(sum(self._cpu_percent_samples) / len(self._cpu_percent_samples), 2)
            peak_cpu_percent = round(max(self._cpu_percent_samples), 2)
        elif cpu_seconds is not None and wall_seconds > 0:
            avg_cpu_percent = round((cpu_seconds / wall_seconds) * 100, 2)
            peak_cpu_percent = avg_cpu_percent

        return {
            "resource_sampler": self._sampler,
            "resource_scope": "process_tree" if self._sampler == "psutil" else "process",
            "resource_wall_seconds": round(wall_seconds, 3),
            "resource_cpu_seconds": round(cpu_seconds, 3) if cpu_seconds is not None else None,
            "resource_thread_cpu_seconds": round(thread_cpu_seconds, 3) if thread_cpu_seconds is not None else None,
            "resource_cpu_percent_avg": avg_cpu_percent,
            "resource_cpu_percent_peak": peak_cpu_percent,
            "resource_peak_rss_bytes": int(self._peak_rss_bytes or 0) or None,
            "resource_peak_children_rss_bytes": int(self._peak_children_rss_bytes or 0) or None,
            "resource_sample_count": len(self._cpu_percent_samples),
        }
