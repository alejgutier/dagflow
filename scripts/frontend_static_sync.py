"""Synchronize prepared UI bundles without rewriting identical files.

Only standard-library imports are used so setup.py can share this code before
Dagflow or its backend dependencies have been installed.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import tempfile


STATIC_MANIFEST = "dagflow-static-manifest.json"
IGNORED_METADATA = frozenset({".ds_store", "thumbs.db", "desktop.ini"})


class StaticSyncError(RuntimeError):
    """The bundle cannot be copied without losing its integrity."""


def file_digest(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _relative_path(value: str) -> Path:
    if not isinstance(value, str) or not value or "\\" in value or ":" in value:
        raise StaticSyncError(f"Ruta estática no válida: {value!r}")
    path = PurePosixPath(value)
    if not path.parts or path.is_absolute() or ".." in path.parts or str(path) != value:
        raise StaticSyncError(f"Ruta estática no válida: {value!r}")
    return Path(*path.parts)


def tree_snapshot(directory: Path, *, ignore_metadata: bool = True) -> dict:
    if directory.is_symlink():
        raise StaticSyncError(f"La carpeta estática no puede ser un enlace: {directory}")
    if not directory.exists():
        return {}
    if not directory.is_dir():
        raise StaticSyncError(f"La carpeta estática no es un directorio: {directory}")
    files = {}
    for path in sorted(directory.rglob("*")):
        relative = path.relative_to(directory)
        if path.is_symlink():
            raise StaticSyncError(f"No se admiten enlaces en el bundle: {relative}")
        if not path.is_file():
            continue
        if ignore_metadata and any(part.casefold() in IGNORED_METADATA for part in relative.parts):
            continue
        name = relative.as_posix()
        _relative_path(name)
        files[name] = {"bytes": path.stat().st_size, "sha256": file_digest(path)}
    return files


def _validated_snapshot(value: object) -> dict:
    if not isinstance(value, dict):
        raise StaticSyncError("La lista de archivos de la actualización no es válida.")
    result = {}
    for name, record in value.items():
        _relative_path(name)
        if (
            not isinstance(record, dict)
            or type(record.get("bytes")) is not int
            or record["bytes"] < 0
            or not re.fullmatch(r"[a-f0-9]{64}", str(record.get("sha256") or ""))
        ):
            raise StaticSyncError(f"Huella estática no válida: {name}")
        result[name] = {"bytes": record["bytes"], "sha256": record["sha256"]}
    return result


def validate_static_bundle(directory: Path) -> dict:
    try:
        manifest = json.loads((directory / STATIC_MANIFEST).read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as exc:
        raise StaticSyncError(f"No se pudo leer el manifiesto de {directory}: {exc}") from exc
    if not isinstance(manifest, dict) or not isinstance(manifest.get("files"), list):
        raise StaticSyncError(f"Manifiesto estático no válido en {directory}")
    expected = {}
    for record in manifest["files"]:
        if not isinstance(record, dict):
            raise StaticSyncError("Registro estático no válido.")
        name = record.get("path")
        _relative_path(name)
        if name in expected or name == STATIC_MANIFEST:
            raise StaticSyncError(f"Ruta duplicada o reservada en el manifiesto: {name}")
        expected.update(_validated_snapshot({name: record}))
    if "index.html" not in expected:
        raise StaticSyncError("El bundle no contiene index.html.")
    actual = tree_snapshot(directory)
    actual.pop(STATIC_MANIFEST, None)
    if actual != expected:
        raise StaticSyncError(f"Los archivos de {directory} no coinciden con su manifiesto.")
    digest = hashlib.sha256(json.dumps(
        manifest["files"], sort_keys=True, separators=(",", ":")
    ).encode("utf-8")).hexdigest()
    if digest != manifest.get("bundle_hash"):
        raise StaticSyncError(f"El hash del bundle de {directory} no coincide con su manifiesto.")
    return manifest


def _guard_directories(source: Path, destination: Path) -> None:
    if source.is_symlink() or destination.is_symlink():
        raise StaticSyncError("La sincronización estática no admite carpetas enlazadas.")
    source_root, destination_root = source.resolve(), destination.resolve()
    if (
        source_root == destination_root
        or source_root.is_relative_to(destination_root)
        or destination_root.is_relative_to(source_root)
    ):
        raise StaticSyncError("El origen y el destino estáticos deben ser carpetas separadas.")


def _changes(before: dict, after: dict) -> dict:
    common = before.keys() & after.keys()
    return {
        "added": sorted(after.keys() - before.keys()),
        "updated": sorted(name for name in common if before[name] != after[name]),
        "removed": sorted(before.keys() - after.keys()),
        "unchanged": sorted(name for name in common if before[name] == after[name]),
    }


def _copy_order(name: str) -> tuple:
    # Publish entry points after their dependencies exist.
    return (2 if name == STATIC_MANIFEST else 1 if name == "index.html" else 0, name)


def _atomic_copy(source: Path, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix=".dagflow-static-", dir=target.parent)
    os.close(descriptor)
    staging = Path(temporary)
    try:
        shutil.copy2(source, staging)
        os.replace(staging, target)
    finally:
        staging.unlink(missing_ok=True)


def _remove_empty_directories(directory: Path) -> None:
    for path in sorted(directory.rglob("*"), key=lambda item: len(item.parts), reverse=True):
        if path.is_dir() and not any(path.iterdir()):
            path.rmdir()


def _sync_files(source: Path, destination: Path) -> dict:
    _guard_directories(source, destination)
    wanted = tree_snapshot(source)
    previous = tree_snapshot(destination, ignore_metadata=False)
    report = _changes(previous, wanted)
    copies = report["added"] + report["updated"]
    # Resolve file/directory collisions only using paths already classified as
    # obsolete. Ordinary old chunks stay available until index.html is ready.
    obstacles = set()
    for name in copies:
        relative = _relative_path(name)
        target = destination / relative
        for old_name in report["removed"]:
            old_path = destination / _relative_path(old_name)
            if target.is_relative_to(old_path) or old_path.is_relative_to(target):
                obstacles.add(old_name)
    for name in sorted(obstacles):
        (destination / _relative_path(name)).unlink()
    if destination.exists():
        _remove_empty_directories(destination)
    destination.mkdir(parents=True, exist_ok=True)
    for name in sorted(copies, key=_copy_order):
        _atomic_copy(source / _relative_path(name), destination / _relative_path(name))
    for name in report["removed"]:
        if name not in obstacles:
            (destination / _relative_path(name)).unlink()
    _remove_empty_directories(destination)
    if tree_snapshot(destination, ignore_metadata=False) != wanted:
        raise StaticSyncError(f"La copia estática de {destination} no coincide con el origen.")
    return report


def sync_static_tree(source: Path, destination: Path) -> dict:
    """Leave identical files untouched and remove only obsolete bundle files."""
    validate_static_bundle(source)
    report = _sync_files(source, destination)
    validate_static_bundle(destination)
    return report
