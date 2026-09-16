"""Shared guards for native desktop file dialogs.

The browser delegates local path selection to the backend.  A regular Python
installation may open Tk in a child interpreter, but a Nuitka onefile cannot:
``sys.executable`` is Dagflow itself, not a general-purpose Python binary.
Trying ``Dagflow.exe -c ...`` recursively starts the application and makes the
button appear frozen.  Packaged builds must go directly to the operating
system's native dialog implementation.
"""
from __future__ import annotations

import os
from pathlib import Path
import subprocess
import sys
from typing import Any


def is_packaged_desktop_runtime() -> bool:
    if str(os.environ.get("DAGFLOW_DESKTOP_PACKAGED") or "").strip() == "1":
        return True
    return Path(sys.executable).stem.casefold() in {"dagflow", "dagflow.exe"}


def can_spawn_python_tk_dialog() -> bool:
    """Return whether ``sys.executable -c`` is a real interpreter contract."""

    if is_packaged_desktop_runtime():
        return False
    stem = Path(sys.executable).stem.casefold()
    return stem.startswith("python") or stem.startswith("pypy")


def native_dialog_initial_directory(
    initial_path: str | None,
    *,
    fallback: Path | None = None,
) -> str:
    """Return an existing directory suitable for every native picker.

    File fields commonly pass their current file as the initial value. Tk and
    AppleScript expect a directory there, so normalize files to their parent
    and non-existing paths to the closest existing parent.
    """

    default = (fallback or Path.home()).expanduser()
    candidate = Path(initial_path).expanduser() if str(initial_path or "").strip() else default
    if candidate.is_file():
        candidate = candidate.parent
    elif not candidate.is_dir():
        candidate = candidate.parent if candidate.parent.is_dir() else default
    try:
        return str(candidate.resolve()) if candidate.is_dir() else ""
    except OSError:
        return str(candidate) if candidate.is_dir() else ""


def hidden_window_subprocess_kwargs() -> dict[str, Any]:
    """Avoid flashing a console while PowerShell owns a native dialog."""

    if os.name != "nt":
        return {}
    creation_flags = int(getattr(subprocess, "CREATE_NO_WINDOW", 0) or 0)
    return {"creationflags": creation_flags} if creation_flags else {}


def windows_dialog_environment(**values: Any) -> dict[str, str]:
    """Pass native-dialog values without appending them to ``-Command``.

    Windows PowerShell parses every token after ``-Command`` as PowerShell
    source. File filters contain pipes (``|``), and paths may contain spaces or
    shell metacharacters, so passing them as trailing command arguments can
    turn a harmless picker request into a parse error. Fixed environment keys
    keep every picker on one literal-data contract in packaged builds.
    """

    env = os.environ.copy()
    for key, value in values.items():
        normalized_key = "".join(character for character in str(key).upper() if character.isalnum() or character == "_")
        if not normalized_key:
            continue
        env[f"DAGFLOW_DIALOG_{normalized_key}"] = str(value or "")
    return env


def windows_owned_dialog_script(body: str) -> str:
    """Wrap a WinForms dialog in an invisible topmost owner window.

    Dagflow.exe is windowless and serves its UI in the browser. Calling
    ``ShowDialog()`` without an owner lets Windows place the native picker
    behind that browser window, leaving the HTTP request apparently frozen.
    A real WinForms owner gives every picker a deterministic modal/Z-order
    contract while remaining invisible and absent from the taskbar.
    """

    return (
        r"""
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
function Show-DagflowNativeDialog($dialog) {
  $owner = New-Object System.Windows.Forms.Form
  $owner.Text = "Dagflow"
  $owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
  $owner.ShowInTaskbar = $false
  $owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
  $owner.Size = New-Object System.Drawing.Size(1, 1)
  $owner.Opacity = 0
  $owner.TopMost = $true
  try {
    $owner.Show() | Out-Null
    $owner.Activate() | Out-Null
    [System.Windows.Forms.Application]::DoEvents() | Out-Null
    return $dialog.ShowDialog($owner)
  }
  finally {
    $owner.Close()
    $owner.Dispose()
  }
}
"""
        + body.strip()
        + "\n"
    )


def is_native_dialog_cancelled(
    returncode: int,
    *,
    system: str,
    stderr: str = "",
) -> bool:
    """Separate an intentional close from a native-dialog launch failure.

    Dagflow's Tk and PowerShell scripts reserve exit code 2 for cancellation.
    AppleScript reports the standard user-cancel error ``-128`` with code 1,
    while Linux dialog tools conventionally use code 1.  In particular, a
    PowerShell code 1 must remain visible to the UI instead of being mistaken
    for a user closing the picker.
    """

    if returncode == 2:
        return True
    normalized_system = str(system or "").strip().casefold()
    if returncode != 1:
        return False
    if normalized_system == "darwin":
        detail = str(stderr or "").casefold()
        return "-128" in detail or "user canceled" in detail or "user cancelled" in detail
    return normalized_system not in {"windows", "darwin"}
