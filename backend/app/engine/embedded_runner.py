"""Load isolated-runner source in source and compiled onefile runtimes."""
from __future__ import annotations

from pathlib import Path


def source_text(module_file: str, source_name: str, *, marker: str, label: str) -> str:
    engine_dir = Path(module_file).resolve().parent
    candidates = (engine_dir / source_name, engine_dir / f"{source_name}.txt")
    errors: list[str] = []
    for candidate in candidates:
        try:
            source = candidate.read_text(encoding="utf-8")
        except OSError as exc:
            errors.append(f"{candidate}: {exc}")
            continue
        if marker not in source:
            errors.append(f"{candidate}: contenido inválido")
            continue
        return source
    raise RuntimeError(
        f"Dagflow no encontró el runner embebido de {label}. " + " | ".join(errors)
    )


def materialize(
    module_file: str,
    source_name: str,
    destination_dir: Path,
    *,
    marker: str,
    label: str,
) -> Path:
    destination_dir.mkdir(parents=True, exist_ok=True)
    destination = destination_dir / source_name
    destination.write_text(
        source_text(module_file, source_name, marker=marker, label=label),
        encoding="utf-8",
    )
    return destination
