"""Per-node isolated runtime management for Model Scoring nodes."""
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
from .external_python import resolve_python, virtualenv_environment
from .process_runner import hidden_subprocess_kwargs, run_subprocess


LogFn = Callable[[str, str], None]
RUNNER_VERSION = 2
_PACKAGE_OPERATOR_RE = re.compile(r"(===|==|~=|!=|<=|>=|<|>)")
_DEFAULT_SKLEARN_VERSION = "1.5.2"
_REQUIRED_RUNTIME_PACKAGES = (
    "packaging==26.2",
    # sklearn 1.3.x artifacts are not a safe match for NumPy 2.x. Keep the
    # isolated runtime on the same ABI family used by Dagflow's supported
    # Python 3.9 scoring stack.
    "numpy==1.26.4",
    "polars==1.35.2",
    "pyarrow==21.0.0",
    "pandas==2.2.3",
    "joblib==1.5.3",
)


@dataclass(frozen=True)
class ModelScoringRuntime:
    python: str
    venv_dir: Path
    base_python: str
    packages: tuple[str, ...]
    sklearn_version: str
    python_tag: str
    node_key: str


def model_scoring_runtime_enabled() -> bool:
    return bool(settings.model_scoring_isolated_runtime_enabled)


def model_scoring_supports_isolation(model_path: str, model_format: str) -> bool:
    fmt = infer_model_format(model_path, model_format)
    return fmt in {"pickle", "joblib"}


def infer_model_format(model_path: str, requested: str) -> str:
    value = str(requested or "").strip().lower().replace("-", "_")
    if value and value != "auto":
        return value
    suffix = Path(str(model_path or "")).suffix.lower()
    if suffix in {".pkl", ".pickle"}:
        return "pickle"
    if suffix == ".joblib":
        return "joblib"
    return value or "pickle"


def detect_sklearn_version_from_bytes(model_path: str) -> str:
    try:
        raw = Path(model_path).expanduser().read_bytes()
    except OSError:
        return ""
    marker = b"_sklearn_version"
    index = raw.find(marker)
    if index < 0:
        return ""
    window = raw[index : index + 240]
    matches = re.findall(rb"\d+\.\d+(?:\.\d+)?(?:[A-Za-z0-9_.+-]*)?", window)
    if not matches:
        return ""
    return matches[-1].decode("ascii", errors="ignore")


def model_scoring_runtime_root() -> Path:
    raw = str(settings.model_scoring_runtime_root or "").strip()
    root = Path(raw).expanduser() if raw else Path.home() / ".dagflow" / "runtimes" / "model-scoring"
    return root.resolve()


def model_scoring_base_python(log: LogFn | None = None) -> str:
    configured = str(settings.model_scoring_runtime_python or "").strip()
    return resolve_python(configured, log=log)


def model_scoring_packages(model_path: str, model_format: str) -> tuple[str, ...]:
    fmt = infer_model_format(model_path, model_format)
    detected = detect_sklearn_version_from_bytes(model_path)
    sklearn_spec = f"scikit-learn=={detected or _DEFAULT_SKLEARN_VERSION}"
    # User extras are supplemental. Core runner dependencies come last so an
    # empty or conflicting environment override cannot remove the libraries
    # required by model_scoring_runner.py itself.
    packages = [*_split_package_list(settings.model_scoring_runtime_extra_packages_raw), *_REQUIRED_RUNTIME_PACKAGES]
    packages.append(sklearn_spec)
    if fmt == "joblib":
        packages.append("joblib")
    return _dedupe_packages(packages)


def ensure_model_scoring_runtime(
    *,
    workflow_id: int | str,
    node_key: str,
    model_path: str,
    model_format: str,
    log: LogFn,
    cancel_event: Any,
    timeout: int | None,
) -> ModelScoringRuntime:
    base_python = model_scoring_base_python(log)
    packages = model_scoring_packages(model_path, model_format)
    sklearn_version = _expected_version(_package_for_name(packages, "scikit-learn"))
    python_tag = _python_version_tag(base_python)
    workflow_key = _slug(f"workflow-{workflow_id or 'unknown'}")
    node_slug = _slug(node_key or "node")
    sklearn_key = _slug(f"sklearn-{sklearn_version or 'unpinned'}")
    venv_dir = model_scoring_runtime_root() / workflow_key / node_slug / python_tag / sklearn_key
    venv_python = _venv_python(venv_dir)
    state_path = venv_dir / ".dagflow-model-scoring-runtime.json"
    runtime = ModelScoringRuntime(
        python=str(venv_python),
        venv_dir=venv_dir,
        base_python=base_python,
        packages=packages,
        sklearn_version=sklearn_version,
        python_tag=python_tag,
        node_key=node_key,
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
            packages=packages,
            state_path=state_path,
        ):
            log("system", f"[dagflow] Model Scoring isolated runtime listo: {venv_dir}")
            return runtime

        if not detect_sklearn_version_from_bytes(model_path):
            log(
                "system",
                "[dagflow] Model Scoring no pudo detectar _sklearn_version en el PKL; "
                f"se usara el baseline reproducible scikit-learn=={_DEFAULT_SKLEARN_VERSION}.",
            )
        log("system", f"[dagflow] Instalando runtime Model Scoring del nodo en {venv_dir}")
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
                f"No se pudo instalar el runtime aislado de Model Scoring (rc={rc}). "
                "Revisa la version de scikit-learn del PKL y los paquetes corporativos requeridos."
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
                "pip check detecto conflictos dentro del runtime aislado de Model Scoring. "
                f"Runtime: {venv_dir}"
            )

        if not _runtime_is_ready(
            python=str(venv_python),
            packages=packages,
            state_path=state_path,
            write_state=True,
        ):
            raise RuntimeError(
                "El runtime aislado de Model Scoring se instalo, pero no pudo importar sus paquetes base. "
                f"Runtime: {venv_dir}"
            )
        log("system", f"[dagflow] Model Scoring isolated runtime listo: {venv_dir}")
        return runtime


def model_scoring_workflow_runtime_dir(workflow_id: int | str) -> Path:
    workflow_key = _slug(f"workflow-{workflow_id or 'unknown'}")
    return model_scoring_runtime_root() / workflow_key


def model_scoring_node_runtime_dir(workflow_id: int | str, node_key: str) -> Path:
    node_slug = _slug(node_key or "node")
    return model_scoring_workflow_runtime_dir(workflow_id) / node_slug


def delete_model_scoring_runtime_for_node(workflow_id: int | str, node_key: str) -> dict[str, Any]:
    return _delete_runtime_tree(model_scoring_node_runtime_dir(workflow_id, node_key))


def delete_model_scoring_runtime_for_workflow(workflow_id: int | str) -> dict[str, Any]:
    return _delete_runtime_tree(model_scoring_workflow_runtime_dir(workflow_id))


def _split_package_list(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, (list, tuple, set)):
        return [str(item).strip() for item in value if str(item).strip()]
    text = str(value).strip()
    if not text:
        return []
    return [part.strip() for part in re.split(r"[\n,;]+", text) if part.strip()]


def _dedupe_packages(packages: list[str]) -> tuple[str, ...]:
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


def _package_for_name(packages: tuple[str, ...], name: str) -> str:
    target = name.lower().replace("_", "-")
    for package in packages:
        if _package_name(package).lower() == target:
            return package
    return ""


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


def _slug(value: str, *, max_length: int = 64) -> str:
    slug = re.sub(r"[^A-Za-z0-9._-]+", "-", value).strip("-._")
    slug = slug or "runtime"
    if len(slug) <= max_length:
        return slug
    digest = hashlib.sha256(value.encode("utf-8", errors="replace")).hexdigest()[:12]
    return f"{slug[: max_length - len(digest) - 1]}-{digest}"


def _delete_runtime_tree(path: Path) -> dict[str, Any]:
    result = {"deleted": False, "files_deleted": 0, "bytes_deleted": 0, "path": str(path)}
    try:
        root = model_scoring_runtime_root()
        resolved = path.expanduser().resolve()
        resolved.relative_to(root)
    except (OSError, ValueError):
        return result
    if not resolved.exists():
        return result
    try:
        if resolved.is_file():
            result["bytes_deleted"] = resolved.stat().st_size
            resolved.unlink()
            result["files_deleted"] = 1
        elif resolved.is_dir():
            for item in resolved.rglob("*"):
                if item.is_file():
                    result["files_deleted"] += 1
                    result["bytes_deleted"] += item.stat().st_size
            shutil.rmtree(resolved)
        result["deleted"] = True
        _remove_empty_runtime_parents(resolved, root)
    except OSError:
        return result
    return result


def _remove_empty_runtime_parents(path: Path, stop_at: Path) -> None:
    try:
        current = path.parent.resolve()
        stop = stop_at.resolve()
    except OSError:
        return
    while current != stop and stop in current.parents:
        try:
            current.rmdir()
        except OSError:
            break
        current = current.parent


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
    log("system", f"[dagflow] {action} runtime aislado de Model Scoring: {venv_dir}")
    venv_dir.parent.mkdir(parents=True, exist_ok=True)
    attempted: list[str] = []
    for command in _venv_create_commands(base_python, venv_dir):
        if getattr(cancel_event, "is_set", lambda: False)():
            raise RuntimeError("Preparacion del runtime Model Scoring cancelada")
        attempted.append(" ".join(command))
        rc = run_subprocess(
            command,
            cwd=venv_dir.parent,
            env=virtualenv_environment(model_scoring_runtime_root()),
            on_line=log,
            cancel_event=cancel_event,
            timeout=timeout or 0,
        )
        if rc == 0 and venv_python.exists():
            return
        log("system", f"[dagflow] No se pudo crear runtime Model Scoring con rc={rc}; probando fallback")
    raise RuntimeError(f"No se pudo preparar el runtime aislado de Model Scoring. Comandos probados: {'; '.join(attempted)}")


def _runtime_is_ready(
    *,
    python: str,
    packages: tuple[str, ...],
    state_path: Path,
    write_state: bool = False,
) -> bool:
    if not Path(python).exists():
        return False
    expected_state = {
        "runner_version": RUNNER_VERSION,
        "packages": list(packages),
    }
    if not write_state and not _runtime_state_matches(state_path, expected_state):
        return False
    payload = {
        "runner_version": RUNNER_VERSION,
        "packages": list(packages),
        "modules": sorted({module for module in (_import_module_name(package) for package in packages) if module}),
        "distributions": [
            {"name": _distribution_name(package), "expected_version": _expected_version(package)}
            for package in packages
            if _distribution_name(package)
        ],
    }
    code = r"""
import importlib
import importlib.metadata as metadata
import json
import sys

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
print(json.dumps({"ok": not errors, "errors": errors, "versions": versions}, ensure_ascii=False))
sys.exit(0 if not errors else 1)
"""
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
        state = {
            "runner_version": RUNNER_VERSION,
            "packages": list(packages),
            "checked_at": time.time(),
            "probe": result.stdout.strip(),
        }
        state_path.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
    return True


def _runtime_state_matches(state_path: Path, expected: dict[str, Any]) -> bool:
    try:
        state = json.loads(state_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError, TypeError):
        return False
    return all(state.get(key) == value for key, value in expected.items())


def _distribution_name(package_spec: str) -> str:
    name = _package_name(package_spec)
    mapping = {"sklearn": "scikit-learn"}
    return mapping.get(name.lower(), name)


def _import_module_name(package_spec: str) -> str:
    name = _distribution_name(package_spec).lower()
    mapping = {
        "scikit-learn": "sklearn",
        "pyarrow": "pyarrow",
        "polars": "polars",
        "pandas": "pandas",
        "joblib": "joblib",
        "numpy": "numpy",
        "scipy": "scipy",
        "threadpoolctl": "threadpoolctl",
    }
    if name in mapping:
        return mapping[name]
    return name.replace("-", "_")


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
                    raise RuntimeError(f"Timeout esperando lock del runtime Model Scoring: {self.lock_dir}")
                if not notice_sent:
                    self.log("system", "[dagflow] Otro proceso esta preparando el runtime Model Scoring; esperando lock ...")
                    notice_sent = True
                time.sleep(1.0)

    def __exit__(self, exc_type, exc, tb) -> None:
        try:
            shutil.rmtree(self.lock_dir)
        except FileNotFoundError:
            pass

    def _remove_if_stale(self) -> bool:
        owner_path = self.lock_dir / "owner.json"
        try:
            payload = json.loads(owner_path.read_text(encoding="utf-8"))
            created_at = float(payload.get("created_at") or 0)
        except Exception:
            created_at = 0
        if created_at and time.time() - created_at < self.stale_seconds:
            return False
        try:
            shutil.rmtree(self.lock_dir)
            self.log("system", "[dagflow] Lock stale del runtime Model Scoring removido.")
            return True
        except Exception:
            return False
