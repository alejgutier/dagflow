#!/usr/bin/env python3
r"""Construye las ediciones de escritorio de Dagflow con Nuitka.

El script es deliberadamente conservador: no instala ni actualiza paquetes a
menos que se solicite de forma explicita. Sin argumentos abre la interfaz
PyQt6. El flujo automatizado recomendado en Windows es:

    .venv\Scripts\python empaquetar_dagflow.py --doctor
    .venv\Scripts\python empaquetar_dagflow.py onefile
    .venv\Scripts\python empaquetar_dagflow.py standalone

``onefile`` usa el MinGW64 administrado por Nuitka en Windows y publica de
forma atomica solamente ``Dagflow.exe``. No requiere MSVC, Inno Setup ni
permisos de administrador.

``standalone`` publica una carpeta autocontenida que evita la extracción del
payload al iniciar. Es la edición recomendada para una instalación fija y
``onefile`` continúa siendo la alternativa portable de un solo archivo.
"""

from __future__ import annotations

import argparse
import ast
from dataclasses import dataclass
from datetime import datetime
import hashlib
from importlib import metadata
import importlib.util
import json
import os
from pathlib import Path
import platform
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import uuid


ROOT = Path(__file__).resolve().parent
BUILD_REQUIREMENTS = ROOT / "requirements-build.txt"
RUNTIME_REQUIREMENTS = ROOT / "backend" / "requirements.txt"
ENTRYPOINT = ROOT / "scripts" / "dagflow_desktop_entry.py"
PYTHON_OPERATION_RUNTIME_SOURCE = ROOT / "backend" / "app" / "engine" / "python_operation_runtime.py"
SPARKY_RUNNER_SOURCE = ROOT / "backend" / "app" / "engine" / "sparky_runner.py"
MODEL_SCORING_RUNNER_SOURCE = ROOT / "backend" / "app" / "engine" / "model_scoring_runner.py"
STATIC_DIR = ROOT / "src" / "dagflow" / "static"
STATIC_MANIFEST = STATIC_DIR / "dagflow-static-manifest.json"
IGNORED_STATIC_METADATA = frozenset({".ds_store", "thumbs.db", "desktop.ini"})
STATIC_IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico", ".bmp"}
STATIC_TEXT_SUFFIXES = {".css", ".html", ".js", ".json", ".map", ".svg", ".txt"}
DEFAULT_OUTPUT = ROOT / "exports" / "desktop" / "release"
DEFAULT_STANDALONE_OUTPUT = ROOT / "exports" / "desktop" / "standalone"
EXECUTABLE_BASENAME = "Dagflow"
SUPPORTED_NUITKA_VERSION = (4, 1, 3)

REQUIRED_IMPORTS = {
    "fastapi": "fastapi",
    "uvicorn": "uvicorn",
    "sqlalchemy": "sqlalchemy",
    "pydantic": "pydantic",
    "pydantic_settings": "pydantic-settings",
    "apscheduler": "apscheduler",
    "multipart": "python-multipart",
    "yaml": "PyYAML",
    "numpy": "numpy",
    "pandas": "pandas",
    "polars": "polars",
    "pyarrow": "pyarrow",
    "openpyxl": "openpyxl",
    "xlrd": "xlrd",
    "sklearn": "scikit-learn",
    "psutil": "psutil",
    "aiosqlite": "aiosqlite",
    "git": "gitpython",
    "croniter": "croniter",
    "sse_starlette": "sse-starlette",
    "jose": "python-jose",
    "cryptography": "cryptography",
    "passlib": "passlib",
    "bcrypt": "bcrypt",
    # SQLAlchemy resolves the PostgreSQL dialect lazily, outside Nuitka's
    # static import graph.  Both packages are required by psycopg[binary].
    "psycopg": "psycopg",
    "psycopg_binary": "psycopg-binary",
    # Windows has no system IANA timezone database. Schedules depend on this
    # package being present as data, not only importable at build time.
    "tzdata": "tzdata",
    "email_validator": "email-validator",
    "harbor_transporter": "harbor-transporter",
    "atlas_generator": "atlas-generator",
}

BUILD_IMPORTS = {
    "nuitka": "Nuitka",
    "ordered_set": "ordered-set",
    "zstandard": "zstandard",
    "PIL": "Pillow (icono de Windows)",
    "PyQt6": "PyQt6 6.10.x (interfaz de build y Atlas en Windows)",
}

REQUIRED_DISTRIBUTIONS = (
    "dagflow",
    "harbor-transporter",
    "atlas-generator",
    "psycopg",
    "psycopg-binary",
    "tzdata",
)


class PackagingError(RuntimeError):
    """Expected packaging failure with a user-facing explanation."""


@dataclass(frozen=True)
class Check:
    label: str
    ok: bool
    detail: str
    required: bool = True


@dataclass(frozen=True)
class StaticImageCheck:
    relative_path: str
    expected_bytes: int
    expected_sha256: str
    ok: bool
    detail: str


def emit(message: str = "") -> None:
    print(message, flush=True)


def quote_command(command: list[str]) -> str:
    return subprocess.list2cmdline(command) if os.name == "nt" else " ".join(
        _shell_quote(part) for part in command
    )


def _shell_quote(value: str) -> str:
    if re.fullmatch(r"[A-Za-z0-9_./:=+@%-]+", value):
        return value
    return "'" + value.replace("'", "'\"'\"'") + "'"


def run(command: list[str], *, cwd: Path = ROOT, env: dict[str, str] | None = None) -> None:
    emit(f"\n[dagflow desktop] {quote_command(command)}")
    started = time.perf_counter()
    result = subprocess.run(command, cwd=str(cwd), env=env, check=False)
    if result.returncode != 0:
        raise PackagingError(
            f"El comando termino con codigo {result.returncode}: {quote_command(command)}"
        )
    emit(f"[dagflow desktop] OK · {time.perf_counter() - started:.1f}s")


def expected_python() -> tuple[int, int, int]:
    marker = ROOT / ".python-version"
    raw = marker.read_text(encoding="utf-8").strip() if marker.is_file() else "3.9.12"
    match = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)", raw)
    if not match:
        raise PackagingError(f".python-version no contiene una version exacta valida: {raw!r}")
    return tuple(int(part) for part in match.groups())


def package_version(explicit: str | None) -> str:
    raw = str(explicit or os.environ.get("DAGFLOW_VERSION") or "").strip()
    if not raw:
        sys.path.insert(0, str(ROOT / "src"))
        try:
            from dagflow import __version__  # type: ignore

            raw = str(__version__ or "").strip()
        except Exception:
            raw = ""
        finally:
            try:
                sys.path.remove(str(ROOT / "src"))
            except ValueError:
                pass
    match = re.search(r"\d+(?:\.\d+){0,3}", raw)
    return match.group(0) if match else "1.0.2"


def windows_file_version(version: str) -> str:
    parts = [int(part) for part in re.findall(r"\d+", version)[:4]]
    return ".".join(str(part) for part in (parts + [0, 0, 0, 0])[:4])


def import_available(module: str) -> bool:
    try:
        return importlib.util.find_spec(module) is not None
    except (ImportError, ModuleNotFoundError, ValueError):
        return False


def distribution_available(distribution: str) -> tuple[bool, str]:
    """Return whether package metadata required by Nuitka is installed."""

    try:
        version = metadata.version(distribution)
    except metadata.PackageNotFoundError:
        return False, "metadatos no instalados; ejecuta pip install -e ."
    except Exception as exc:
        return False, f"metadatos ilegibles: {exc}"
    return True, f"version={version}"


def atlas_gui_entry_module() -> str:
    """Include the installed Atlas UI entry module without its optional tree."""
    try:
        distribution = metadata.distribution("atlas-generator")
    except metadata.PackageNotFoundError as exc:
        raise PackagingError("Instala atlas-generator antes de empaquetar Dagflow.") from exc
    entry = next(
        (item for item in distribution.entry_points
         if item.name == "atlas" and item.group in {"console_scripts", "gui_scripts"}),
        None,
    )
    module = str(entry.value if entry else "").split(":", 1)[0].strip()
    if not re.fullmatch(r"atlas_generator(?:\.[A-Za-z_][A-Za-z_0-9]*)+", module):
        raise PackagingError("atlas-generator no expone un módulo válido para su interfaz gráfica.")
    return module


def pinned_runtime_versions_detail(requirements_path: Path = RUNTIME_REQUIREMENTS) -> tuple[bool, str]:
    """Verify exact active pins before freezing the current environment."""

    try:
        from packaging.requirements import Requirement
        from packaging.utils import canonicalize_name
        from packaging.version import Version
    except ImportError:
        return False, "falta packaging; reinstala las dependencias del runtime"
    try:
        lines = requirements_path.read_text(encoding="utf-8").splitlines()
    except OSError as exc:
        return False, f"no se pudo leer {requirements_path}: {exc}"

    checked = 0
    mismatches: list[str] = []
    for raw in lines:
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if " #" in line:
            line = line.split(" #", 1)[0].strip()
        try:
            requirement = Requirement(line)
        except Exception as exc:
            mismatches.append(f"requirement inválido {line!r}: {exc}")
            continue
        if requirement.marker is not None and not requirement.marker.evaluate():
            continue
        exact = [item.version for item in requirement.specifier if item.operator in {"==", "==="} and "*" not in item.version]
        if len(exact) != 1:
            continue
        expected = exact[0]
        try:
            installed = metadata.version(requirement.name)
        except metadata.PackageNotFoundError:
            mismatches.append(f"{requirement.name}: falta; requerido={expected}")
            continue
        except Exception as exc:
            mismatches.append(f"{requirement.name}: metadatos ilegibles ({exc})")
            continue
        checked += 1
        try:
            matches = Version(installed) == Version(expected)
        except Exception:
            matches = installed == expected
        if not matches:
            mismatches.append(
                f"{canonicalize_name(requirement.name)}: instalado={installed}, requerido={expected}"
            )

    if mismatches:
        return (
            False,
            "; ".join(mismatches[:6])
            + (f"; y {len(mismatches) - 6} diferencia(s) más" if len(mismatches) > 6 else "")
            + ". Ejecuta pip install -e . para reconciliar los pins antes de compilar.",
        )
    return True, f"{checked} pin(es) exactos verificados"


def declared_requirement_versions_detail(requirements_path: Path) -> tuple[bool, str]:
    """Verify every active version constraint, including ranges and minima."""

    try:
        from packaging.requirements import Requirement
    except ImportError:
        return False, "falta packaging; reinstala las dependencias del entorno"
    try:
        lines = requirements_path.read_text(encoding="utf-8").splitlines()
    except OSError as exc:
        return False, f"no se pudo leer {requirements_path}: {exc}"

    checked = 0
    mismatches: list[str] = []
    for raw in lines:
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if " #" in line:
            line = line.split(" #", 1)[0].strip()
        try:
            requirement = Requirement(line)
        except Exception as exc:
            mismatches.append(f"requirement inválido {line!r}: {exc}")
            continue
        if requirement.marker is not None and not requirement.marker.evaluate():
            continue
        if not requirement.specifier:
            continue
        try:
            installed = metadata.version(requirement.name)
        except metadata.PackageNotFoundError:
            mismatches.append(
                f"{requirement.name}: falta; requerido={requirement.specifier}"
            )
            continue
        except Exception as exc:
            mismatches.append(f"{requirement.name}: metadatos ilegibles ({exc})")
            continue
        checked += 1
        if not requirement.specifier.contains(installed, prereleases=True):
            mismatches.append(
                f"{requirement.name}: instalado={installed}, requerido={requirement.specifier}"
            )

    if mismatches:
        return (
            False,
            "; ".join(mismatches[:6])
            + (f"; y {len(mismatches) - 6} diferencia(s) más" if len(mismatches) > 6 else "")
            + ". Reinstala el archivo de requirements correspondiente antes de compilar.",
        )
    return True, f"{checked} restricción(es) de versión verificadas"


def dependency_graph_detail() -> tuple[bool, str]:
    """Verify the complete installed dependency graph before compilation.

    Direct requirement checks do not detect a transitive package whose version
    satisfies its own line but conflicts with another installed distribution.
    Nuitka freezes that broken environment exactly as it is, so ``pip check``
    is a release contract rather than a convenience diagnostic.
    """

    try:
        result = subprocess.run(
            [sys.executable, "-m", "pip", "check"],
            cwd=str(ROOT),
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        return False, f"no se pudo verificar el grafo instalado: {exc}"
    output = "\n".join(
        part.strip() for part in (result.stdout, result.stderr) if part.strip()
    )
    if result.returncode != 0:
        compact = " ".join(output.split())
        return False, compact[:800] or f"pip check terminó con código {result.returncode}"
    return True, "pip check sin dependencias rotas"


def nuitka_version_detail() -> tuple[bool, str]:
    """Require the exact compiler/package-hooks version validated by Dagflow."""

    try:
        version = metadata.version("Nuitka")
    except metadata.PackageNotFoundError:
        return False, "Nuitka no esta instalado"
    except Exception as exc:
        return False, f"no se pudo leer la version de Nuitka: {exc}"
    numbers = tuple(int(part) for part in re.findall(r"\d+", version)[:3])
    normalized = (numbers + (0, 0, 0))[:3]
    if normalized != SUPPORTED_NUITKA_VERSION:
        required = ".".join(str(part) for part in SUPPORTED_NUITKA_VERSION)
        return (
            False,
            f"version={version}; se requiere exactamente {required}. "
            "Ejecuta pip install --upgrade -r requirements-build.txt",
        )
    return True, f"version={version} · toolchain reproducible validado"


def python_distribution_detail() -> tuple[bool, str]:
    """Reject the Microsoft Store Python flavor unsupported by Nuitka builds."""

    locations = {
        str(getattr(sys, "executable", "") or ""),
        str(getattr(sys, "base_prefix", "") or ""),
        str(getattr(sys, "_base_executable", "") or ""),
    }
    visible = sorted(location for location in locations if location)
    normalized = "\n".join(visible).replace("/", "\\").lower()
    if "windowsapps" in normalized:
        return (
            False,
            "Python de Microsoft Store no es compatible con Nuitka. "
            "Usa el CPython 3.9.12 portable/oficial del kit.",
        )
    return True, "CPython compatible · " + (visible[0] if visible else "ruta no disponible")


def read_static_manifest(static_dir: Path = STATIC_DIR) -> dict:
    manifest_path = static_dir / STATIC_MANIFEST.name
    try:
        # ``utf-8-sig`` also accepts plain UTF-8 and tolerates the BOM that
        # Windows editors may add when the manifest is recreated by hand.
        payload = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError as exc:
        raise PackagingError(f"No existe el manifiesto estatico: {manifest_path}") from exc
    except (OSError, json.JSONDecodeError) as exc:
        raise PackagingError(f"Manifiesto estatico invalido: {exc}") from exc
    if not isinstance(payload.get("files"), list):
        raise PackagingError("El manifiesto estatico no contiene una lista de archivos.")
    return payload


def is_ignored_static_metadata(relative: Path) -> bool:
    """Identify OS metadata that is intentionally absent from packaged apps."""

    return any(part.casefold() in IGNORED_STATIC_METADATA for part in relative.parts)


def inspect_static_images(static_dir: Path = STATIC_DIR) -> list[StaticImageCheck]:
    """Inspect manually transported runtime images against the Vite manifest."""

    payload = read_static_manifest(static_dir)
    checks: list[StaticImageCheck] = []
    for record in payload["files"]:
        if not isinstance(record, dict):
            continue
        relative = Path(str(record.get("path") or ""))
        if relative.suffix.lower() not in STATIC_IMAGE_SUFFIXES:
            continue
        expected_bytes = int(record.get("bytes") or 0)
        expected_sha256 = str(record.get("sha256") or "")
        target = static_dir / relative
        if not target.is_file():
            checks.append(
                StaticImageCheck(
                    relative.as_posix(),
                    expected_bytes,
                    expected_sha256,
                    False,
                    "Falta; selecciona esta imagen desde la interfaz.",
                )
            )
            continue
        content = target.read_bytes()
        actual_sha256 = hashlib.sha256(content).hexdigest()
        ok = len(content) == expected_bytes and actual_sha256 == expected_sha256
        checks.append(
            StaticImageCheck(
                relative.as_posix(),
                expected_bytes,
                expected_sha256,
                ok,
                "Lista y verificada" if ok else "No coincide con el bundle compilado en el Mac.",
            )
        )
    return checks


def import_static_images(
    sources: list[Path],
    static_dir: Path = STATIC_DIR,
) -> tuple[list[str], list[str]]:
    """Copy exact runtime images selected by the user, atomically and by hash."""

    checks = inspect_static_images(static_dir)
    expected: dict[str, list[StaticImageCheck]] = {}
    for check in checks:
        expected.setdefault(check.expected_sha256, []).append(check)
    candidates: list[Path] = []
    for source in sources:
        source = source.expanduser()
        if source.is_dir():
            candidates.extend(
                path
                for path in source.rglob("*")
                if path.is_file() and path.suffix.lower() in STATIC_IMAGE_SUFFIXES
            )
        elif source.is_file():
            candidates.append(source)

    imported: list[str] = []
    rejected: list[str] = []
    used_targets: set[str] = set()
    for candidate in sorted(set(candidates)):
        content = candidate.read_bytes()
        digest = hashlib.sha256(content).hexdigest()
        size_matches = [
            check
            for check in expected.get(digest, [])
            if len(content) == check.expected_bytes
        ]
        if not size_matches:
            rejected.append(f"{candidate.name}: no pertenece al bundle estatico esperado")
            continue
        matching_checks = [
            check for check in size_matches if check.relative_path not in used_targets
        ]
        if not matching_checks:
            continue
        basename_matches = [
            check for check in matching_checks if Path(check.relative_path).name == candidate.name
        ]
        targets = basename_matches or matching_checks
        for check in targets:
            destination = static_dir / check.relative_path
            destination.parent.mkdir(parents=True, exist_ok=True)
            temporary = destination.with_name(f".{destination.name}.{uuid.uuid4().hex}.tmp")
            temporary.write_bytes(content)
            os.replace(str(temporary), str(destination))
            imported.append(check.relative_path)
            used_targets.add(check.relative_path)
    return imported, rejected


def _transport_normalization_candidates(content: bytes) -> list[bytes]:
    """Return conservative byte variants produced by text copy on Windows."""

    variants: list[bytes] = []

    def add(candidate: bytes) -> None:
        if candidate not in variants:
            variants.append(candidate)

    add(content)
    without_bom = content[3:] if content.startswith(b"\xef\xbb\xbf") else content
    add(without_bom)
    for candidate in tuple(variants):
        normalized = candidate.replace(b"\r\n", b"\n").replace(b"\r", b"\n")
        add(normalized)
        # Editors and the GitHub web viewer may add or remove the final line
        # break when a minified file is copied. Both possibilities are tested
        # against the signed manifest; no unverified content is accepted.
        add(normalized.rstrip(b"\n"))
        add(normalized.rstrip(b"\n") + b"\n")
    return variants


def repair_static_transport_artifacts(static_dir: Path = STATIC_DIR) -> list[str]:
    """Repair harmless web-copy transformations only when the hash proves it.

    This is intentionally not a best-effort formatter. A candidate is written
    only if its byte count and SHA-256 exactly match the canonical manifest.
    Real source changes and truncated copy/paste operations remain blocked.
    """

    static_dir = static_dir.resolve()
    payload = read_static_manifest(static_dir)
    repaired: list[str] = []
    for record in payload["files"]:
        if not isinstance(record, dict):
            continue
        relative = Path(str(record.get("path") or ""))
        if (
            relative.is_absolute()
            or not relative.parts
            or ".." in relative.parts
            or relative.suffix.casefold() not in STATIC_TEXT_SUFFIXES
            or is_ignored_static_metadata(relative)
        ):
            continue
        target = static_dir / relative
        if not target.is_file():
            continue
        expected_size = int(record.get("bytes") or 0)
        expected_digest = str(record.get("sha256") or "")
        content = target.read_bytes()
        if len(content) == expected_size and hashlib.sha256(content).hexdigest() == expected_digest:
            continue
        match = next(
            (
                candidate
                for candidate in _transport_normalization_candidates(content)
                if len(candidate) == expected_size
                and hashlib.sha256(candidate).hexdigest() == expected_digest
            ),
            None,
        )
        if match is None:
            continue
        temporary = target.with_name(f".{target.name}.{uuid.uuid4().hex}.tmp")
        try:
            temporary.write_bytes(match)
            os.replace(str(temporary), str(target))
        finally:
            temporary.unlink(missing_ok=True)
        repaired.append(relative.as_posix())
    return repaired


def verify_static_bundle(static_dir: Path = STATIC_DIR) -> tuple[bool, str]:
    """Verify one canonical frontend tree byte-for-byte.

    Keeping the directory explicit is important for desktop builds: the same
    verified tree is passed to Nuitka, instead of asking Nuitka to discover
    package data from whichever Dagflow distribution happens to be installed
    in the build environment.
    """

    static_dir = static_dir.resolve()
    index = static_dir / "index.html"
    manifest = static_dir / STATIC_MANIFEST.name
    if not index.is_file() or not manifest.is_file():
        return False, "falta src/dagflow/static/index.html o su manifiesto"
    try:
        payload = read_static_manifest(static_dir)
    except PackagingError as exc:
        return False, f"manifiesto invalido: {exc}"
    records = payload.get("files")
    if not isinstance(records, list) or not records:
        return False, "el manifiesto estatico no contiene archivos"
    calculated_records = []
    for record in records:
        if not isinstance(record, dict):
            return False, "el manifiesto contiene un registro invalido"
        relative = Path(str(record.get("path") or ""))
        if relative.is_absolute() or not relative.parts or ".." in relative.parts:
            return False, f"ruta estatica insegura: {relative}"
        target = static_dir / relative
        if is_ignored_static_metadata(relative):
            # Legacy manifests generated on macOS included .DS_Store. Nuitka
            # deliberately omits it on Windows; preserve the old bundle hash
            # while treating the non-functional record as optional.
            calculated_records.append(record)
            continue
        if not target.is_file():
            return False, f"falta asset: {relative.as_posix()}"
        content = target.read_bytes()
        actual = {
            "path": relative.as_posix(),
            "bytes": len(content),
            "sha256": hashlib.sha256(content).hexdigest(),
        }
        if actual != record:
            return (
                False,
                "asset alterado o incompleto: "
                f"{relative.as_posix()} · bytes={actual['bytes']}/{record.get('bytes')} · "
                f"sha256={actual['sha256'][:12]}/{str(record.get('sha256') or '')[:12]}",
            )
        calculated_records.append(actual)
    bundle_hash = hashlib.sha256(
        json.dumps(calculated_records, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()
    if bundle_hash != str(payload.get("bundle_hash") or ""):
        return False, "el hash global del frontend no coincide"
    return True, f"bundle={bundle_hash[:12]} · {len(calculated_records)} archivos"


def resolve_icon(explicit: str | None) -> Path | None:
    """Resolve the canonical fox-head icon used by the app and Windows shell."""

    candidates = [
        Path(explicit).expanduser() if explicit else None,
        STATIC_DIR / "dagflow-fox-head.png",
        ROOT / "frontend" / "public" / "dagflow-fox-head.png",
        STATIC_DIR / "favicon.png",
        ROOT / "frontend" / "public" / "favicon.png",
    ]
    return next((path.resolve() for path in candidates if path and path.is_file()), None)


def resolve_splash(explicit: str | None) -> Path | None:
    """Resolve the canonical full-brand splash used by Nuitka onefile."""

    candidates = [
        Path(explicit).expanduser() if explicit else None,
        STATIC_DIR / "dagflow-splash.png",
        ROOT / "frontend" / "public" / "dagflow-splash.png",
    ]
    return next((path.resolve() for path in candidates if path and path.is_file()), None)


def prepare_windows_icon(source: Path, build_dir: Path) -> Path:
    """Return a native Windows ICO without delegating PNG conversion to Nuitka.

    Nuitka accepts PNG paths for ``--windows-icon-from-ico``, but doing so makes
    its build depend implicitly on ``imageio``.  Dagflow owns the conversion so
    the prerequisite is explicit (Pillow), deterministic and verified before
    the compiler starts.
    """

    suffix = source.suffix.lower()
    if suffix == ".ico":
        return source.resolve()
    if suffix != ".png":
        raise PackagingError(
            f"El icono de Windows debe ser PNG o ICO, no {source.suffix or 'sin extension'}."
        )
    try:
        from PIL import Image
    except ImportError as exc:
        raise PackagingError(
            "Falta Pillow para convertir el icono de Dagflow a un icono nativo de Windows. "
            "Ejecuta: python -m pip install -r requirements-build.txt"
        ) from exc

    build_dir.mkdir(parents=True, exist_ok=True)
    destination = (build_dir / "dagflow.ico").resolve()
    try:
        with Image.open(source) as original:
            image = original.convert("RGBA")
            # Ignore practically invisible antialiasing pixels when measuring
            # the artwork.  Counting them as content makes the visible mark
            # unnecessarily small in Windows' 24/32 px taskbar slots.
            visible_alpha = image.getchannel("A").point(
                lambda value: 255 if value >= 8 else 0
            )
            alpha_bounds = visible_alpha.getbbox()
            if alpha_bounds:
                image = image.crop(alpha_bounds)
            target_side = 252
            scale = min(target_side / image.width, target_side / image.height)
            rendered_size = (
                max(1, round(image.width * scale)),
                max(1, round(image.height * scale)),
            )
            # The fox is a deliberately tall silhouette.  At small Windows
            # icon sizes that makes it look lighter than square application
            # marks even when it already occupies the full safe height.  Give
            # portrait artwork a restrained optical width correction instead
            # of zooming and clipping the ears or muzzle.
            if image.width < image.height:
                rendered_size = (
                    min(target_side, max(1, round(rendered_size[0] * 1.10))),
                    rendered_size[1],
                )
            image = image.resize(rendered_size, Image.Resampling.LANCZOS)
            square = Image.new("RGBA", (256, 256), (0, 0, 0, 0))
            square.alpha_composite(
                image,
                dest=((256 - image.width) // 2, (256 - image.height) // 2),
            )
            square.save(
                destination,
                format="ICO",
                sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
            )
    except (OSError, ValueError) as exc:
        raise PackagingError(f"No se pudo convertir el icono {source}: {exc}") from exc

    if not destination.is_file() or destination.stat().st_size < 100:
        raise PackagingError("La conversion del icono de Dagflow genero un ICO invalido.")
    with destination.open("rb") as stream:
        if stream.read(4) != b"\x00\x00\x01\x00":
            raise PackagingError("El icono generado no contiene una cabecera ICO valida.")
    emit(f"[dagflow desktop] Icono Windows preparado: {destination.name}")
    return destination


def _visual_studio_cpp_installation() -> str | None:
    roots = [
        os.environ.get("ProgramFiles(x86)"),
        os.environ.get("ProgramFiles"),
    ]
    candidates = [
        Path(root) / "Microsoft Visual Studio" / "Installer" / "vswhere.exe"
        for root in roots
        if root
    ]
    for vswhere in candidates:
        if not vswhere.is_file():
            continue
        result = subprocess.run(
            [
                str(vswhere),
                "-latest",
                "-products",
                "*",
                "-requires",
                "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
                "-property",
                "installationPath",
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        installation = result.stdout.strip()
        if result.returncode == 0 and installation:
            return installation
    return None


def compiler_detail() -> tuple[bool, str]:
    if not sys.platform.startswith("win"):
        return True, "la compilacion usara el compilador nativo de esta plataforma"
    cl = shutil.which("cl.exe") or shutil.which("cl")
    gcc = shutil.which("gcc.exe") or shutil.which("gcc")
    if cl:
        return True, f"MSVC: {cl}"
    if gcc:
        return True, f"GCC/MinGW: {gcc}"
    visual_studio = _visual_studio_cpp_installation()
    if visual_studio:
        return True, f"MSVC Build Tools: {visual_studio}"
    if sys.version_info[:2] < (3, 13):
        return (
            True,
            "MinGW64 administrado por Nuitka; se descargara en el perfil del usuario "
            "sin instalarse en Windows",
        )
    return (
        False,
        "MinGW64 administrado por Nuitka requiere Python anterior a 3.13; "
        "Dagflow debe compilarse con Python 3.9.12",
    )


def backend_source_contract_detail() -> tuple[bool, str]:
    """Prove critical backend symbols exist and import before invoking Nuitka."""

    model_path = ROOT / "backend" / "app" / "models" / "admin_request.py"
    if not model_path.is_file():
        return False, f"falta {model_path.relative_to(ROOT)}"
    try:
        tree = ast.parse(model_path.read_text(encoding="utf-8-sig"), filename=str(model_path))
    except (OSError, SyntaxError, UnicodeError) as exc:
        return False, f"admin_request.py no se puede interpretar: {exc}"
    expected = {"AdminRequest", "AdminRequestStatus", "AdminRequestType"}
    declared = {
        node.name
        for node in tree.body
        if isinstance(node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef))
    }
    missing = sorted(expected - declared)
    if missing:
        return (
            False,
            "backend/app/models/admin_request.py esta incompleto; faltan: "
            + ", ".join(missing),
        )

    env = os.environ.copy()
    env["PYTHONPATH"] = os.pathsep.join((str(ROOT / "backend"), str(ROOT / "src")))
    env["DATABASE_URL"] = "sqlite://"
    env["SQLITE_BACKUP_ENABLED"] = "false"
    command = [
        sys.executable,
        "-c",
        (
            "from app.models.admin_request import "
            "AdminRequest, AdminRequestStatus, AdminRequestType; "
            "from app.models import AdminRequest as ExportedAdminRequest; "
            "assert ExportedAdminRequest is AdminRequest; "
            "assert AdminRequest.__tablename__ == 'admin_requests'"
        ),
    ]
    try:
        result = subprocess.run(
            command,
            cwd=str(ROOT),
            env=env,
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        return False, f"no se pudo validar el backend fuente: {exc}"
    if result.returncode != 0:
        output = "\n".join(
            part.strip() for part in (result.stdout, result.stderr) if part.strip()
        )
        detail = output[-900:] if output else f"codigo {result.returncode}"
        return False, "el backend fuente no importa de forma consistente: " + detail
    return True, "AdminRequest y exportaciones ORM importan desde backend/app"


def collect_checks(
    *,
    require_windows: bool,
    icon: str | None,
    splash: str | None = None,
) -> list[Check]:
    expected = expected_python()
    current = sys.version_info[:3]
    checks = [
        Check(
            "Sistema operativo",
            not require_windows or sys.platform.startswith("win"),
            f"{platform.system()} {platform.release()} ({platform.machine()})",
        ),
        Check(
            "Python del build",
            current == expected,
            f"actual={platform.python_version()} · requerido={'.'.join(map(str, expected))}",
        ),
        Check("Arquitectura", struct.calcsize("P") * 8 == 64, f"{struct.calcsize('P') * 8} bits"),
        Check("Entrypoint", ENTRYPOINT.is_file(), str(ENTRYPOINT)),
        Check(
            "Runtime Python Project",
            PYTHON_OPERATION_RUNTIME_SOURCE.is_file(),
            str(PYTHON_OPERATION_RUNTIME_SOURCE),
        ),
        Check("Backend fuente", *backend_source_contract_detail()),
        Check("Runner Sparky", SPARKY_RUNNER_SOURCE.is_file(), str(SPARKY_RUNNER_SOURCE)),
        Check(
            "Runner Model Scoring",
            MODEL_SCORING_RUNNER_SOURCE.is_file(),
            str(MODEL_SCORING_RUNNER_SOURCE),
        ),
    ]
    try:
        repaired_static = repair_static_transport_artifacts()
    except PackagingError:
        # The regular verifier below owns the user-facing diagnostic for a
        # missing or malformed manifest; auto-repair must never hide it.
        repaired_static = []
    static_ok, static_detail = verify_static_bundle()
    if repaired_static:
        static_detail += " · transporte reparado: " + ", ".join(repaired_static)
    checks.append(Check("Frontend canonico", static_ok, static_detail))
    pins_ok, pins_detail = pinned_runtime_versions_detail()
    checks.append(Check("Runtime · versiones fijadas", pins_ok, pins_detail))
    runtime_specs_ok, runtime_specs_detail = declared_requirement_versions_detail(
        RUNTIME_REQUIREMENTS
    )
    checks.append(
        Check("Runtime · compatibilidad declarada", runtime_specs_ok, runtime_specs_detail)
    )
    build_specs_ok, build_specs_detail = declared_requirement_versions_detail(
        BUILD_REQUIREMENTS
    )
    checks.append(Check("Build · compatibilidad declarada", build_specs_ok, build_specs_detail))
    graph_ok, graph_detail = dependency_graph_detail()
    checks.append(Check("Entorno · grafo de dependencias", graph_ok, graph_detail))
    for module, distribution in REQUIRED_IMPORTS.items():
        checks.append(
            Check(f"Runtime · {distribution}", import_available(module), f"import {module}")
        )
    for module, distribution in BUILD_IMPORTS.items():
        if module == "nuitka":
            available, detail = nuitka_version_detail()
        else:
            available, detail = import_available(module), f"import {module}"
        checks.append(Check(f"Build · {distribution}", available, detail))
    for distribution in REQUIRED_DISTRIBUTIONS:
        available, detail = distribution_available(distribution)
        checks.append(Check(f"Metadata · {distribution}", available, detail))
    if sys.platform.startswith("win"):
        python_ok, python_detail = python_distribution_detail()
        checks.append(Check("Windows · distribucion de Python", python_ok, python_detail))
        for module, distribution in {
            "pyodbc": "pyodbc",
            "win32api": "pywin32.win32api",
            "pythoncom": "pywin32.pythoncom",
            "pywintypes": "pywin32.pywintypes",
            "win32com.client": "pywin32.win32com",
        }.items():
            checks.append(Check(f"Windows · {distribution}", import_available(module), f"import {module}"))
    compiler_ok, compiler_message = compiler_detail()
    checks.append(Check("Compilador C", compiler_ok, compiler_message))
    selected_icon = resolve_icon(icon)
    checks.append(
        Check(
            "Icono Dagflow",
            selected_icon is not None,
            str(selected_icon) if selected_icon else "no se encontro dagflow-fox-head.png ni favicon.png",
        )
    )
    selected_splash = resolve_splash(splash)
    checks.append(
        Check(
            "Splash Dagflow",
            selected_splash is not None and selected_splash.suffix.lower() == ".png",
            str(selected_splash) if selected_splash else "no se encontro dagflow-splash.png",
        )
    )
    return checks


def print_checks(checks: list[Check]) -> bool:
    emit("\nDiagnostico de empaquetado")
    emit("=" * 72)
    for check in checks:
        status = "OK" if check.ok else ("FALTA" if check.required else "AVISO")
        emit(f"[{status:5}] {check.label}: {check.detail}")
    failures = [check for check in checks if check.required and not check.ok]
    emit("=" * 72)
    if failures:
        emit(f"No esta listo: {len(failures)} requisito(s) obligatorio(s) pendiente(s).")
        return False
    emit("Entorno listo para empaquetar.")
    return True


def install_requested_dependencies(args: argparse.Namespace) -> None:
    if args.install_runtime_dependencies:
        run([sys.executable, "-m", "pip", "install", "-e", str(ROOT)])
    if args.install_build_tools:
        if not BUILD_REQUIREMENTS.is_file():
            raise PackagingError(f"No existe {BUILD_REQUIREMENTS}")
        run([sys.executable, "-m", "pip", "install", "-r", str(BUILD_REQUIREMENTS)])


def prepare_frontend(args: argparse.Namespace) -> None:
    if not args.rebuild_frontend:
        ok, detail = verify_static_bundle()
        if not ok:
            raise PackagingError(
                f"Frontend canonico invalido ({detail}). Usa --rebuild-frontend y copia los assets requeridos."
            )
        emit(f"[dagflow desktop] Frontend existente verificado · {detail}")
        return
    command = [sys.executable, "scripts/prepare_frontend_static.py", "--keep-dist"]
    if args.skip_frontend_install:
        command.append("--skip-install")
    run(command)


def user_build_cache_root() -> Path:
    """Return a writable per-user cache without requiring elevation."""

    configured = os.environ.get("DAGFLOW_BUILD_CACHE")
    if configured:
        return Path(configured).expanduser().resolve()
    if sys.platform.startswith("win"):
        local_app_data = os.environ.get("LOCALAPPDATA")
        base = Path(local_app_data) if local_app_data else Path.home() / "AppData" / "Local"
        return (base / "Dagflow" / "BuildCache").resolve()
    return (Path.home() / ".cache" / "dagflow" / "build").resolve()


def build_environment() -> dict[str, str]:
    env = os.environ.copy()
    roots = [str(ROOT / "src"), str(ROOT / "backend")]
    current = env.get("PYTHONPATH", "")
    if current:
        roots.append(current)
    env["PYTHONPATH"] = os.pathsep.join(roots)
    cache_root = user_build_cache_root()
    nuitka_cache = cache_root / "nuitka"
    nuitka_cache.mkdir(parents=True, exist_ok=True)
    env["NUITKA_CACHE_DIR"] = str(nuitka_cache)
    # Keep the expensive compiler artifacts outside the release directory and
    # across builds. In particular, MinGW's ccache turns unchanged generated C
    # files into cache hits instead of compiling thousands of objects again.
    cache_locations = {
        "NUITKA_CACHE_DIR_CCACHE": nuitka_cache / "ccache",
        "NUITKA_CACHE_DIR_DOWNLOADS": nuitka_cache / "downloads",
        "NUITKA_CACHE_DIR_DLL_DEPENDENCIES": nuitka_cache / "dll-dependencies",
    }
    for variable, location in cache_locations.items():
        location.mkdir(parents=True, exist_ok=True)
        env[variable] = str(location)
    env.setdefault("PYTHONUTF8", "1")
    return env


def physical_memory_bytes() -> int | None:
    """Best-effort physical RAM detection without adding a build dependency."""

    if sys.platform.startswith("win"):
        try:
            import ctypes

            class MemoryStatus(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]

            status = MemoryStatus()
            status.dwLength = ctypes.sizeof(status)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
                return int(status.ullTotalPhys)
        except (AttributeError, OSError, TypeError, ValueError):
            return None
    try:
        pages = os.sysconf("SC_PHYS_PAGES")
        page_size = os.sysconf("SC_PAGE_SIZE")
        if pages > 0 and page_size > 0:
            return int(pages * page_size)
    except (AttributeError, OSError, TypeError, ValueError):
        pass
    return None


def recommended_nuitka_jobs(args: argparse.Namespace) -> int:
    """Choose useful parallelism without exhausting a typical work laptop."""

    if args.low_memory_build:
        return 1
    if args.jobs is not None:
        return args.jobs

    cpu_count = max(1, os.cpu_count() or 1)
    cpu_cap = max(1, cpu_count - 1)
    memory = physical_memory_bytes()
    gib = 1024**3
    if memory is not None and memory < 10 * gib:
        memory_cap = 2
    elif memory is not None and memory >= 24 * gib:
        memory_cap = 6
    else:
        memory_cap = 4
    return max(1, min(cpu_cap, memory_cap))


def runtime_payload_fingerprint(root: Path = ROOT) -> str:
    """Return a deterministic identity for the code/data extracted by onefile.

    Product version and build identity are separate contracts: several QA
    builds can legitimately remain on the same product version while containing different code.
    Nuitka cached onefile directories therefore need both values or a rebuilt
    EXE can reuse an extraction belonging to an older build.
    """

    root = root.resolve()
    trees = (root / "backend" / "app", root / "src" / "dagflow")
    explicit = (
        root / "scripts" / "dagflow_desktop_entry.py",
        root / "backend" / "requirements.txt",
        root / "setup.py",
        root / "empaquetar_dagflow.py",
    )
    files: set[Path] = {path for path in explicit if path.is_file()}
    for tree in trees:
        if not tree.is_dir():
            continue
        files.update(
            path
            for path in tree.rglob("*")
            if path.is_file()
            and path.suffix.casefold() not in {".pyc", ".pyo"}
            and "__pycache__" not in path.parts
            and path.name.casefold() not in IGNORED_STATIC_METADATA
        )
    digest = hashlib.sha256()
    # Source identity alone is insufficient: unpinned corporate packages and
    # transitive wheels can legitimately change while requirements.txt stays
    # byte-for-byte identical. Include the actual frozen build environment so
    # a new executable can never reuse an extraction created by another ABI or
    # dependency graph.
    runtime_identity = {
        "python": platform.python_version(),
        "implementation": platform.python_implementation(),
        "platform": sys.platform,
        "machine": platform.machine(),
        "distributions": sorted(
            {
                (
                    str(distribution.metadata.get("Name") or "").strip().casefold(),
                    str(distribution.version or "").strip(),
                )
                for distribution in metadata.distributions()
                if str(distribution.metadata.get("Name") or "").strip()
            }
        ),
    }
    identity_payload = json.dumps(
        runtime_identity,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
    ).encode("utf-8")
    digest.update(len(identity_payload).to_bytes(8, "big"))
    digest.update(identity_payload)
    for path in sorted(files, key=lambda item: item.relative_to(root).as_posix()):
        relative = path.relative_to(root).as_posix().encode("utf-8")
        digest.update(len(relative).to_bytes(4, "big"))
        digest.update(relative)
        with path.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
    return digest.hexdigest()[:16]


def nuitka_command(
    args: argparse.Namespace,
    output_dir: Path,
    version: str,
    icon: Path,
    splash: Path | None = None,
    *,
    payload_fingerprint: str | None = None,
) -> list[str]:
    standalone = getattr(args, "action", "onefile") == "standalone"
    payload_fingerprint = (
        "" if standalone else (payload_fingerprint or runtime_payload_fingerprint())
    )
    static_ok, static_detail = verify_static_bundle(STATIC_DIR)
    if not static_ok:
        raise PackagingError(f"Frontend canonico invalido ({static_detail}).")
    embedded_sources = (
        (PYTHON_OPERATION_RUNTIME_SOURCE, "python_operation_runtime.py.txt"),
        (SPARKY_RUNNER_SOURCE, "sparky_runner.py.txt"),
        (MODEL_SCORING_RUNNER_SOURCE, "model_scoring_runner.py.txt"),
    )
    embedded_data: list[tuple[Path, str]] = []
    for source, data_name in embedded_sources:
        destination = output_dir / data_name
        destination.write_text(source.read_text(encoding="utf-8"), encoding="utf-8")
        embedded_data.append((destination, data_name))
    executable_name = f"{EXECUTABLE_BASENAME}.exe" if sys.platform.startswith("win") else EXECUTABLE_BASENAME
    report = output_dir / "nuitka-compilation-report.xml"
    # On Windows Atlas runs as a child of this same EXE, with Nuitka's Qt
    # platform plugins included. Keep the existing non-Windows build lean.
    atlas_ui_options = (
        [
            "--include-module=" + atlas_gui_entry_module(),
            "--include-module=PyQt6.QtCore",
            "--include-module=PyQt6.QtWidgets",
            "--include-distribution-metadata=PyQt6",
            "--enable-plugin=pyqt6",
        ]
        if sys.platform.startswith("win")
        else ["--enable-plugin=no-qt", "--nofollow-import-to=PyQt6"]
    )
    command = [
        sys.executable,
        "-m",
        "nuitka",
        "--mode=" + ("standalone" if standalone else "onefile"),
        "--follow-imports",
        # LTO made the MinGW link phase serial for Dagflow's large scientific
        # stack. Disabling it substantially shortens packaging without changing
        # Python semantics or the onefile delivery contract.
        "--lto=no",
        "--jobs=" + str(recommended_nuitka_jobs(args)),
        "--include-package=dagflow",
        "--include-package=app",
        "--include-package=uvicorn",
        # Passlib resolves password schemes through its registry at runtime,
        # therefore Nuitka cannot discover ``passlib.handlers`` statically.
        # Include the handler tree and its native bcrypt backend explicitly.
        "--include-package=passlib.handlers",
        "--include-package=bcrypt",
        "--include-package=psycopg",
        "--include-package=psycopg_binary",
        "--include-package=tzdata",
        "--include-package-data=tzdata",
        "--include-package=xlrd",
        "--include-package=psutil",
        # Include only the operational entry modules. Forcing both complete
        # package trees pulled optional Streamlit dashboards into the EXE and
        # exposed the build to unrelated anti-bloat transforms.
        "--include-module=harbor_transporter",
        "--include-module=atlas_generator.atlas",
        *atlas_ui_options,
        # Use the exact tree verified above. ``--include-package-data`` may
        # resolve an older installed Dagflow distribution in editable or
        # manually copied Windows workspaces and mix its assets with the
        # current source package.
        "--include-data-dir=" + str(STATIC_DIR.resolve()) + "=dagflow/static",
        # Python Project copies this helper into its isolated virtualenv.
        # Compiled modules do not retain their .py source in a Nuitka onefile,
        # therefore ship the canonical source under a non-module data name.
        *(
            "--include-data-files=" + str(source) + "=app/engine/" + data_name
            for source, data_name in embedded_data
        ),
        "--include-distribution-metadata=dagflow",
        "--include-distribution-metadata=harbor-transporter",
        "--include-distribution-metadata=atlas-generator",
        "--include-distribution-metadata=psycopg",
        "--include-distribution-metadata=psycopg-binary",
        "--include-distribution-metadata=tzdata",
        # Execution capsules record these versions to make every run
        # reproducible. Nuitka must retain their metadata even if the package
        # itself reads __version__ without importlib.metadata.
        "--include-distribution-metadata=polars",
        "--include-distribution-metadata=pyarrow",
        "--include-distribution-metadata=pandas",
        "--include-distribution-metadata=numpy",
        "--include-distribution-metadata=scikit-learn",
        "--include-distribution-metadata=SQLAlchemy",
        "--include-distribution-metadata=fastapi",
        "--nofollow-import-to=pytest",
        "--nofollow-import-to=playwright",
        "--nofollow-import-to=streamlit",
        "--nofollow-import-to=streamlit.*",
        "--output-dir=" + str(output_dir),
        "--output-filename=" + executable_name,
        "--report=" + str(report),
        "--remove-output",
    ]
    if args.low_memory_build:
        # Compatibility escape hatch for constrained machines. Nuitka makes
        # this single-threaded, so it must not penalize the normal build.
        command.append("--low-memory")
    if sys.platform.startswith("win"):
        if icon.suffix.lower() != ".ico":
            raise PackagingError(
                "El build de Windows requiere un ICO nativo preparado por Dagflow."
            )
        if splash is not None and splash.suffix.lower() != ".png":
            raise PackagingError("El splash de Nuitka para Windows debe ser PNG.")
        command.extend(
            [
                "--mingw64",
                "--assume-yes-for-downloads",
                "--windows-icon-from-ico=" + str(icon),
                # Outlook notifications and ODBC connections are optional at
                # runtime but fundamental packaged contracts when configured.
                "--include-package=win32com",
                "--include-module=pythoncom",
                "--include-module=pywintypes",
                "--include-module=win32api",
                "--include-module=pyodbc",
                *(
                    [
                        "--onefile-cache-mode=cached",
                        "--onefile-tempdir-spec={CACHE_DIR}/Dagflow/Runtime/{VERSION}/"
                        + payload_fingerprint,
                    ]
                    if not standalone
                    else []
                ),
                *(
                    ["--onefile-windows-splash-screen-image=" + str(splash)]
                    if splash is not None and not standalone
                    else []
                ),
                "--windows-console-mode=" + ("disable" if args.windowed else "force"),
                "--company-name=Dagflow",
                "--product-name=Dagflow",
                "--file-description=Dagflow",
                "--file-version=" + windows_file_version(version),
                "--product-version=" + windows_file_version(version),
                "--copyright=Dagflow",
            ]
        )
    elif sys.platform == "darwin":
        command.append("--macos-app-icon=" + str(icon))
    command.append(str(ENTRYPOINT))
    return command


def locate_onefile(build_dir: Path) -> Path:
    executable_name = f"{EXECUTABLE_BASENAME}.exe" if sys.platform.startswith("win") else EXECUTABLE_BASENAME
    direct = build_dir / executable_name
    if direct.is_file():
        return direct
    candidates = sorted(
        (
            path
            for path in build_dir.glob(f"{EXECUTABLE_BASENAME}*")
            if path.is_file() and path.name != "nuitka-compilation-report.xml"
        ),
        key=lambda path: path.stat().st_mtime,
        reverse=True,
    )
    if not candidates:
        raise PackagingError(
            f"Nuitka termino pero no se encontro {executable_name} bajo {build_dir}"
        )
    return candidates[0]


def locate_standalone(build_dir: Path) -> tuple[Path, Path]:
    """Locate Nuitka's self-contained directory and its launcher."""
    executable_name = (
        f"{EXECUTABLE_BASENAME}.exe"
        if sys.platform.startswith("win")
        else EXECUTABLE_BASENAME
    )
    candidates: list[tuple[Path, Path]] = []
    for directory in build_dir.glob("*.dist"):
        executable = directory / executable_name
        if executable.is_file():
            candidates.append((directory, executable))
    if not candidates:
        raise PackagingError(
            f"Nuitka termino pero no se encontro el runtime standalone con {executable_name} bajo {build_dir}"
        )
    return max(candidates, key=lambda item: item[1].stat().st_mtime)


def executable_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _onefile_runtime_payload_dirs(payload_fingerprint: str) -> list[Path]:
    """Locate only cached onefile extractions for an exact payload identity."""

    if not sys.platform.startswith("win"):
        return []
    if not re.fullmatch(r"[0-9a-f]{16}", payload_fingerprint or ""):
        raise PackagingError("La huella del runtime onefile es invalida.")
    local_app_data = os.environ.get("LOCALAPPDATA")
    base = Path(local_app_data) if local_app_data else Path.home() / "AppData" / "Local"
    runtime_root = (base / "Dagflow" / "Runtime").resolve()
    if not runtime_root.is_dir():
        return []
    return sorted(
        path
        for path in runtime_root.glob(f"*/{payload_fingerprint}")
        if path.is_dir() and path.parent.parent == runtime_root
    )


def clear_onefile_runtime_payload(payload_fingerprint: str) -> list[Path]:
    """Remove a disposable extraction before validating the matching EXE.

    Nuitka's compiler caches are deliberately untouched. This only forces a
    clean extraction of the payload under test, preventing a partial or
    antivirus-modified previous extraction from producing a false failure.
    """

    removed: list[Path] = []
    for directory in _onefile_runtime_payload_dirs(payload_fingerprint):
        try:
            shutil.rmtree(directory)
        except OSError as exc:
            raise PackagingError(
                "No se pudo renovar la extraccion temporal de Dagflow. "
                "Cierra cualquier Dagflow.exe abierto y vuelve a intentar. "
                f"Ruta: {directory} ({exc})"
            ) from exc
        removed.append(directory)
    return removed


def validate_onefile(
    path: Path,
    *,
    smoke_test: bool = True,
    payload_fingerprint: str | None = None,
) -> tuple[int, str]:
    """Validate the artifact before it can replace the last known-good EXE."""

    if not path.is_file():
        raise PackagingError(f"No se encontro el ejecutable generado: {path}")
    size = path.stat().st_size
    if size < 1024 * 1024:
        raise PackagingError(
            f"El ejecutable generado es anormalmente pequeno ({size} bytes); no se publicara."
        )
    with path.open("rb") as stream:
        signature = stream.read(2)
    if sys.platform.startswith("win") and signature != b"MZ":
        raise PackagingError("El artefacto generado no tiene una cabecera PE valida de Windows.")
    digest = executable_sha256(path)
    if smoke_test:
        if payload_fingerprint:
            removed = clear_onefile_runtime_payload(payload_fingerprint)
            if removed:
                emit(
                    "[dagflow desktop] Extraccion onefile renovada para validar "
                    f"{payload_fingerprint}."
                )
        emit("[dagflow desktop] Verificando arranque y recursos embebidos...")
        test_env = os.environ.copy()
        test_env.pop("PYTHONPATH", None)
        # The packaged self-test must never inherit or create a persistent
        # database.  In particular, some managed Windows environments reject
        # SQLite files created below the process TEMP directory with WinError
        # 267 even though the application payload itself is valid.  An
        # in-memory database exercises the same SQLite driver, SQLAlchemy
        # models and schema migrations without coupling publication to that
        # disposable filesystem path.  ``_configure_environment`` uses
        # setdefault, so these explicit values are also honored by an already
        # compiled recovery candidate.
        test_env["DATABASE_URL"] = "sqlite://"
        test_env["SQLITE_BACKUP_ENABLED"] = "false"
        test_env.pop("DAGFLOW_SKIP_DB_BOOTSTRAP", None)
        test_env.setdefault("PYTHONUTF8", "1")
        try:
            result = subprocess.run(
                [str(path), "--packaged-self-test"],
                cwd=str(path.parent),
                env=test_env,
                capture_output=True,
                text=True,
                timeout=180,
                check=False,
            )
        except subprocess.TimeoutExpired as exc:
            raise PackagingError(
                "Dagflow.exe no completo su autodiagnostico en 180 segundos. "
                "El ejecutable anterior se conserva."
            ) from exc
        output = "\n".join(part.strip() for part in (result.stdout, result.stderr) if part.strip())
        if output:
            emit(output)
        if result.returncode != 0:
            raise PackagingError(
                "Dagflow.exe fallo su autodiagnostico "
                f"(codigo {result.returncode}). El ejecutable anterior se conserva."
            )
        if "Exception in thread dagflow-" in output:
            raise PackagingError(
                "Un servicio de Dagflow fallo durante el autodiagnostico. "
                "El ejecutable anterior se conserva."
            )
    return size, digest


def preserve_failed_candidate(candidate: Path, version: str) -> Path:
    """Move a completed EXE out of disposable work storage after validation fails."""

    recovery_root = user_build_cache_root() / "recovery"
    recovery_root.mkdir(parents=True, exist_ok=True)
    suffix = windows_file_version(version) if sys.platform.startswith("win") else version
    destination = recovery_root / f"Dagflow-{suffix}-candidate.exe"
    try:
        os.replace(str(candidate), str(destination))
    except OSError:
        shutil.copy2(candidate, destination)
    return destination


def locate_recoverable_candidate(explicit: Path | None = None) -> Path:
    """Find a completed onefile artifact left by a failed post-build check."""

    if explicit is not None:
        candidate = explicit.expanduser().resolve()
        if not candidate.is_file():
            raise PackagingError(f"No existe el candidato indicado: {candidate}")
        return candidate
    cache_root = user_build_cache_root()
    candidates = [
        *cache_root.glob("recovery/Dagflow-*-candidate.exe"),
        *cache_root.glob("work/onefile-*/Dagflow.exe"),
    ]
    files = [path for path in candidates if path.is_file()]
    if not files:
        raise PackagingError(
            "No se encontro un EXE recuperable. La corrida anterior limpio su temporal; "
            "sera necesario recompilar usando la cache persistente."
        )
    return max(files, key=lambda path: path.stat().st_mtime)


def recover_onefile(args: argparse.Namespace, output_root: Path) -> Path:
    """Publish an already compiled candidate without invoking Nuitka again."""

    candidate = locate_recoverable_candidate(args.candidate)
    emit(f"[dagflow desktop] Candidato recuperado: {candidate}")
    size, digest = validate_onefile(candidate, smoke_test=not args.skip_smoke_test)
    executable = publish_onefile(candidate, output_root)
    emit(f"\n[dagflow desktop] Ejecutable recuperado: {executable}")
    emit(f"[dagflow desktop] Tamano: {size:,} bytes")
    emit(f"[dagflow desktop] SHA-256: {digest}")
    return executable


def _remove_interrupted_publications(output_root: Path) -> None:
    """Remove only staging files created by this packager after an interrupted run."""

    if not output_root.is_dir():
        return
    staging_pattern = re.compile(r"^\.Dagflow\.exe\.[0-9a-f]{32}\.tmp$")
    for path in output_root.iterdir():
        if path.is_file() and staging_pattern.fullmatch(path.name):
            try:
                path.unlink()
            except OSError as exc:
                raise PackagingError(
                    f"No se pudo limpiar el temporal interrumpido {path}: {exc}"
                ) from exc


def validate_release_directory(output_root: Path) -> None:
    """Refuse ambiguous output folders instead of deleting user-owned files."""

    if not output_root.exists():
        return
    _remove_interrupted_publications(output_root)
    executable_name = (
        f"{EXECUTABLE_BASENAME}.exe"
        if sys.platform.startswith("win")
        else EXECUTABLE_BASENAME
    )
    unexpected = [path.name for path in output_root.iterdir() if path.name != executable_name]
    if unexpected:
        raise PackagingError(
            "La carpeta de salida debe contener unicamente el Dagflow.exe anterior. "
            "No se eliminara contenido ajeno automaticamente. Elige una carpeta vacia. "
            "Elementos encontrados: " + ", ".join(sorted(unexpected))
        )


def publish_onefile(source: Path, output_root: Path) -> Path:
    """Atomically publish only Dagflow.exe, preserving the previous good build."""

    validate_release_directory(output_root)
    output_root.mkdir(parents=True, exist_ok=True)
    destination_name = f"{EXECUTABLE_BASENAME}.exe" if sys.platform.startswith("win") else EXECUTABLE_BASENAME
    destination = output_root / destination_name
    staging = output_root / f".{destination_name}.{uuid.uuid4().hex}.tmp"
    try:
        shutil.copy2(source, staging)
        source_size, source_digest = validate_onefile(source, smoke_test=False)
        staging_size, staging_digest = validate_onefile(staging, smoke_test=False)
        if (source_size, source_digest) != (staging_size, staging_digest):
            raise PackagingError("La copia final del ejecutable no coincide con el build validado.")
        os.replace(str(staging), str(destination))
    finally:
        try:
            staging.unlink(missing_ok=True)
        except OSError:
            pass
    return destination


def publish_standalone(source_dir: Path, output_root: Path) -> Path:
    """Publish an installed/fast edition without deleting the previous build."""
    output_root.mkdir(parents=True, exist_ok=True)
    destination = output_root / "Dagflow-fast"
    staging = output_root / f".Dagflow-fast.{uuid.uuid4().hex}.tmp"
    executable_name = (
        f"{EXECUTABLE_BASENAME}.exe"
        if sys.platform.startswith("win")
        else EXECUTABLE_BASENAME
    )
    try:
        shutil.copytree(source_dir, staging)
        validate_onefile(staging / executable_name, smoke_test=False)
        if destination.exists():
            timestamp = datetime.now().strftime("%Y%m%d-%H%M%S")
            previous = output_root / f"Dagflow-fast.previous-{timestamp}"
            os.replace(str(destination), str(previous))
        os.replace(str(staging), str(destination))
    finally:
        if staging.exists():
            shutil.rmtree(staging, ignore_errors=True)
    return destination / executable_name


def build_onefile(
    args: argparse.Namespace,
    output_root: Path,
    version: str,
    *,
    frontend_prepared: bool = False,
) -> Path:
    validate_release_directory(output_root)
    if not frontend_prepared:
        prepare_frontend(args)
    icon = resolve_icon(args.icon)
    if icon is None:
        raise PackagingError("No se encontro el icono de Dagflow. Usa --icon RUTA.")
    splash = resolve_splash(args.splash)
    if splash is None:
        raise PackagingError("No se encontro dagflow-splash.png. Usa --splash RUTA.")

    work_root = user_build_cache_root() / "work"
    work_root.mkdir(parents=True, exist_ok=True)
    build_dir = Path(tempfile.mkdtemp(prefix="onefile-", dir=str(work_root)))
    payload_fingerprint = runtime_payload_fingerprint()
    jobs = recommended_nuitka_jobs(args)
    profile = "memoria limitada" if args.low_memory_build else "rápido"
    emit(
        "[dagflow desktop] Perfil de compilación: "
        f"{profile} · {jobs} trabajo(s) C · LTO desactivado · ccache persistente"
    )
    emit(f"[dagflow desktop] Caché reutilizable: {user_build_cache_root() / 'nuitka'}")
    try:
        build_icon = (
            prepare_windows_icon(icon, build_dir)
            if sys.platform.startswith("win")
            else icon
        )
        run(
            nuitka_command(
                args,
                build_dir,
                version,
                build_icon,
                splash,
                payload_fingerprint=payload_fingerprint,
            ),
            env=build_environment(),
        )
        candidate = locate_onefile(build_dir)
        try:
            size, digest = validate_onefile(
                candidate,
                smoke_test=not args.skip_smoke_test,
                payload_fingerprint=payload_fingerprint,
            )
        except PackagingError as exc:
            recovery = preserve_failed_candidate(candidate, version)
            raise PackagingError(
                f"{exc}\nEl EXE compilado NO se elimino; quedo preservado en: {recovery}"
            ) from exc
        executable = publish_onefile(candidate, output_root)
    finally:
        shutil.rmtree(build_dir, ignore_errors=True)

    emit(f"\n[dagflow desktop] Ejecutable unico: {executable}")
    emit(f"[dagflow desktop] Tamano: {size:,} bytes")
    emit(f"[dagflow desktop] SHA-256: {digest}")
    return executable


def build_standalone(
    args: argparse.Namespace,
    output_root: Path,
    version: str,
    *,
    frontend_prepared: bool = False,
) -> Path:
    """Build the fastest-launching Windows distribution as a directory."""
    if not frontend_prepared:
        prepare_frontend(args)
    icon = resolve_icon(args.icon)
    if icon is None:
        raise PackagingError("No se encontro el icono de Dagflow. Usa --icon RUTA.")
    work_root = user_build_cache_root() / "work"
    work_root.mkdir(parents=True, exist_ok=True)
    build_dir = Path(tempfile.mkdtemp(prefix="standalone-", dir=str(work_root)))
    emit(
        "[dagflow desktop] Edición rápida standalone: sin extracción inicial, "
        f"{recommended_nuitka_jobs(args)} trabajo(s) C y ccache persistente"
    )
    try:
        build_icon = prepare_windows_icon(icon, build_dir) if sys.platform.startswith("win") else icon
        run(
            nuitka_command(args, build_dir, version, build_icon, None),
            env=build_environment(),
        )
        source_dir, candidate = locate_standalone(build_dir)
        size, digest = validate_onefile(candidate, smoke_test=not args.skip_smoke_test)
        executable = publish_standalone(source_dir, output_root)
    finally:
        shutil.rmtree(build_dir, ignore_errors=True)
    emit(f"\n[dagflow desktop] Edición rápida instalada: {executable.parent}")
    emit(f"[dagflow desktop] Lanzador: {executable.name} · {size:,} bytes · SHA-256 {digest}")
    return executable


def _positive_jobs(value: str) -> int:
    try:
        jobs = int(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("--jobs debe ser un número entero") from exc
    if not 1 <= jobs <= 32:
        raise argparse.ArgumentTypeError("--jobs debe estar entre 1 y 32")
    return jobs


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Diagnostica y genera Dagflow onefile o standalone rápido con Nuitka.",
    )
    parser.add_argument(
        "action",
        nargs="?",
        choices=("gui", "doctor", "onefile", "standalone", "exe", "recover"),
        default=None,
        help=(
            "Accion. doctor/--doctor diagnostican el entorno; onefile/exe generan un único Dagflow.exe; standalone genera la edición rápida; recover publica un EXE "
            "ya compilado sin ejecutar Nuitka. Default: gui."
        ),
    )
    parser.add_argument(
        "--doctor",
        action="store_true",
        help="Diagnostica el entorno de empaquetado sin abrir la interfaz ni compilar (equivale a doctor).",
    )
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument(
        "--candidate",
        type=Path,
        default=None,
        help="Ruta opcional al Dagflow.exe ya compilado usada por recover.",
    )
    parser.add_argument("--version", default=None, help="Version del producto; por defecto usa Dagflow.")
    parser.add_argument("--icon", default=None, help="PNG o ICO del zorro de Dagflow.")
    parser.add_argument(
        "--splash",
        default=None,
        help="PNG completo mostrado mientras se inicia el ejecutable onefile.",
    )
    parser.add_argument(
        "--install-runtime-dependencies",
        action="store_true",
        help="Instala Dagflow y sus dependencias en el Python actual antes de validar.",
    )
    parser.add_argument(
        "--install-build-tools",
        action="store_true",
        help="Instala requirements-build.txt en el Python actual antes de validar.",
    )
    parser.add_argument(
        "--rebuild-frontend",
        action="store_true",
        help="Reconstruye Vite; por defecto reutiliza y verifica src/dagflow/static.",
    )
    parser.add_argument(
        "--skip-frontend-install",
        action="store_true",
        help="Con --rebuild-frontend, omite npm ci y reutiliza node_modules.",
    )
    build_profile = parser.add_mutually_exclusive_group()
    build_profile.add_argument(
        "--jobs",
        type=_positive_jobs,
        default=None,
        metavar="N",
        help="Cantidad de compiladores C paralelos. Por defecto se ajusta a CPU y RAM.",
    )
    build_profile.add_argument(
        "--low-memory-build",
        action="store_true",
        help="Compila con un solo trabajo. Úsalo únicamente si el perfil rápido agota la RAM.",
    )
    console_group = parser.add_mutually_exclusive_group()
    console_group.add_argument(
        "--windowed",
        dest="windowed",
        action="store_true",
        help="Genera la app final sin terminal (comportamiento predeterminado).",
    )
    console_group.add_argument(
        "--console",
        dest="windowed",
        action="store_false",
        help="Muestra una consola técnica para diagnosticar una compilación.",
    )
    parser.set_defaults(windowed=True)
    parser.add_argument(
        "--skip-smoke-test",
        action="store_true",
        help="Omite el autodiagnostico del EXE. Solo para diagnostico; no recomendado.",
    )
    args = parser.parse_args(argv)
    if args.doctor and args.action not in {None, "doctor"}:
        parser.error("--doctor no se puede combinar con otra acción; úsalo solo o con doctor.")
    args.action = "doctor" if args.doctor else (args.action or "gui")
    del args.doctor
    return args


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    output_root = args.output_dir.expanduser()
    if args.action == "standalone" and output_root == DEFAULT_OUTPUT:
        output_root = DEFAULT_STANDALONE_OUTPUT
    if not output_root.is_absolute():
        output_root = (ROOT / output_root).resolve()
    output_root.mkdir(parents=True, exist_ok=True)
    try:
        install_requested_dependencies(args)
        if args.action == "gui":
            try:
                from scripts.desktop_packager_gui import launch_gui
            except ImportError as exc:
                if exc.name and exc.name.startswith("PyQt6"):
                    raise PackagingError(
                        "PyQt6 no esta instalado. Ejecuta primero: "
                        f"{sys.executable} -m pip install -r {BUILD_REQUIREMENTS}"
                    ) from exc
                raise
            return launch_gui(sys.modules[__name__])
        # A broken or stale Vite bundle is precisely what --rebuild-frontend
        # must repair. Rebuild it before the mandatory static-bundle gate;
        # otherwise the gate rejects the command before the repair can run.
        frontend_prepared = False
        if args.rebuild_frontend and args.action in {"doctor", "onefile", "standalone", "exe"}:
            prepare_frontend(args)
            frontend_prepared = True
        require_windows = args.action in {"doctor", "onefile", "standalone", "exe", "recover"}
        checks = collect_checks(
            require_windows=require_windows,
            icon=args.icon,
            splash=args.splash,
        )
        if not print_checks(checks):
            emit("\nSugerencias:")
            emit(f"  {sys.executable} -m pip install -e {ROOT}")
            emit(f"  {sys.executable} -m pip install -r {BUILD_REQUIREMENTS}")
            return 2
        if args.action == "doctor":
            return 0
        if args.action == "recover":
            recover_onefile(args, output_root)
            emit("\nDagflow.exe fue recuperado sin recompilar.")
            return 0
        version = package_version(args.version)
        if args.action == "standalone":
            build_standalone(
                args,
                output_root,
                version,
                frontend_prepared=frontend_prepared,
            )
            emit("\nDagflow standalone fue generado y validado correctamente.")
        else:
            build_onefile(
                args,
                output_root,
                version,
                frontend_prepared=frontend_prepared,
            )
            emit("\nDagflow.exe fue generado y validado correctamente.")
        return 0
    except PackagingError as exc:
        emit(f"\n[dagflow desktop] ERROR: {exc}")
        return 1
    except KeyboardInterrupt:
        emit("\n[dagflow desktop] Empaquetado cancelado por el usuario.")
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
