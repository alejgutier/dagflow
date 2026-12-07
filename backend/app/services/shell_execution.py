"""Configuration and host policy for the Shell interpreter modes."""
from __future__ import annotations

from pathlib import Path
from typing import Any, Mapping

from dagflow.shell_runtime import batch_file_names, shell_interpreter, shell_mode

from ..config import settings
from .runtime_security import (
    SHELL_MAX_TOTAL_LENGTH,
    RuntimeSecurityError,
    ensure_path_allowed,
    parse_shell_commands,
    resolve_shell_command,
    shell_command_is_virtual,
)


def interpreter_modes_enabled() -> bool:
    # Keep the allowlisted command contract on shared installations unless
    # the operator explicitly enables running complete scripts.
    override = settings.execution_enable_shell_interpreters
    return settings.execution_enable_shell_commands and (
        settings.local_library_mode if override is None else override
    )


def batch_paths(config: Mapping[str, Any], *, owner_id: int | None = None) -> list[Path]:
    managed = (settings.workspaces_dir / "imported_batch_files").resolve()
    paths = []
    for name in batch_file_names(config):
        raw_path = Path(name).expanduser()
        if not raw_path.is_absolute():
            raise ValueError("Selecciona una ruta local absoluta para cada archivo .bat.")
        path = raw_path.resolve()
        if path.is_relative_to(managed):
            if owner_id is None or not path.is_relative_to(managed / str(owner_id)):
                raise RuntimeSecurityError("El archivo .bat importado no pertenece al dueño del flujo.")
        elif not settings.local_library_mode or settings.execution_allowed_cwd_roots_raw:
            path = ensure_path_allowed(path, label="Archivo .bat")
        if path.suffix.casefold() != ".bat" or not path.is_file():
            raise ValueError(f"No se encontró el archivo .bat: {name}")
        paths.append(path)
    return paths


def validate_shell_config(config: Mapping[str, Any]) -> None:
    mode = shell_mode(config)
    if mode == "protected":
        for command in parse_shell_commands(config.get("command")):
            if not shell_command_is_virtual(command):
                resolve_shell_command(command)
        return
    if mode == "batch":
        batch_file_names(config)
    else:
        command = config.get("command")
        if not isinstance(command, str) or not command.strip() or len(command) > SHELL_MAX_TOTAL_LENGTH:
            raise ValueError(f"Escribe un comando de hasta {SHELL_MAX_TOTAL_LENGTH} caracteres.")


def prepare_shell_interpreter(
    config: Mapping[str, Any], *, owner_id: int | None = None,
) -> tuple[Path, list[Path | None]]:
    validate_shell_config(config)
    if not interpreter_modes_enabled():
        raise RuntimeSecurityError("La ejecución con intérpretes está deshabilitada en este equipo.")
    mode = shell_mode(config)
    executable = shell_interpreter(mode)
    files = batch_paths(config, owner_id=owner_id) if mode == "batch" else [None]
    return executable, files
