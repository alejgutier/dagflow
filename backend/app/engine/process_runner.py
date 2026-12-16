"""Subprocess runner that streams stdout/stderr line-by-line to a callback.

The callback signature is `on_line(stream: str, line: str)` where `stream`
is one of "stdout" | "stderr" | "system".
"""
from __future__ import annotations

import codecs
import locale
import os
import re
import signal
import subprocess
import threading
import time
from pathlib import Path
from queue import Empty, Queue
from typing import BinaryIO, Callable, Dict, List, Optional

from ..services.runtime_security import sanitize_log_line


LogFn = Callable[[str, str], None]
LogBatchFn = Callable[[list[tuple[str, str]]], None]

PASSWORD_PROMPT_RE = re.compile(
    r"(?:^|[\s>])"
    r"(?:[^\r\n:]{0,96}\s+)?"
    r"(password|passphrase|contrase(?:ñ|n)a|clave|secreto|secret|token|api\s*key|apikey|credential|credencial|pin)"
    r"(?:\s+[^\r\n:]{0,96})?"
    r"\s*[:：]\s*$",
    re.IGNORECASE,
)
_CANCEL_GRACE_SECONDS = 1.5
_STDIN_CLOSE_GRACE_SECONDS = 0.25
_INTERACTIVE_IDLE_NOTICE_SECONDS = 45.0
_TERMINAL_PROGRESS_INTERVAL_SECONDS = 0.18
_PARTIAL_LINE_FLUSH_SECONDS = 0.18
_ANSI_CONTROL_RE = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")
_ANSI_ERASE_LINE_RE = re.compile(r"\x1b\[[0-2]?K")
_LOG_QUEUE_CAPACITY = 4096
_LOG_DRAIN_BATCH_SIZE = 512


def hidden_subprocess_kwargs(*, new_process_group: bool = False) -> dict:
    """Return platform flags for a silent Windows child process.

    Dagflow's desktop host has no console of its own.  Without
    ``CREATE_NO_WINDOW``, launching a console Python (venv, pip or an isolated
    runner) makes Windows create a foreground terminal even though stdout and
    stderr are piped.  Keep process-group isolation when requested so
    cancellation semantics remain unchanged.
    """

    if os.name != "nt":
        return {}
    creation_flags = int(getattr(subprocess, "CREATE_NO_WINDOW", 0) or 0)
    if new_process_group:
        creation_flags |= int(getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0) or 0)
    return {"creationflags": creation_flags} if creation_flags else {}


def _process_group_kwargs() -> dict:
    if os.name == "nt":
        return hidden_subprocess_kwargs(new_process_group=True)
    return {"start_new_session": True}


def run_subprocess(
    cmd: List[str] | str,
    *,
    cwd: Optional[Path] = None,
    env: Optional[Dict[str, str]] = None,
    stdin_text: Optional[str] = None,
    stdin_fallback_seconds: Optional[float] = None,
    stdin_close_after_send_seconds: Optional[float] = _STDIN_CLOSE_GRACE_SECONDS,
    timeout: Optional[int] = None,
    on_line: Optional[LogFn] = None,
    on_batch: Optional[LogBatchFn] = None,
    cancel_event: Optional[threading.Event] = None,
    log_command: bool = True,
    stdin_disabled: bool = False,
) -> int:
    """Run `cmd` and stream its output to `on_line`. Returns the exit code.

    If `cancel_event` is set during execution, the process is terminated.
    If `timeout` (seconds) is reached, the process is terminated and a system
    log line is emitted. Every callback is delivered on the calling thread so
    consumers may safely use thread-affine execution state. With `on_line`
    and `on_batch` set, pipe output is delivered in batches.
    """
    full_env = os.environ.copy()
    if env:
        full_env.update(env)
    full_env.setdefault("PYTHONUNBUFFERED", "1")
    full_env.setdefault("PYTHONUTF8", "1")
    full_env.setdefault("PYTHONIOENCODING", "utf-8:replace")
    stdio_encoding = _stdio_encoding(full_env)
    callback_thread_id = threading.get_ident()
    pending_logs: Queue[tuple[str, str]] = Queue(maxsize=_LOG_QUEUE_CAPACITY)

    def _deliver_log(stream: str, line: str) -> None:
        if on_line:
            on_line(stream, line)

    def _log(stream: str, line: str) -> None:
        if not on_line:
            return
        sanitized = sanitize_log_line(
            line,
            [stdin_text, stdin_text.strip() if stdin_text else None],
        )
        if threading.get_ident() == callback_thread_id:
            _deliver_log(stream, sanitized)
            return
        # Pipe readers must never call execution callbacks directly: callbacks
        # may own a SQLAlchemy session or other thread-affine state. A bounded
        # queue preserves backpressure when a child emits output very quickly.
        pending_logs.put((stream, sanitized))

    def _drain_logs(limit: int = _LOG_DRAIN_BATCH_SIZE) -> int:
        delivered = 0
        batch: list[tuple[str, str]] = []
        while delivered < limit:
            try:
                stream, line = pending_logs.get_nowait()
            except Empty:
                break
            if on_batch is None:
                _deliver_log(stream, line)
            else:
                batch.append((stream, line))
            delivered += 1
        if on_batch is not None and batch:
            on_batch(batch)
        return delivered

    if on_line and log_command:
        rendered = cmd if isinstance(cmd, str) else " ".join(cmd)
        _log("system", f"[dagflow] $ {rendered}")
        if cwd:
            _log("system", f"[dagflow] cwd: {cwd}")

    try:
        popen_kwargs = {
            "cwd": str(cwd) if cwd else None,
            "env": full_env,
            "stdin": subprocess.DEVNULL if stdin_disabled else (subprocess.PIPE if stdin_text is not None else None),
            "stdout": subprocess.PIPE,
            "stderr": subprocess.PIPE,
            "text": False,
            "bufsize": 0,
            **_process_group_kwargs(),
        }
        process = subprocess.Popen(cmd, **popen_kwargs)
    except FileNotFoundError as exc:
        if on_line:
            _log("stderr", f"[dagflow] command not found: {exc}")
        return 127
    except OSError as exc:
        if on_line:
            _log("stderr", f"[dagflow] could not start command: {exc}")
        return 126

    stdin_sent = threading.Event()
    stdin_closed = threading.Event()
    stdin_lock = threading.Lock()
    last_output_at = time.monotonic()
    idle_notice_sent = False

    def _close_stdin_later() -> None:
        if process.stdin is None or stdin_closed.is_set():
            return
        delay = stdin_close_after_send_seconds
        if delay is None or delay < 0:
            return

        def _close() -> None:
            if delay:
                time.sleep(delay)
            with stdin_lock:
                if stdin_closed.is_set() or process.stdin is None or process.stdin.closed:
                    return
                try:
                    process.stdin.close()
                except Exception:
                    pass
                finally:
                    stdin_closed.set()

        threading.Thread(target=_close, daemon=True).start()

    def _send_stdin(reason: str) -> None:
        if stdin_text is None or process.stdin is None or stdin_sent.is_set():
            return
        with stdin_lock:
            if stdin_sent.is_set():
                return
            try:
                if on_line and reason:
                    _log("system", reason)
                payload = stdin_text.encode(stdio_encoding, errors="replace")
                process.stdin.write(payload)
                process.stdin.flush()
            except BrokenPipeError:
                pass
            finally:
                stdin_sent.set()
                _close_stdin_later()

    def _terminal_reader(stream: BinaryIO, name: str) -> None:
        nonlocal last_output_at
        decoder = codecs.getincrementaldecoder(stdio_encoding)(errors="replace")
        reader_lock = threading.Lock()
        buffer = ""
        recent = ""
        skip_prompt_padding = False
        last_replace_line = ""
        last_replace_at = 0.0
        partial_visible = False
        last_partial_at = 0.0
        replace_mode = False
        pending_cr = False
        partial_timer: Optional[threading.Timer] = None
        partial_due_at = 0.0

        def _emit(line: str, *, replace: bool = False, force: bool = False) -> None:
            nonlocal last_replace_line, last_replace_at
            if not on_line:
                return
            redraw = bool(_ANSI_ERASE_LINE_RE.search(line))
            line = _ANSI_ERASE_LINE_RE.sub("", line)
            if not _ANSI_CONTROL_RE.sub("", line):
                return
            replace = replace or redraw
            if replace:
                now = time.monotonic()
                if (
                    not force
                    and line == last_replace_line
                    and now - last_replace_at < _TERMINAL_PROGRESS_INTERVAL_SECONDS
                ):
                    return
                last_replace_line = line
                last_replace_at = now
                _log(name, "\r" + line)
                return
            last_replace_line = ""
            _log(name, line)

        def _emit_partial(*, force: bool = False) -> None:
            nonlocal partial_visible, last_partial_at
            if not buffer or pending_cr:
                return
            # Dagflow machine frames are atomic JSON lines. Emitting a chunk
            # before its newline can make a valid checkpoint look like broken
            # JSON when the OS splits a long line across pipe reads.
            if buffer.lstrip().startswith("::dagflow:"):
                return
            now = time.monotonic()
            if not force and now - last_partial_at < _PARTIAL_LINE_FLUSH_SECONDS:
                return
            # The first partial chunk starts a new terminal row. Later chunks
            # redraw that same row. Marking the first chunk as a replacement
            # would incorrectly overwrite the previous completed log line.
            _emit(buffer, replace=partial_visible, force=force)
            partial_visible = True
            last_partial_at = now

        def _flush_partial_when_idle() -> None:
            nonlocal partial_timer
            with reader_lock:
                if not buffer or pending_cr:
                    partial_timer = None
                    return
                remaining = partial_due_at - time.monotonic()
                if remaining > 0:
                    partial_timer = threading.Timer(remaining, _flush_partial_when_idle)
                    partial_timer.daemon = True
                    partial_timer.start()
                    return
                partial_timer = None
                _emit_partial(force=True)

        def _schedule_partial() -> None:
            nonlocal partial_timer, partial_due_at
            if not buffer or pending_cr or buffer.lstrip().startswith("::dagflow:"):
                return
            # A Python print can reach the pipe in several tiny writes when
            # unbuffered. Wait for a brief idle period before painting an
            # incomplete row; complete lines remain atomic in persisted logs.
            partial_due_at = time.monotonic() + _PARTIAL_LINE_FLUSH_SECONDS
            if partial_timer is None:
                partial_timer = threading.Timer(_PARTIAL_LINE_FLUSH_SECONDS, _flush_partial_when_idle)
                partial_timer.daemon = True
                partial_timer.start()

        def _consume(text: str) -> None:
            nonlocal buffer, recent, skip_prompt_padding, replace_mode, pending_cr
            nonlocal partial_visible, last_partial_at

            def _finish_line() -> None:
                nonlocal buffer, recent, replace_mode, partial_visible, last_partial_at
                if buffer:
                    final_replace = replace_mode or partial_visible
                    _emit(buffer, replace=final_replace, force=final_replace)
                buffer = ""
                recent = ""
                replace_mode = False
                partial_visible = False
                last_partial_at = 0.0

            for char in text:
                if pending_cr:
                    pending_cr = False
                    if char == "\n":
                        # Windows-style CRLF is a normal newline, not terminal
                        # progress replacement.
                        _finish_line()
                        continue
                    # A bare CR means "return carriage and redraw this row".
                    _finish_line()
                    replace_mode = True

                if skip_prompt_padding and char in (" ", "\t"):
                    continue
                skip_prompt_padding = False
                if char == "\r":
                    pending_cr = True
                    continue
                if char == "\n":
                    _finish_line()
                    continue
                if char == "\b":
                    buffer = buffer[:-1]
                    recent = recent[:-1]
                    continue
                buffer += char
                recent = (recent + char)[-240:]
                if stdin_text is not None and PASSWORD_PROMPT_RE.search(_ANSI_CONTROL_RE.sub("", recent)):
                    if buffer:
                        _emit(buffer, replace=replace_mode, force=True)
                    buffer = ""
                    recent = ""
                    replace_mode = False
                    partial_visible = False
                    last_partial_at = 0.0
                    skip_prompt_padding = True
                    _send_stdin("[dagflow] Secret Vault password sent to process prompt")

            _schedule_partial()

        try:
            while True:
                chunk = stream.read(1024)
                if not chunk:
                    break
                last_output_at = time.monotonic()
                with reader_lock:
                    _consume(decoder.decode(chunk, final=False))
            with reader_lock:
                _consume(decoder.decode(b"", final=True))
                if partial_timer is not None:
                    partial_timer.cancel()
                    partial_timer = None
                if pending_cr:
                    pending_cr = False
                    if buffer:
                        final_replace = replace_mode or partial_visible
                        _emit(buffer, replace=final_replace, force=final_replace)
                    buffer = ""
                    recent = ""
                    replace_mode = False
                if buffer:
                    final_replace = replace_mode or partial_visible
                    _emit(buffer, replace=final_replace, force=final_replace)
                    buffer = ""
        finally:
            try:
                stream.close()
            except Exception:
                pass

    if stdin_text is not None and stdin_fallback_seconds is not None and stdin_fallback_seconds >= 0:
        # Some scripts call input()/getpass() before printing or flushing a prompt.
        # The fallback writes the password with Enter. We then close stdin shortly
        # after the write so scripts that read until EOF do not wait forever.
        def _fallback_stdin() -> None:
            time.sleep(stdin_fallback_seconds)
            if process.poll() is None:
                _send_stdin("[dagflow] Secret Vault password sent to stdin")

        threading.Thread(target=_fallback_stdin, daemon=True).start()

    out_thread = threading.Thread(target=_terminal_reader, args=(process.stdout, "stdout"), daemon=True)
    err_thread = threading.Thread(target=_terminal_reader, args=(process.stderr, "stderr"), daemon=True)
    out_thread.start()
    err_thread.start()

    deadline = time.monotonic() + timeout if timeout and timeout > 0 else None
    poll_interval = 0.05

    try:
        while True:
            _drain_logs(_LOG_DRAIN_BATCH_SIZE)
            if cancel_event is not None and cancel_event.is_set():
                if on_line:
                    _log("system", "[dagflow] cancellation requested, terminating ...")
                _terminate(process, _log if on_line else None)
                break

            if deadline is not None and time.monotonic() > deadline:
                if on_line:
                    _log("system", f"[dagflow] timeout after {timeout}s, terminating ...")
                _terminate(process, _log if on_line else None)
                break

            ret = process.poll()
            if ret is not None:
                break
            if (
                stdin_text is not None
                and stdin_sent.is_set()
                and not idle_notice_sent
                and time.monotonic() - last_output_at > _INTERACTIVE_IDLE_NOTICE_SECONDS
            ):
                idle_notice_sent = True
                _log(
                    "system",
                    "[dagflow] Process is still running after password injection; "
                    "waiting for completion or timeout.",
                )
            time.sleep(poll_interval)
    finally:
        if process.stdin is not None and not process.stdin.closed:
            try:
                process.stdin.close()
            except Exception:
                pass
        # Keep draining while readers reach EOF. This avoids deadlocking a
        # verbose child whose reader is applying queue backpressure.
        while out_thread.is_alive() or err_thread.is_alive():
            _drain_logs(_LOG_DRAIN_BATCH_SIZE)
            out_thread.join(timeout=0.01)
            err_thread.join(timeout=0.01)
        while _drain_logs() == _LOG_DRAIN_BATCH_SIZE:
            pass

    return process.returncode if process.returncode is not None else -1


def _stdio_encoding(env: Dict[str, str]) -> str:
    configured = env.get("PYTHONIOENCODING") or ""
    if configured:
        encoding = configured.split(":", 1)[0].strip()
        if encoding:
            return encoding
    return locale.getpreferredencoding(False) or "utf-8"


def _terminate(process: subprocess.Popen, on_line: Optional[LogFn]) -> None:
    """Terminate the process tree quickly while giving it a tiny cleanup window."""
    if process.poll() is not None:
        return

    def _log(message: str) -> None:
        if on_line:
            on_line("system", message)

    try:
        if os.name == "nt":
            ctrl_break = getattr(signal, "CTRL_BREAK_EVENT", None)
            if ctrl_break is not None:
                try:
                    process.send_signal(ctrl_break)
                except Exception:
                    process.terminate()
            else:
                process.terminate()
        else:
            try:
                os.killpg(process.pid, signal.SIGTERM)
            except Exception:
                process.terminate()
    except Exception as exc:
        _log(f"[dagflow] terminate failed: {exc}")

    try:
        process.wait(timeout=_CANCEL_GRACE_SECONDS)
    except subprocess.TimeoutExpired:
        _log("[dagflow] process did not exit quickly, killing ...")
        try:
            if os.name == "nt":
                process.kill()
            else:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except Exception:
                    process.kill()
        except Exception as exc:
            _log(f"[dagflow] kill failed: {exc}")
        try:
            process.wait(timeout=2)
        except Exception:
            pass
