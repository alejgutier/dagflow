"""Shared isolated runtime management for Sparky nodes."""
from __future__ import annotations

import json
import hashlib
import os
import re
import shutil
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

from ..config import settings
from .external_python import virtualenv_environment
from .process_runner import hidden_subprocess_kwargs, run_subprocess


LogFn = Callable[[str, str], None]
RUNNER_VERSION = 2
_PACKAGE_OPERATOR_RE = re.compile(r"(===|==|~=|!=|<=|>=|<|>)")
_REQUIRED_RUNTIME_PACKAGES = (
    "packaging==26.2",
    "polars==1.35.2",
    "pyarrow==21.0.0",
    "pandas==2.2.3",
    "openpyxl==3.1.5",
    "xlrd==2.0.2",
)


@dataclass(frozen=True)
class SparkyRuntime:
    python: str
    venv_dir: Path
    base_python: str
    package_spec: str
    extra_packages: tuple[str, ...]
    python_tag: str
    package_key: str


def sparky_package_spec() -> str:
    package = str(settings.sparky_bc_package or "sparky-bc").strip()
    version = str(settings.sparky_bc_version or "").strip()
    if not package:
        package = "sparky-bc"
    if version and not _package_has_version_constraint(package):
        return f"{package}=={version}"
    return package


def sparky_runtime_root() -> Path:
    raw = str(settings.sparky_runtime_root or "").strip()
    root = Path(raw).expanduser() if raw else Path.home() / ".dagflow" / "runtimes" / "sparky"
    return root.resolve()


def sparky_extra_packages() -> tuple[str, ...]:
    packages = [
        *_split_package_list(settings.sparky_runtime_extra_packages_raw),
        *_REQUIRED_RUNTIME_PACKAGES,
    ]
    deduped: list[str] = []
    positions: dict[str, int] = {}
    for package in packages:
        key = _package_name(package).lower()
        if not key:
            continue
        if key in positions:
            deduped[positions[key]] = package
            continue
        positions[key] = len(deduped)
        deduped.append(package)
    return tuple(deduped)


def ensure_sparky_runtime(
    *,
    base_python: str,
    log: LogFn,
    cancel_event: Any,
    timeout: int | None,
) -> SparkyRuntime:
    package_spec = sparky_package_spec()
    extra_packages = sparky_extra_packages()
    python_tag = _python_version_tag(base_python)
    package_key = _package_key(package_spec)
    venv_dir = sparky_runtime_root() / python_tag / package_key
    venv_python = _venv_python(venv_dir)
    state_path = venv_dir / ".dagflow-sparky-runtime.json"
    runtime = SparkyRuntime(
        python=str(venv_python),
        venv_dir=venv_dir,
        base_python=base_python,
        package_spec=package_spec,
        extra_packages=extra_packages,
        python_tag=python_tag,
        package_key=package_key,
    )

    lock_dir = venv_dir.parent / f".{venv_dir.name}.lock"
    with _RuntimeDirectoryLock(lock_dir, log=log):
        if not venv_python.exists():
            _create_runtime_venv(
                venv_dir=venv_dir,
                venv_python=venv_python,
                base_python=base_python,
                log=log,
                cancel_event=cancel_event,
                timeout=timeout,
            )

        if _runtime_is_ready(
            python=str(venv_python),
            package_spec=package_spec,
            extra_packages=extra_packages,
            state_path=state_path,
        ):
            log("system", f"[dagflow] Sparky isolated runtime listo: {venv_dir}")
            return runtime

        packages = [package_spec, *extra_packages]
        if package_spec == "sparky-bc":
            log(
                "system",
                "[dagflow] Sparky se instalará sin pin exacto. Para evitar backtracking en Artifactory, "
                "configura DAGFLOW_SPARKY_BC_VERSION con la versión corporativa aprobada.",
            )
        log("system", f"[dagflow] Instalando runtime Sparky compartido en {venv_dir}")
        rc = run_subprocess(
            [
                str(venv_python),
                "-m",
                "pip",
                "install",
                "--disable-pip-version-check",
                "--upgrade-strategy",
                "only-if-needed",
                *packages,
            ],
            cwd=venv_dir,
            on_line=log,
            cancel_event=cancel_event,
            timeout=timeout or 0,
        )
        if rc != 0:
            raise RuntimeError(
                f"No se pudo instalar el runtime aislado de Sparky (rc={rc}). "
                "Revisa acceso al índice corporativo y fija DAGFLOW_SPARKY_BC_VERSION con la versión aprobada."
            )

        check_rc = run_subprocess(
            [str(venv_python), "-m", "pip", "check"],
            cwd=venv_dir,
            on_line=log,
            cancel_event=cancel_event,
            timeout=timeout or 0,
        )
        if check_rc != 0:
            raise RuntimeError(
                "pip check detectó conflictos dentro del runtime aislado de Sparky. "
                f"Runtime: {venv_dir}"
            )

        if not _runtime_is_ready(
            python=str(venv_python),
            package_spec=package_spec,
            extra_packages=extra_packages,
            state_path=state_path,
            write_state=True,
        ):
            raise RuntimeError(
                "El runtime aislado de Sparky se instaló, pero no pudo importar sparky_bc. "
                f"Runtime: {venv_dir}"
            )
        log("system", f"[dagflow] Sparky isolated runtime listo: {venv_dir}")
        return runtime


def _package_has_version_constraint(package: str) -> bool:
    return bool(_PACKAGE_OPERATOR_RE.search(package) or "@" in package or package.startswith(("git+", "http://", "https://")))


def _split_package_list(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, (list, tuple, set)):
        return [str(item).strip() for item in value if str(item).strip()]
    text = str(value).strip()
    if not text:
        return []
    return [part.strip() for part in re.split(r"[\n,;]+", text) if part.strip()]


def _package_name(package_spec: str) -> str:
    raw = str(package_spec or "").strip()
    if not raw:
        return ""
    if raw.startswith(("git+", "http://", "https://")):
        return raw
    if "@" in raw:
        raw = raw.split("@", 1)[0]
    match = _PACKAGE_OPERATOR_RE.search(raw)
    if match:
        raw = raw[: match.start()]
    return raw.strip().replace("_", "-")


def _expected_version(package_spec: str) -> str:
    match = re.search(r"==\s*([^,;\s]+)", package_spec)
    return match.group(1).strip() if match else ""


def _distribution_name(package_spec: str) -> str:
    return _package_name(package_spec) or "sparky-bc"


def _package_key(package_spec: str) -> str:
    name = _distribution_name(package_spec)
    version = _expected_version(package_spec) or "unpinned"
    return _slug(f"{name}-{version}")


def _slug(value: str, *, max_length: int = 64) -> str:
    slug = re.sub(r"[^A-Za-z0-9._-]+", "-", value).strip("-._")
    slug = slug or "runtime"
    if len(slug) <= max_length:
        return slug
    digest = hashlib.sha256(value.encode("utf-8", errors="replace")).hexdigest()[:12]
    return f"{slug[: max_length - len(digest) - 1]}-{digest}"


def _python_version_tag(base_python: str) -> str:
    code = "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}')"
    try:
        result = subprocess.run(
            [base_python, "-c", code],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
            **hidden_subprocess_kwargs(),
        )
    except Exception:
        return f"python-{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}"
    tag = result.stdout.strip()
    if result.returncode == 0 and tag:
        return _slug(f"python-{tag}")
    return f"python-{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}"


def _venv_python(venv_dir: Path) -> Path:
    if os.name == "nt":
        return venv_dir / "Scripts" / "python.exe"
    return venv_dir / "bin" / "python"


def _venv_create_commands(base_python: str, venv_dir: Path) -> list[list[str]]:
    target = str(venv_dir)
    commands: list[list[str]] = []
    virtualenv_bin = shutil.which("virtualenv")
    if virtualenv_bin:
        commands.append([virtualenv_bin, "-p", base_python, target])
    commands.append([base_python, "-m", "venv", target])
    commands.append([base_python, "-m", "virtualenv", target])
    deduped: list[list[str]] = []
    seen: set[tuple[str, ...]] = set()
    for command in commands:
        key = tuple(command)
        if key not in seen:
            seen.add(key)
            deduped.append(command)
    return deduped


def _create_runtime_venv(
    *,
    venv_dir: Path,
    venv_python: Path,
    base_python: str,
    log: LogFn,
    cancel_event: Any,
    timeout: int | None,
) -> None:
    action = "Reparando" if venv_dir.exists() else "Creando"
    log("system", f"[dagflow] {action} runtime aislado de Sparky: {venv_dir}")
    venv_dir.parent.mkdir(parents=True, exist_ok=True)
    attempted: list[str] = []
    for command in _venv_create_commands(base_python, venv_dir):
        if getattr(cancel_event, "is_set", lambda: False)():
            raise RuntimeError("Preparación del runtime Sparky cancelada")
        attempted.append(" ".join(command))
        rc = run_subprocess(
            command,
            cwd=venv_dir.parent,
            env=virtualenv_environment(sparky_runtime_root()),
            on_line=log,
            cancel_event=cancel_event,
            timeout=timeout or 0,
        )
        if rc == 0 and venv_python.exists():
            return
        log("system", f"[dagflow] No se pudo crear runtime Sparky con rc={rc}; probando fallback")
    raise RuntimeError(f"No se pudo preparar el runtime aislado de Sparky. Comandos probados: {'; '.join(attempted)}")


def _runtime_is_ready(
    *,
    python: str,
    package_spec: str,
    extra_packages: tuple[str, ...],
    state_path: Path,
    write_state: bool = False,
) -> bool:
    if not Path(python).exists():
        return False
    expected_state = {
        "runner_version": RUNNER_VERSION,
        "package_spec": package_spec,
        "extra_packages": list(extra_packages),
    }
    if not write_state and not _runtime_state_matches(state_path, expected_state):
        return False
    code = r"""
import codecs
import importlib
import importlib.metadata as metadata
import json
import sys

def search_function(encoding):
    if encoding.replace("-", "_").lower() == "future_fstrings":
        return codecs.lookup("utf-8")
    return None

codecs.register(search_function)
payload = json.loads(sys.argv[1])
errors = []
for module_name in payload["modules"]:
    try:
        importlib.import_module(module_name)
    except Exception as exc:
        errors.append(f"{module_name}: {exc}")
versions = {}
for item in payload["distributions"]:
    dist = item["name"]
    expected = item["expected_version"]
    try:
        version = metadata.version(dist)
    except Exception:
        version = ""
    versions[dist] = version
    if expected and not version:
        errors.append(f"{dist} version could not be resolved")
    elif expected and version != expected:
        errors.append(f"{dist} version {version} != {expected}")
main_dist = payload["main_distribution"]
print(json.dumps({"ok": not errors, "errors": errors, "version": versions.get(main_dist, ""), "versions": versions}, ensure_ascii=False))
sys.exit(0 if not errors else 1)
"""
    modules = ["sparky_bc"]
    modules.extend(_import_module_name(package) for package in extra_packages)
    distribution_specs = [package_spec, *extra_packages]
    payload = {
        "modules": [module for module in modules if module],
        "main_distribution": _distribution_name(package_spec),
        "distributions": [
            {"name": _distribution_name(package), "expected_version": _expected_version(package)}
            for package in distribution_specs
            if _distribution_name(package)
        ],
    }
    try:
        result = subprocess.run(
            [python, "-c", code, json.dumps(payload, ensure_ascii=False)],
            capture_output=True,
            text=True,
            timeout=45,
            check=False,
            **hidden_subprocess_kwargs(),
        )
    except Exception:
        return False
    if result.returncode != 0:
        return False
    if write_state:
        state_path.write_text(
            json.dumps(
                {
                    "runner_version": RUNNER_VERSION,
                    "package_spec": package_spec,
                    "package_version": _read_status_version(result.stdout),
                    "extra_packages": list(extra_packages),
                    "updated_at": int(time.time()),
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
    return True


def _runtime_state_matches(state_path: Path, expected: dict[str, Any]) -> bool:
    try:
        state = json.loads(state_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError, TypeError):
        return False
    return all(state.get(key) == value for key, value in expected.items())


def _read_status_version(stdout: str) -> str:
    try:
        payload = json.loads(stdout.strip().splitlines()[-1])
    except Exception:
        return ""
    return str(payload.get("version") or "")


def _import_module_name(package_spec: str) -> str:
    name = _package_name(package_spec).lower()
    mapping = {"sparky-bc": "sparky_bc", "pyarrow": "pyarrow", "polars": "polars", "openpyxl": "openpyxl"}
    return mapping.get(name, name.replace("-", "_"))


class _RuntimeDirectoryLock:
    def __init__(self, lock_dir: Path, *, log: LogFn, timeout_seconds: int = 900, stale_seconds: int = 21600) -> None:
        self.lock_dir = lock_dir
        self.log = log
        self.timeout_seconds = timeout_seconds
        self.stale_seconds = stale_seconds

    def __enter__(self):
        deadline = time.monotonic() + self.timeout_seconds
        notice_sent = False
        while True:
            try:
                self.lock_dir.parent.mkdir(parents=True, exist_ok=True)
                self.lock_dir.mkdir()
                (self.lock_dir / "owner.json").write_text(
                    json.dumps({"pid": os.getpid(), "created_at": time.time()}, ensure_ascii=False),
                    encoding="utf-8",
                )
                return self
            except FileExistsError:
                if self._remove_if_stale():
                    continue
                if time.monotonic() >= deadline:
                    raise RuntimeError(f"Timeout esperando lock del runtime Sparky: {self.lock_dir}")
                if not notice_sent:
                    self.log("system", "[dagflow] Otro nodo está preparando el runtime Sparky; esperando lock compartido ...")
                    notice_sent = True
                time.sleep(1.0)

    def __exit__(self, exc_type, exc, tb) -> None:
        try:
            shutil.rmtree(self.lock_dir)
        except FileNotFoundError:
            pass

    def _remove_if_stale(self) -> bool:
        owner = self.lock_dir / "owner.json"
        try:
            created = owner.stat().st_mtime if owner.exists() else self.lock_dir.stat().st_mtime
        except OSError:
            return False
        if time.time() - created < self.stale_seconds:
            return False
        try:
            shutil.rmtree(self.lock_dir)
            self.log("system", "[dagflow] Lock antiguo del runtime Sparky removido.")
            return True
        except OSError:
            return False
