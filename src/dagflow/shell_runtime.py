"""Interpreter launch contracts shared by the canvas and portable projects."""
from __future__ import annotations

import base64
import os
import subprocess
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Iterator, Mapping, Any

SHELL_MODES = ("protected", "cmd", "powershell", "bash", "batch")
MAX_BATCH_FILES = 25


def shell_mode(config: Mapping[str, Any]) -> str:
    mode = config.get("shell_mode", "protected")
    if mode not in SHELL_MODES:
        raise ValueError("Modo de ejecución Shell no válido.")
    return mode


def batch_file_names(config: Mapping[str, Any]) -> list[str]:
    files = config.get("batch_files")
    if not isinstance(files, list) or not files or len(files) > MAX_BATCH_FILES:
        raise ValueError(f"Selecciona entre 1 y {MAX_BATCH_FILES} archivos .bat.")
    if any(not isinstance(path, str) or Path(path).suffix.casefold() != ".bat" for path in files):
        raise ValueError("La lista solo admite rutas a archivos .bat.")
    return files


def shell_interpreter(mode: str) -> Path:
    if os.name == "nt":
        system = Path(os.environ.get("SystemRoot") or r"C:\Windows") / "System32"
        if mode in {"cmd", "batch"}:
            candidates = [system / "cmd.exe"]
        elif mode == "powershell":
            candidates = [system / "WindowsPowerShell/v1.0/powershell.exe"]
            programs = os.environ.get("ProgramW6432") or os.environ.get("ProgramFiles")
            if programs:
                candidates.insert(0, Path(programs) / "PowerShell/7/pwsh.exe")
        else:
            candidates = []
    elif mode == "bash":
        candidates = [Path("/bin/bash"), Path("/usr/bin/bash")]
    elif mode == "powershell":
        candidates = [Path(directory) / "pwsh" for directory in
                      ("/usr/bin", "/usr/local/bin", "/opt/homebrew/bin", "/opt/microsoft/powershell/7")]
    else:
        candidates = []
    for path in candidates:
        if path.is_absolute() and path.is_file() and os.access(path, os.X_OK):
            return path
    raise ValueError(f"El intérprete para {mode} no está disponible en el equipo ejecutor.")


@contextmanager
def interpreter_command(
    mode: str,
    executable: Path,
    *,
    command: str = "",
    batch_file: Path | None = None,
) -> Iterator[tuple[list[str] | str, dict[str, str]]]:
    if mode == "powershell":
        # Keep multiline input out of Windows' command-line length limit.
        bootstrap = (
            "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n"
            "$ErrorActionPreference = 'Stop'\n"
            "$source = [IO.File]::ReadAllText($env:DAGFLOW_POWERSHELL_SCRIPT)\n"
            "& ([ScriptBlock]::Create($source))\n"
            "if ($null -ne $LASTEXITCODE) { exit $LASTEXITCODE }\n"
        )
        encoded = base64.b64encode(bootstrap.encode("utf-16-le")).decode("ascii")
        with TemporaryDirectory(prefix="dagflow-powershell-") as directory:
            script_path = Path(directory) / "commands.ps1"
            script_path.write_text(command, encoding="utf-8")
            yield [str(executable), "-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], {
                "DAGFLOW_POWERSHELL_SCRIPT": str(script_path),
            }
    elif mode == "bash":
        yield [str(executable), "--noprofile", "--norc", "-c", command], {"BASH_ENV": ""}
    elif mode in {"cmd", "batch"}:
        # cmd.exe uses its own quoting rules. Expand the path from the
        # environment inside quotes, independently of the script's content.
        launcher = subprocess.list2cmdline([str(executable), "/D", "/V:OFF", "/S", "/C"])
        invocation = launcher + ' ""%DAGFLOW_CMD_SCRIPT%""'
        if batch_file is not None:
            yield invocation, {"DAGFLOW_CMD_SCRIPT": str(batch_file)}
            return
        with TemporaryDirectory(prefix="dagflow-cmd-") as directory:
            script_path = Path(directory) / "commands.cmd"
            script_path.write_bytes(("@echo off\nchcp 65001 >nul\n" + command.replace("\r\n", "\n") + "\n")
                                    .replace("\n", "\r\n").encode("utf-8"))
            yield invocation, {"DAGFLOW_CMD_SCRIPT": str(script_path)}
    else:
        raise ValueError("Selecciona un intérprete Shell para ejecutar sentencias.")
