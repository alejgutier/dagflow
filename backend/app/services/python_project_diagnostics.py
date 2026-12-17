"""Read-only checks of the interpreter and dependencies Python Project will use.

No clone, pip invocation, installation, setup.py execution or project import is
performed here. Preparation remains the executor's responsibility.
"""
from __future__ import annotations

import json
import os
import subprocess
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from packaging.requirements import InvalidRequirement, Requirement
from packaging.specifiers import InvalidSpecifier, SpecifierSet
from packaging.utils import canonicalize_name
try:
    import tomllib
except ImportError:
    import tomli as tomllib

from ..engine import external_python, source_manager
from ..engine.project_environment import read_requirements, resolve_venv, venv_python
from ..models.project import ProjectSource
from .native_dialog import hidden_window_subprocess_kwargs


@dataclass(frozen=True)
class EnvironmentCheck:
    key: str
    status: str
    label: str
    message: str
    action: str | None = None


# -I removes the project cwd and inherited PYTHONPATH from sys.path. Distribution
# metadata is read without importing third-party packages or user entry points.
_PROBE = r'''
try:
    import importlib.metadata as md
except ImportError:
    try:
        import importlib_metadata as md
    except ImportError:
        md = None
import json, os, platform, sys
packages = {}
for dist in (md.distributions() if md else []):
    name = dist.metadata.get("Name")
    if name:
        packages[name] = {"version": dist.version, "requires": dist.requires or [],
                          "python": dist.metadata.get("Requires-Python") or ""}
print("::dagflow:environment:" + json.dumps({
    "version": platform.python_version(), "executable": sys.executable,
    "prefix": sys.prefix, "base_prefix": sys.base_prefix,
    "markers": {"implementation_name": sys.implementation.name,
        "implementation_version": platform.python_version(), "os_name": os.name,
        "platform_machine": platform.machine(), "platform_release": platform.release(),
        "platform_system": platform.system(), "platform_version": platform.version(),
        "python_full_version": platform.python_version(),
        "platform_python_implementation": platform.python_implementation(),
        "python_version": "%s.%s" % sys.version_info[:2], "sys_platform": sys.platform},
    "packages": packages, "metadata_available": md is not None}, ensure_ascii=True))
'''


class EnvironmentProbeError(RuntimeError):
    pass


def probe_interpreter(python: str) -> dict[str, Any]:
    if not external_python.candidate_is_safe(python):
        raise EnvironmentProbeError("El ejecutable seleccionado no es un intérprete Python externo válido.")
    try:
        completed = subprocess.run(
            [python, "-I", "-B", "-c", _PROBE],
            cwd=Path(python).parent if Path(python).is_absolute() else None,
            capture_output=True, text=True, encoding="utf-8", errors="replace",
            timeout=8, stdin=subprocess.DEVNULL,
            env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
            **hidden_window_subprocess_kwargs(),
        )
    except subprocess.TimeoutExpired:
        raise EnvironmentProbeError("Python no respondió a la revisión en 8 segundos.") from None
    except OSError:
        raise EnvironmentProbeError("No se pudo iniciar el Python seleccionado; revisa la ruta y sus permisos.") from None
    # Do not expose stderr/stdout: startup hooks can print credentials or index URLs.
    if completed.returncode != 0 or len(completed.stdout) > 8 * 1024 * 1024:
        raise EnvironmentProbeError("Python no pudo consultar sus metadatos; revisa que el entorno esté íntegro.")
    try:
        # Some corporate sitecustomize hooks print startup messages. Read only
        # our tagged response, without returning those messages to the caller.
        raw = next(line[len("::dagflow:environment:"):] for line in reversed(completed.stdout.splitlines())
                   if line.startswith("::dagflow:environment:"))
        result = json.loads(raw)
        if not isinstance(result, dict) or not all(result.get(key) for key in ("version", "prefix", "markers")):
            raise ValueError("incomplete probe")
        packages = result["packages"]
        result["packages"] = {canonicalize_name(name): value for name, value in packages.items()}
    except (ValueError, KeyError, TypeError, AttributeError, StopIteration):
        raise EnvironmentProbeError("Python devolvió metadatos incompletos; no se pudo verificar el entorno.") from None
    return result


def _dependency_checks(workdir: Path, runtime: dict[str, Any], *, automatic: bool, include_package: bool = True) -> list[EnvironmentCheck]:
    if not runtime.get("metadata_available", True):
        return [EnvironmentCheck("dependencies_partial", "warning", "Revisión parcial de dependencias",
                                 "Este Python no dispone de importlib.metadata ni de su alternativa importlib_metadata. "
                                 "Se verificó el intérprete, pero no se pudo consultar el inventario de paquetes.",
                                 "Comprueba las dependencias en ese entorno; Dagflow conserva su política de preparación.")]
    req = workdir / "requirements.txt"
    manifest = read_requirements(req) if req.is_file() else None
    checks: list[EnvironmentCheck] = []
    if manifest and manifest.errors:
        checks.append(EnvironmentCheck("requirements_files", "error", "Archivos de requisitos inaccesibles",
                                       " ".join(manifest.errors[:3]), "Corrige las rutas -r/-c de requirements.txt."))
    packages = runtime["packages"]
    markers = runtime["markers"]
    roots: list[Requirement] = []
    constraints: list[Requirement] = []
    partial = bool(manifest and manifest.incomplete)
    declarations = list(manifest.requirements) if manifest else []
    pyproject = workdir / "pyproject.toml"
    if include_package and pyproject.is_file():
        try:
            if pyproject.stat().st_size > 1024 * 1024:
                raise ValueError("large metadata")
            metadata = tomllib.loads(pyproject.read_text(encoding="utf-8")).get("project", {})
            declarations.extend((value, False) for value in metadata.get("dependencies", []))
            python_spec = metadata.get("requires-python")
            if python_spec and not SpecifierSet(python_spec).contains(runtime["version"], prereleases=True):
                checks.append(EnvironmentCheck("python_version", "error", "Versión de Python incompatible",
                                               f"El proyecto requiere Python {python_spec}; se seleccionó {runtime['version']}.",
                                               "Selecciona un entorno compatible en Proyectos."))
            partial = partial or bool(metadata.get("dynamic")) or not bool(metadata)
        except (OSError, ValueError, TypeError, AttributeError):
            partial = True
    if include_package and not manifest and not declarations:
        partial = partial or (workdir / "setup.py").exists() or (workdir / "setup.cfg").exists()
    for raw, constraint in declarations:
        try:
            item = Requirement(raw)
            if item.marker and not item.marker.evaluate({**markers, "extra": ""}):
                continue
        except (InvalidRequirement, ValueError, KeyError, TypeError):
            partial = True
            continue
        (constraints if constraint else roots).append(item)
        partial = partial or bool(item.url)

    issues: list[str] = []
    visited: set[tuple[str, tuple[str, ...]]] = set()
    queue = list(roots)
    # A constraint restricts an installed/required distribution; it does not
    # install an otherwise unused package (pip's -c semantics).
    constrained: set[str] = set()
    while queue and len(visited) < 5000:
        item = queue.pop()
        name = canonicalize_name(item.name)
        identity = (name, tuple(sorted(item.extras)))
        installed = packages.get(name)
        if not installed:
            issues.append(f"{item.name}: falta")
            continue
        version = installed["version"]
        try:
            if item.specifier and not item.specifier.contains(version, prereleases=True):
                issues.append(f"{item.name}: instalado {version}, requerido {item.specifier}")
        except ValueError:
            partial = True
        if identity in visited:
            continue
        visited.add(identity)
        constrained.add(name)
        try:
            python_spec = installed.get("python")
            if python_spec and not SpecifierSet(python_spec).contains(runtime["version"], prereleases=True):
                issues.append(f"{item.name}: requiere Python {python_spec}")
        except (InvalidSpecifier, ValueError):
            partial = True
        for raw in installed.get("requires", []):
            try:
                dependency = Requirement(raw)
                if dependency.marker and not any(
                    dependency.marker.evaluate({**markers, "extra": extra})
                    for extra in {"", *item.extras}
                ):
                    continue
                queue.append(dependency)
            except (InvalidRequirement, ValueError, KeyError):
                partial = True
    partial = partial or bool(queue)
    for item in constraints:
        name = canonicalize_name(item.name)
        installed = packages.get(name)
        if installed and name in constrained:
            try:
                if item.specifier and not item.specifier.contains(installed["version"], prereleases=True):
                    issues.append(f"{item.name}: instalado {installed['version']}, restricción {item.specifier}")
            except ValueError:
                partial = True
    issues = list(dict.fromkeys(issues))
    if issues:
        detail = "; ".join(issues[:6]) + (f"; y {len(issues) - 6} diferencia(s) más" if len(issues) > 6 else "")
        checks.append(EnvironmentCheck(
            "dependencies", "warning" if automatic else "error", "Dependencias por preparar" if automatic else "Dependencias incompatibles o faltantes",
            detail + (". Dagflow aplicará la política de instalación antes de ejecutar." if automatic else "."),
            "Revisa requirements.txt y la política del proyecto." if automatic else
            "Prepara estas dependencias en el entorno seleccionado o elige un entorno compatible en Proyectos.",
        ))
    else:
        checks.append(EnvironmentCheck("dependencies", "ok", "Dependencias verificadas",
                                       f"{len(visited)} paquete(s) comprobado(s) con el Python seleccionado; "
                                       f"{manifest.files if manifest else 0} archivo(s) de requisitos revisado(s)."
                                       if declarations else "No hay dependencias estáticas declaradas para comprobar."))
    if partial:
        checks.append(EnvironmentCheck("dependencies_partial", "warning", "Revisión parcial de dependencias",
                                       "Hay referencias editables, remotas o metadatos dinámicos que requieren la validación de pip. "
                                       "Esta revisión no confirma su instalación ni su procedencia.",
                                       "Revisa la preparación del entorno y el registro de instalación al ejecutar."))
    return checks


def inspect_project_environment(
    project,
    *,
    workdir: Path | None = None,
    probe_cache: dict[str, dict[str, Any] | EnvironmentProbeError] | None = None,
    include_package: bool = True,
) -> list[EnvironmentCheck]:
    """Mirror the executor's selection, preserving explicit external venvs.

    Automatic environments can be created/repaired during normal preparation;
    missing packages are warnings there, never a first-run blocker.
    """
    source_will_refresh = (
        workdir is None and project.source == ProjectSource.AZURE_DEVOPS
        and not getattr(project, "preserve_local_source", False)
    )
    if workdir is None:
        source = source_manager.get_project_source_status(project)
        if not source.get("prepared"):
            return [EnvironmentCheck("source_pending", "warning", "Entorno pendiente de preparar",
                                     "El código aún no está disponible localmente. El entorno se revisará al preparar el proyecto.",
                                     "Prepara el código desde Proyectos para revisar sus dependencias.")]
        workdir = Path(str(source["path"]))
    if not workdir.is_dir():
        return [EnvironmentCheck("source_directory", "error", "Carpeta de proyecto no disponible",
                                 "La ruta del proyecto no apunta a una carpeta accesible.",
                                 "Selecciona la carpeta raíz del proyecto en Proyectos.")]
    directory, explicit = resolve_venv(workdir, getattr(project, "venv_path", None))
    python = str(venv_python(directory))
    ready = Path(python).is_file()
    if explicit and not ready:
        return [EnvironmentCheck("venv_missing", "error", "Entorno configurado no disponible",
                                 f"No se encontró Python en {python}. El entorno externo debe estar preparado.",
                                 "Selecciona la carpeta raíz del entorno (no Scripts/bin ni python.exe) en Proyectos.")]
    checks: list[EnvironmentCheck] = []
    if not ready:
        logs: list[str] = []
        try:
            python = external_python.resolve_python(getattr(project, "python_executable", None),
                                                     log=lambda _stream, message: logs.append(message))
        except RuntimeError:
            return [EnvironmentCheck("python_missing", "error", "Python no disponible",
                                     "No hay un intérprete Python externo disponible para crear el entorno del proyecto.",
                                     "Configura un ejecutable Python válido en Proyectos.")]
        if logs:
            checks.append(EnvironmentCheck("python_fallback", "warning", "Python configurado no disponible",
                                           f"Se usará el intérprete alternativo {python} para preparar el entorno.",
                                           "Revisa el campo Ejecutable Python del proyecto si necesitas una versión específica."))
        checks.append(EnvironmentCheck("venv_pending", "warning", "Preparación automática del entorno",
                                       f"Dagflow preparará {directory} con {python} antes de ejecutar."))
        # Detect alternatives only to explain the selection, never adopt an
        # unrelated environment and accidentally install packages into it.
        alternatives = []
        try:
            for entry in sorted(workdir.iterdir())[:200]:
                if entry != directory and entry.is_dir() and (
                    (entry / "pyvenv.cfg").is_file() or (entry / "conda-meta").is_dir()
                ):
                    alternatives.append(entry.name)
        except OSError:
            pass
        if alternatives:
            checks.append(EnvironmentCheck("venv_alternatives", "warning", "Otros entornos detectados",
                                           "Carpetas detectadas: " + ", ".join(alternatives[:5]) + ".",
                                           "Para reutilizar uno, selecciona su carpeta en Ambiente virtual externo del proyecto."))
    cache = probe_cache if probe_cache is not None else {}
    if python not in cache:
        try:
            cache[python] = probe_interpreter(python)
        except EnvironmentProbeError as exc:
            cache[python] = exc
    runtime = cache[python]
    if isinstance(runtime, EnvironmentProbeError):
        checks.append(EnvironmentCheck("python_probe", "error", "Python no verificable", str(runtime),
                                       "Comprueba que el intérprete del entorno inicia correctamente; selecciona otro si está dañado."))
        return checks
    checks.append(EnvironmentCheck("python", "ok", "Python seleccionado",
                                   f"Python {runtime['version']} · {python} · " +
                                   ("entorno externo" if explicit else "entorno administrado por Dagflow" if ready else "base para el nuevo entorno")))
    if ready:
        if Path(runtime["prefix"]).resolve() != directory.resolve():
            checks.append(EnvironmentCheck("venv_identity", "error", "El Python apunta a otro entorno",
                                           f"Se esperaba {directory}, pero Python está usando {runtime['prefix']}.",
                                           "Selecciona un entorno preparado en este equipo; evita copiar entornos entre equipos."))
        needs_pip = (bool(project.install_requirements) and (workdir / "requirements.txt").is_file()) or (include_package and any(
            (workdir / name).is_file() for name in ("pyproject.toml", "setup.py", "setup.cfg")
        ))
        if not explicit and needs_pip and runtime.get("metadata_available", True) and "pip" not in runtime["packages"]:
            checks.append(EnvironmentCheck("pip_missing", "error", "El entorno no tiene pip",
                                           "La preparación automática necesita pip en el entorno del proyecto.",
                                           "Repara pip en ese entorno o selecciona un entorno externo ya preparado."))
        automatic = not explicit and (bool(project.install_requirements) or (include_package and any(
            (workdir / name).is_file() for name in ("pyproject.toml", "setup.py", "setup.cfg")
        )))
        if automatic and getattr(project, "install_requirements_policy", "") == "first_run":
            # first_run deliberately does not repair an unchanged manifest.
            # Report an actionable blocker instead of promising an auto-repair.
            try:
                state = json.loads((directory / ".dagflow" / f"requirements-project-{project.id}.json").read_text(encoding="utf-8"))
                if (workdir / "requirements.txt").is_file():
                    manifest = read_requirements(workdir / "requirements.txt")
                    already_installed = (
                        manifest.cacheable
                        and state.get("requirements_sha256") == manifest.fingerprint
                        and state.get("python") == python
                        and bool(state.get("upgrade_requirements")) == bool(getattr(project, "upgrade_requirements", False))
                    )
                    automatic = not already_installed
            except (OSError, ValueError, AttributeError):
                pass
        checks.extend(_dependency_checks(workdir, runtime, automatic=automatic, include_package=include_package))
    elif (workdir / "requirements.txt").is_file():
        manifest = read_requirements(workdir / "requirements.txt")
        checks.append(EnvironmentCheck("dependencies_pending", "warning", "Dependencias pendientes de preparar",
                                       "Se verificarán en el nuevo entorno; los paquetes del Python base no se toman como instalados en él."))
        if manifest.errors:
            checks.append(EnvironmentCheck("requirements_files", "error", "Archivos de requisitos inaccesibles",
                                           " ".join(manifest.errors[:3]), "Corrige las rutas -r/-c de requirements.txt."))
    if source_will_refresh:
        checks = [EnvironmentCheck(check.key, "warning", check.label,
                                   check.message + " Se volverá a verificar después de actualizar el código de Azure DevOps.",
                                   check.action)
                  if check.status == "error" and check.key in {"dependencies", "python_version", "requirements_files"}
                  else check for check in checks]
    return checks


_runtime_probes: OrderedDict[tuple[str, str], tuple[float, dict[str, Any]]] = OrderedDict()
_runtime_probes_lock = threading.Lock()


def assert_prepared_environment(
    *, workdir: Path, python: str, venv_dir: Path, fingerprint: str, include_package: bool,
) -> str:
    """Last check after normal preparation, before any project code is run.

    Cache metadata briefly by the executor's environment fingerprint. Loops and
    nodes sharing an unchanged venv do not start a probe on every iteration.
    Never cache failures; an externally repaired environment is usable at once.
    """
    key = (python, fingerprint)
    now = time.monotonic()
    with _runtime_probes_lock:
        cached = _runtime_probes.get(key)
        if cached and now - cached[0] < 30:
            runtime = cached[1]
            _runtime_probes.move_to_end(key)
        else:
            runtime = None
    if runtime is None:
        runtime = probe_interpreter(python)
        with _runtime_probes_lock:
            _runtime_probes[key] = (now, runtime)
            while len(_runtime_probes) > 128:
                _runtime_probes.popitem(last=False)
    if Path(runtime["prefix"]).resolve() != venv_dir.resolve():
        with _runtime_probes_lock:
            _runtime_probes.pop(key, None)
        raise RuntimeError("El Python seleccionado está usando otro entorno. Revisa Ambiente virtual externo en Proyectos.")
    errors = [check for check in _dependency_checks(workdir, runtime, automatic=False, include_package=include_package)
              if check.status == "error"]
    if errors:
        # A conflict must not leave a stale metadata fast path after a repair.
        with _runtime_probes_lock:
            _runtime_probes.pop(key, None)
        check = errors[0]
        raise RuntimeError(f"{check.label}: {check.message} Acción: {check.action}")
    return str(runtime["version"])
