"""Setup file for Dagflow local."""

from __future__ import annotations

import os
import re
import importlib.util
from pathlib import Path

from setuptools import find_packages, setup

try:
    import versioneer
except Exception:  # pragma: no cover - local fallback for machines without versioneer.
    versioneer = None

ROOT = Path(__file__).resolve().parent
PYTHON_REQUIRES = ">=3.9.12"
FRONTEND_DIST = ROOT / "frontend" / "dist"
DAGFLOW_PACKAGE = ROOT / "src" / "dagflow"
DAGFLOW_STATIC = DAGFLOW_PACKAGE / "static"
STATIC_MANIFEST = "dagflow-static-manifest.json"


def read_requirements() -> list[str]:
    requirements: list[str] = []
    for raw in (ROOT / "backend" / "requirements.txt").read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if " #" in line:
            line = line.split(" #", 1)[0].strip()
        requirements.append(line)
    return requirements


def sync_frontend_into_package() -> None:
    """Copy frontend/dist into src/dagflow/static so the wheel is Python-only.

    Two scenarios are supported:

    1. Developer machine: frontend/dist exists after npm run build. Its contents
       are copied into src/dagflow/static so the refreshed bundle can be
       committed and pushed.
    2. Build server / Artifactory: frontend/dist may not exist, but
       src/dagflow/static is already populated from source control. In that
       case this function is a no-op and the committed bundle is packaged.
    """

    if not FRONTEND_DIST.is_dir():
        return
    if not (FRONTEND_DIST / STATIC_MANIFEST).is_file():
        print(
            "[dagflow setup] frontend/dist exists but is not a prepared Dagflow bundle; "
            "keeping the committed src/dagflow/static. Run "
            "`python scripts/prepare_frontend_static.py` before packaging refreshed UI assets."
        )
        return
    helper_path = ROOT / "scripts" / "frontend_static_sync.py"
    spec = importlib.util.spec_from_file_location("dagflow_frontend_static_sync", helper_path)
    if spec is None or spec.loader is None:
        raise SystemExit("[dagflow setup] No se encontró scripts/frontend_static_sync.py.")
    helper = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(helper)
    try:
        report = helper.sync_static_tree(FRONTEND_DIST, DAGFLOW_STATIC)
    except helper.StaticSyncError as exc:
        raise SystemExit(f"[dagflow setup] {exc}") from exc
    print(
        f"[dagflow setup] static: {len(report['added'])} nuevos, "
        f"{len(report['updated'])} modificados, {len(report['removed'])} eliminados, "
        f"{len(report['unchanged'])} sin tocar."
    )


def dagflow_static_package_data() -> list[str]:
    if not DAGFLOW_STATIC.is_dir():
        return []
    return sorted(
        path.relative_to(DAGFLOW_PACKAGE).as_posix()
        for path in DAGFLOW_STATIC.rglob("*")
        if path.is_file()
    )


def static_version() -> str:
    env_version = os.environ.get("DAGFLOW_VERSION", "").strip()
    if env_version:
        return env_version
    init_file = DAGFLOW_PACKAGE / "__init__.py"
    match = re.search(
        r"""^__version__\s*=\s*["']([^"']+)["']""",
        init_file.read_text(encoding="utf-8"),
        flags=re.MULTILINE,
    )
    return match.group(1) if match else "1.0.2"


def package_version() -> str:
    if versioneer is None:
        return static_version()
    try:
        return versioneer.get_version()
    except Exception:
        return static_version()


def package_cmdclass() -> dict[str, object]:
    if versioneer is None:
        return {}
    try:
        return versioneer.get_cmdclass()
    except Exception:
        return {}


sync_frontend_into_package()

if not (DAGFLOW_STATIC / "index.html").is_file():
    raise SystemExit(
        "[dagflow setup] src/dagflow/static/index.html is missing.\n"
        "Build the frontend with `cd frontend && npm run build`, then run "
        "`python scripts/prepare_frontend_static.py` and commit src/dagflow/static."
    )


setup(
    name="dagflow",
    description="Herramienta local para trabajar con flujos de datos y automatizar procesos.",
    long_description=(ROOT / "README.md").read_text(encoding="utf-8") if (ROOT / "README.md").exists() else "",
    long_description_content_type="text/markdown",
    author="Dagflow",
    author_email="alejguti@bancolombia.com.co",
    license="",
    url="https://grupobancolombia.visualstudio.com/",
    packages=[
        *find_packages(where="src"),
        *find_packages(where="backend"),
    ],
    package_dir={
        "": "src",
        "app": "backend/app",
    },
    package_data={
        "dagflow": dagflow_static_package_data(),
    },
    python_requires=PYTHON_REQUIRES,
    entry_points={
        "console_scripts": [
            "dagflow=dagflow.cli:main",
        ],
    },
    install_requires=read_requirements(),
    include_package_data=True,
    version=package_version(),
    cmdclass=package_cmdclass(),
)
