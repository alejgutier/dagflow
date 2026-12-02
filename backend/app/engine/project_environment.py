"""Shared, non-mutating Python Project paths and requirements manifests."""
from __future__ import annotations

import hashlib
import os
import re
from dataclasses import dataclass, field
from pathlib import Path, PureWindowsPath


def venv_python(directory: Path) -> Path:
    # Do not resolve this symlink: bin/python may point at the system Python,
    # but invoking it through the venv is what selects its site-packages.
    return directory / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def resolve_venv(workdir: Path, configured: str | None) -> tuple[Path, bool]:
    raw = str(configured or "").strip()
    if not raw:
        return workdir / "venv", False
    candidate = Path(raw).expanduser()
    if not candidate.is_absolute():
        candidate = workdir / candidate
    try:
        return candidate.resolve(), True
    except OSError:
        return candidate, True


def is_python_launcher(command: str) -> bool:
    name = PureWindowsPath(command.strip("\"'")).name
    return bool(re.fullmatch(r"(?:pythonw?(?:\d+(?:\.\d+)*)?|pyw?)(?:\.exe)?", name, re.IGNORECASE))


def is_other_venv_path(value: str, workdir: Path, selected: Path) -> bool:
    """Detect environment paths inherited from the host or the project folder."""
    path = Path(value.strip('"')).expanduser()
    # Preserve the filename: an executable in a venv may symlink elsewhere.
    candidate = workdir / path
    try:
        candidate = candidate.parent.resolve() / candidate.name
        if candidate.is_relative_to(selected):
            return False
        known = {workdir / "venv", workdir / ".venv"}
        for key in ("VIRTUAL_ENV", "CONDA_PREFIX"):
            if root := os.environ.get(key):
                known.add(Path(root).expanduser())
        roots = candidate.parents if candidate.is_file() else (candidate, *candidate.parents)
        return any(root in known or (root / "pyvenv.cfg").is_file() or (root / "conda-meta").is_dir() for root in roots)
    except (OSError, RuntimeError):
        return False


@dataclass
class RequirementsManifest:
    fingerprint: str
    cacheable: bool = True
    requirements: list[tuple[str, bool]] = field(default_factory=list)
    incomplete: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    files: int = 0


_INCLUDE = re.compile(r"^(?:--(requirement|constraint)(?:\s+|=)|-(r|c)\s*)(.+)$")


def read_requirements(path: Path) -> RequirementsManifest:
    """Read pip's local -r/-c graph without contacting package indexes.

    Unknown pip constructs remain unverified instead of becoming false errors.
    The simple-file digest retains the existing cache contract; includes extend
    it with their resolved paths, bytes and missing-file state.
    """
    result = RequirementsManifest(fingerprint="")
    records: list[tuple[str, bytes]] = []
    seen: set[tuple[str, bool]] = set()
    active: set[str] = set()
    total_bytes = 0

    def visit(current: Path, constraint: bool = False) -> None:
        nonlocal total_bytes
        try:
            identity = str(current.resolve())
        except (OSError, RuntimeError):
            result.errors.append("No se pudo resolver una ruta de requisitos; revisa sus enlaces.")
            result.cacheable = False
            return
        if identity in active:
            result.errors.append(f"Inclusión circular en {current.name}.")
            return
        if (identity, constraint) in seen:
            return
        if len(seen) >= 64:
            result.incomplete.append("Más de 64 archivos de requisitos; revisión parcial.")
            result.cacheable = False
            return
        seen.add((identity, constraint))
        try:
            if current.stat().st_size + total_bytes > 8 * 1024 * 1024:
                result.incomplete.append("Los archivos de requisitos superan 8 MB; revisión parcial.")
                result.cacheable = False
                return
            content = current.read_bytes()
        except OSError:
            records.append((identity, b"\0missing\0"))
            result.errors.append(f"No se puede leer el archivo de requisitos {current.name}.")
            return
        total_bytes += len(content)
        result.files += 1
        records.append((identity, content))
        try:
            text = content.decode("utf-8-sig")
        except UnicodeDecodeError:
            result.incomplete.append(f"{current.name}: codificación no UTF-8; lo validará pip.")
            result.cacheable = False
            return
        active.add(identity)
        try:
            for raw in re.sub(r"\\\r?\n", "", text).splitlines():
                line = re.sub(r"\s+#.*$", "", raw).strip()
                if not line or line.startswith("#"):
                    continue
                include = _INCLUDE.match(line)
                if include:
                    value = os.path.expandvars(include[3].strip().strip("\"'"))
                    if "://" in value or "${" in value:
                        result.incomplete.append(f"{current.name}: inclusión remota o variable sin resolver.")
                        result.cacheable = False
                        continue
                    child = Path(value).expanduser()
                    visit(child if child.is_absolute() else current.parent / child,
                          constraint or include[1] == "constraint" or include[2] == "c")
                elif line.startswith(("-e", "--editable")):
                    result.incomplete.append(f"{current.name}: dependencia editable; la validará pip.")
                elif line.startswith("-"):
                    # Index/auth options are never returned in diagnostics.
                    continue
                else:
                    requirement = re.split(r"\s+--hash[=\s]", line, maxsplit=1)[0].strip()
                    result.requirements.append((requirement, constraint))
        finally:
            active.remove(identity)

    visit(path)
    result.cacheable = result.cacheable and not result.errors
    if len(records) == 1 and not result.incomplete and not result.errors:
        result.fingerprint = hashlib.sha256(records[0][1]).hexdigest()
    else:
        digest = hashlib.sha256(b"dagflow-requirements-graph-v1\0")
        for identity, content in records:
            digest.update(identity.encode("utf-8"))
            digest.update(b"\0" + hashlib.sha256(content).digest())
        # Never reuse a successful dependency cache for a partially read graph.
        for message in result.errors + result.incomplete:
            digest.update(message.encode("utf-8"))
        result.fingerprint = digest.hexdigest()
    return result
