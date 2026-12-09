"""Entrypoint autocontenido usado exclusivamente por Nuitka."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import asyncio
import faulthandler
import hashlib
from importlib import resources
import json
import os
from pathlib import Path
import sys
import tempfile
import traceback

from dagflow.cli import _configure_environment, main


_DESKTOP_LOG_STREAM = None
_IGNORED_STATIC_METADATA = frozenset({".ds_store", "thumbs.db", "desktop.ini"})


def _emit_self_test(message: str, *, error: bool = False) -> None:
    stream = sys.stderr if error else sys.stdout
    if stream is not None:
        print(message, file=stream, flush=True)


def _windows_without_console() -> bool:
    if os.name != "nt":
        return False
    try:
        import ctypes

        return not bool(ctypes.windll.kernel32.GetConsoleWindow())
    except Exception:
        return True


def _desktop_log_path() -> Path:
    if os.name == "nt":
        from dagflow.windows_local import private_path, windows_data_home

        logs = private_path(windows_data_home(None), "logs")
        logs.mkdir(parents=True, exist_ok=True)
        return private_path(logs.resolve(), f"desktop-{datetime.now():%Y-%m-%d}.log")
    raw_home = os.environ.get("DAGFLOW_HOME")
    home = Path(raw_home).expanduser() if raw_home else Path.home() / ".dagflow"
    candidates = (home / "logs", Path(tempfile.gettempdir()) / "Dagflow" / "logs")
    last_error: OSError | None = None
    for logs in candidates:
        try:
            logs.mkdir(parents=True, exist_ok=True)
            return logs / f"desktop-{datetime.now():%Y-%m-%d}.log"
        except OSError as exc:
            last_error = exc
    assert last_error is not None
    raise last_error


def _redirect_windowed_output(path: Path | None = None) -> Path:
    """Persist diagnostics that would otherwise disappear without a console."""

    global _DESKTOP_LOG_STREAM
    path = path or _desktop_log_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    _DESKTOP_LOG_STREAM = path.open("a", encoding="utf-8", buffering=1)
    sys.stdout = _DESKTOP_LOG_STREAM
    sys.stderr = _DESKTOP_LOG_STREAM
    faulthandler.enable(_DESKTOP_LOG_STREAM)
    print(f"\n[{datetime.now().isoformat(timespec='seconds')}] Iniciando Dagflow.exe", flush=True)
    return path


def _show_windows_startup_error(message: str, log_path: Path) -> None:
    if os.name != "nt":
        return
    if os.environ.get("DAGFLOW_DESKTOP_HEADLESS_TEST", "").strip().lower() in {"1", "true", "yes"}:
        return
    try:
        import ctypes

        ctypes.windll.user32.MessageBoxW(
            None,
            f"{message}\n\nDiagnóstico guardado en:\n{log_path}",
            "Dagflow no pudo iniciar",
            0x00000010 | 0x00001000,  # MB_ICONERROR | MB_SYSTEMMODAL
        )
    except Exception:
        pass


def _packaged_self_test() -> int:
    """Exercise the real packaged startup path before publishing the EXE."""

    try:
        static_root = resources.files("dagflow").joinpath("static")
        manifest = json.loads(
            static_root.joinpath("dagflow-static-manifest.json").read_text(encoding="utf-8-sig")
        )
        records = manifest.get("files")
        if not isinstance(records, list) or not records:
            raise RuntimeError("el manifiesto del frontend esta vacio")
        calculated: list[dict[str, object]] = []
        for record in records:
            if not isinstance(record, dict):
                raise RuntimeError("el manifiesto contiene un registro invalido")
            relative = str(record.get("path") or "")
            if not relative or relative.startswith(("/", "\\")) or ".." in relative.replace("\\", "/").split("/"):
                raise RuntimeError(f"ruta estatica insegura: {relative!r}")
            parts = relative.replace("\\", "/").split("/")
            if any(part.casefold() in _IGNORED_STATIC_METADATA for part in parts):
                # Manifests produced by older macOS builds could contain
                # Finder metadata. Nuitka intentionally excludes it on
                # Windows, so retain the legacy hash record without requiring
                # a file that the application never reads.
                calculated.append(record)
                continue
            content = static_root.joinpath(relative).read_bytes()
            actual = {
                "path": relative.replace("\\", "/"),
                "bytes": len(content),
                "sha256": hashlib.sha256(content).hexdigest(),
            }
            if actual != record:
                raise RuntimeError(f"asset embebido incompleto o alterado: {relative}")
            calculated.append(actual)
        bundle_hash = hashlib.sha256(
            json.dumps(calculated, sort_keys=True, separators=(",", ":")).encode("utf-8")
        ).hexdigest()
        if bundle_hash != str(manifest.get("bundle_hash") or ""):
            raise RuntimeError("el hash global del frontend embebido no coincide")

        # Uvicorn imports the ASGI application from a string. Reproduce that
        # exact dynamic-import path because a plain ``import app`` only loads
        # app/__init__.py and cannot detect missing router/auth submodules.
        with tempfile.TemporaryDirectory(prefix="dagflow-packaged-self-test-") as raw_home:
            _configure_environment(Path(raw_home), Path(str(static_root)))
            from uvicorn.importer import import_from_string

            asgi_app = import_from_string("app.main:app")
            if not callable(asgi_app):
                raise RuntimeError("app.main:app no es una aplicacion ASGI valida")

            # Importing the app is weaker than the real startup contract. Run
            # schema bootstrap/migrations against the isolated self-test DB so
            # a onefile with broken SQLite resources cannot be published.
            from sqlalchemy import text
            from app.database import Base, SessionLocal, init_db

            init_db()
            with SessionLocal() as db:
                if db.execute(text("SELECT 1")).scalar_one() != 1:
                    raise RuntimeError("SQLite no respondió después de inicializar el esquema")

            # Coordinators use their own threads. Verify that every registered
            # table is visible there before the startup lifecycle begins.
            def _tables_visible_to_coordinators() -> set[str]:
                with SessionLocal() as db:
                    return set(db.execute(text("SELECT name FROM sqlite_master WHERE type = 'table'")).scalars())

            with ThreadPoolExecutor(max_workers=1) as executor:
                visible_tables = executor.submit(_tables_visible_to_coordinators).result(timeout=10)
            missing_tables = set(Base.metadata.tables) - visible_tables
            if missing_tables:
                raise RuntimeError(
                    "SQLite no comparte el esquema con los servicios de fondo: "
                    + ", ".join(sorted(missing_tables))
                )

            # Exercise the same startup/shutdown lifecycle used by Uvicorn.
            # This catches scheduler, sensor, recovery and maintenance defects
            # that importing app.main alone cannot expose.
            async def _exercise_backend_lifespan() -> None:
                async with asgi_app.router.lifespan_context(asgi_app):
                    return None

            asyncio.run(_exercise_backend_lifespan())

            # Passlib selects bcrypt through a runtime registry. Exercising the
            # operation catches missing passlib.handlers or bcrypt backends in
            # the compiled artifact before it replaces the last good EXE.
            from app.auth import create_access_token, decode_token, hash_password, verify_password
            from app.services.secret_crypto import decrypt_secret, encrypt_secret

            password = "dagflow-packaged-self-test"
            encoded = hash_password(password)
            if not verify_password(password, encoded):
                raise RuntimeError("el backend bcrypt de passlib no pudo verificarse")
            token = create_access_token("packaged-self-test", expires_minutes=1)
            if decode_token(token).get("sub") != "packaged-self-test":
                raise RuntimeError("el roundtrip JWT no pudo verificarse")
            encrypted = encrypt_secret("dagflow-vault-self-test")
            if decrypt_secret(encrypted) != "dagflow-vault-self-test":
                raise RuntimeError("el roundtrip cifrado del Vault no pudo verificarse")

            # Python Project must be able to materialize this helper inside an
            # isolated venv. In onefile builds it is data, not a physical .py
            # module beside executors.py.
            from app.engine.executors import _python_operation_runtime_source_text

            operation_runtime_source = _python_operation_runtime_source_text()
            if "def enable_recovery" not in operation_runtime_source:
                raise RuntimeError("el runtime de Python Project embebido es invalido")

            # Isolated runners execute under their own venv. Their source must
            # remain materializable even though the backend itself is compiled.
            from app.engine.executors import _sparky_runner_source_text
            from app.engine.etl import _model_scoring_runner_source_text

            if "def main(" not in _sparky_runner_source_text():
                raise RuntimeError("el runner embebido de Sparky es invalido")
            if "def main(" not in _model_scoring_runner_source_text():
                raise RuntimeError("el runner embebido de Model Scoring es invalido")

            # PostgreSQL is loaded dynamically by SQLAlchemy, while Windows
            # schedules require the packaged IANA timezone database.
            import psycopg
            import psycopg_binary
            from sqlalchemy import create_engine
            from zoneinfo import ZoneInfo

            if getattr(ZoneInfo("America/Bogota"), "key", "") != "America/Bogota":
                raise RuntimeError("la base IANA de zonas horarias no esta disponible")
            engine = create_engine("postgresql+psycopg://user:password@localhost/dagflow")
            engine.dispose()
            if not psycopg or not psycopg_binary:
                raise RuntimeError("el runtime PostgreSQL psycopg[binary] no esta disponible")

            # Exercise the scientific paths that Nuitka/anti-bloat rules are
            # most likely to trim incorrectly. Imports alone do not prove that
            # native extensions and dynamically loaded sklearn modules work.
            import pandas as pd
            import polars as pl
            import psutil
            import pyarrow as pa
            import xlrd
            from app.engine.etl import _write_excel
            from app.services.excel_io import read_polars_excel
            from sklearn.preprocessing import StandardScaler

            frame = pl.DataFrame({"value": [1.0, 2.0]})
            parquet_path = Path(raw_home) / "packaged-smoke.parquet"
            frame.write_parquet(parquet_path)
            if pl.read_parquet(parquet_path).height != 2:
                raise RuntimeError("el roundtrip Polars/Parquet no es válido")
            if len(pd.DataFrame({"value": [1, 2]})) != 2 or pa.array([1, 2]).to_pylist() != [1, 2]:
                raise RuntimeError("el stack pandas/pyarrow no es válido")
            workbook_path = Path(raw_home) / "packaged-smoke.xlsx"
            _write_excel(frame, str(workbook_path))
            excel_frame = read_polars_excel(pl, workbook_path)
            if excel_frame.height != 2 or excel_frame.columns != ["value"]:
                raise RuntimeError("el roundtrip Excel real de Dagflow no es válido")
            if not getattr(xlrd, "__version__", ""):
                raise RuntimeError("el lector de Excel legado xlrd no está disponible")
            scaled = StandardScaler().fit_transform([[1.0], [2.0]])
            if getattr(scaled, "shape", None) != (2, 1):
                raise RuntimeError("el runtime scikit-learn no es válido")
            if psutil.Process().pid != os.getpid():
                raise RuntimeError("psutil no puede inspeccionar el proceso Dagflow")

            from app.services.execution_capsules import _DEPENDENCIES, _dependency_versions

            capsule_versions = _dependency_versions()
            missing_capsule_metadata = sorted(set(_DEPENDENCIES) - set(capsule_versions))
            if missing_capsule_metadata:
                raise RuntimeError(
                    "faltan metadatos para las cápsulas de ejecución: "
                    + ", ".join(missing_capsule_metadata)
                )

            if "__compiled__" in globals():
                from atlas_generator.atlas import Atlas
                if Atlas is None:
                    raise RuntimeError("el runtime corporativo de Atlas no está disponible")
                if sys.platform.startswith("win"):
                    from PyQt6 import QtCore, QtWidgets
                    from app.services.atlas_desktop import ATLAS_DISTRIBUTION, ATLAS_ENTRY_POINT
                    from importlib import metadata

                    atlas_entries = [
                        entry for entry in metadata.distribution(ATLAS_DISTRIBUTION).entry_points
                        if entry.group in ("console_scripts", "gui_scripts") and entry.name == ATLAS_ENTRY_POINT
                    ]
                    if not QtCore or not QtWidgets or not atlas_entries:
                        raise RuntimeError("la interfaz de Atlas no está disponible en el EXE")
                    atlas_entries[0].load()

            if sys.platform.startswith("win"):
                import pyodbc
                import pythoncom
                import pywintypes
                import win32api
                import win32com.client

                if not all((pyodbc, pythoncom, pywintypes, win32api, win32com.client)):
                    raise RuntimeError("los runtimes Windows COM/ODBC no estan disponibles")

    except Exception as exc:  # noqa: BLE001 - this is a process-level diagnostic.
        _emit_self_test(f"DAGFLOW_SELF_TEST_ERROR: {exc}", error=True)
        return 1
    _emit_self_test(
        "DAGFLOW_SELF_TEST_OK: "
        f"backend=app.main:app database=sqlite auth=bcrypt+jwt vault=fernet frontend={bundle_hash[:12]} "
        f"files={len(calculated)} python_project_runtime=ok isolated_runners=ok "
        "postgresql=ok timezone=ok scientific_stack=ok capsules=versioned corporate_runtimes=ok"
    )
    return 0


def _run() -> int:
    if sys.argv[1:] == ["--packaged-self-test"]:
        return _packaged_self_test()

    if sys.argv[1:] == ["--atlas-desktop-ui"]:
        # This is a dedicated child process. Do not start the Dagflow server or
        # a second desktop control window just to open the bundled Atlas UI.
        from dagflow.windows_desktop import dismiss_nuitka_bootstrap_splash

        dismiss_nuitka_bootstrap_splash()
        if _windows_without_console():
            atlas_log = os.environ.get("DAGFLOW_ATLAS_UI_LOG", "").strip()
            _redirect_windowed_output(Path(atlas_log) if atlas_log else None)
        from app.services.atlas_desktop import run_embedded_atlas_ui

        return run_embedded_atlas_ui()

    if "__compiled__" in globals() or Path(sys.executable).stem.lower() == "dagflow":
        os.environ.setdefault("DAGFLOW_DESKTOP_PACKAGED", "1")
    windowed = _windows_without_console()
    log_path = _redirect_windowed_output() if windowed else _desktop_log_path()
    try:
        main()
    except KeyboardInterrupt:
        return 0
    except BaseException as exc:  # noqa: BLE001 - final process-level safety boundary.
        from dagflow.windows_desktop import dismiss_nuitka_bootstrap_splash
        from dagflow.startup_diagnostics import startup_failure_message, write_startup_diagnostic_report

        dismiss_nuitka_bootstrap_splash()
        traceback.print_exc(file=sys.stderr)
        if windowed:
            home = Path(os.environ.get("DAGFLOW_STARTUP_HOME") or log_path.parent.parent)
            frontend_raw = os.environ.get("DAGFLOW_STARTUP_FRONTEND", "").strip()
            frontend = Path(frontend_raw) if frontend_raw else None
            host = os.environ.get("DAGFLOW_HTTP_HOST", "127.0.0.1")
            try:
                port = int(os.environ.get("DAGFLOW_HTTP_PORT", "8000"))
            except ValueError:
                port = 8000
            try:
                diagnostic_path = write_startup_diagnostic_report(
                    home=home,
                    frontend_dist=frontend,
                    host=host,
                    port=port,
                    error=exc,
                )
                detail = startup_failure_message(exc, diagnostic_path)
            except Exception as diagnostic_error:  # noqa: BLE001 - retain the original startup failure.
                print(f"No se pudo escribir el diagnóstico adicional: {diagnostic_error}", file=sys.stderr)
                detail = str(exc).strip() or exc.__class__.__name__
            _show_windows_startup_error(detail, log_path)
            return 1
        raise
    return 0


if __name__ == "__main__":
    raise SystemExit(_run())
