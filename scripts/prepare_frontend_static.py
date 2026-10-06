"""Build the frontend bundle and copy it into the Python package."""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
from scripts.frontend_static_sync import (
    StaticSyncError,
    sync_static_tree,
    validate_static_bundle,
)

FRONTEND_DIR = ROOT / "frontend"
FRONTEND_DIST = FRONTEND_DIR / "dist"
DAGFLOW_STATIC = ROOT / "src" / "dagflow" / "static"
BACKEND_STATIC = ROOT / "backend" / "app" / "static"
STATIC_MANIFEST = "dagflow-static-manifest.json"
IGNORED_STATIC_METADATA = frozenset({".ds_store", "thumbs.db", "desktop.ini"})
CLIPBOARD_TEXT_SUFFIXES = frozenset({".css", ".html", ".js", ".json", ".map", ".svg", ".txt"})
CLIPBOARD_UNSAFE_BYTES = frozenset(
    byte for byte in range(32) if byte not in {9, 10, 13}
)


def is_ignored_static_metadata(path: Path) -> bool:
    """Return whether *path* is host filesystem noise, never application data."""

    return any(part.casefold() in IGNORED_STATIC_METADATA for part in path.parts)


def npm_command() -> str:
    return "npm.cmd" if sys.platform.startswith("win") else "npm"


def run(command: list[str], cwd: Path) -> None:
    printable = " ".join(command)
    print(f"[dagflow static] {printable}")
    subprocess.run(command, cwd=str(cwd), check=True)


def verify_clipboard_safe_text(path: Path) -> None:
    """Reject invisible C0 bytes that browser/Windows paste cannot preserve."""

    if path.suffix.casefold() not in CLIPBOARD_TEXT_SUFFIXES:
        return
    content = path.read_bytes()
    unsafe = sorted({byte for byte in content if byte in CLIPBOARD_UNSAFE_BYTES})
    if unsafe:
        rendered = ", ".join(f"0x{byte:02X}" for byte in unsafe)
        relative = path.relative_to(FRONTEND_DIST).as_posix()
        raise SystemExit(
            "[dagflow static] asset incompatible con transporte por copiar/pegar: "
            f"{relative} contiene {rendered}. Configura Vite/esbuild con charset=ascii."
        )


def escape_clipboard_unsafe_javascript(path: Path) -> bool:
    """Escape invisible C0 characters without changing JavaScript semantics."""

    if path.suffix.casefold() != ".js":
        return False
    content = path.read_bytes()
    escaped = b"".join(
        f"\\x{byte:02x}".encode("ascii") if byte in CLIPBOARD_UNSAFE_BYTES else bytes((byte,))
        for byte in content
    )
    if escaped == content:
        return False
    path.write_bytes(escaped)
    print(
        "[dagflow static] escaped invisible clipboard characters in "
        f"{path.relative_to(FRONTEND_DIST).as_posix()}"
    )
    return True


def write_static_manifest() -> None:
    if not (FRONTEND_DIST / "index.html").is_file():
        raise SystemExit(
            "[dagflow static] frontend/dist/index.html was not found. "
            "Run this script without --skip-build or build the frontend first."
        )
    records = []
    for path in sorted(FRONTEND_DIST.rglob("*")):
        relative = path.relative_to(FRONTEND_DIST)
        if (
            not path.is_file()
            or path.name == STATIC_MANIFEST
            or is_ignored_static_metadata(relative)
        ):
            continue
        escape_clipboard_unsafe_javascript(path)
        verify_clipboard_safe_text(path)
        content = path.read_bytes()
        records.append(
            {
                "path": relative.as_posix(),
                "bytes": len(content),
                "sha256": hashlib.sha256(content).hexdigest(),
            }
        )
    bundle_hash = hashlib.sha256(
        json.dumps(records, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()
    (FRONTEND_DIST / STATIC_MANIFEST).write_text(
        json.dumps(
            {
                "bundle_hash": bundle_hash,
                "files": records,
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"[dagflow static] manifest {STATIC_MANIFEST} bundle={bundle_hash[:12]}")


def copy_dist_to(destination: Path, label: str) -> dict:
    if not (FRONTEND_DIST / "index.html").is_file():
        raise SystemExit(
            "[dagflow static] frontend/dist/index.html was not found. "
            "Run this script without --skip-build or build the frontend first."
        )
    try:
        report = sync_static_tree(FRONTEND_DIST, destination)
    except StaticSyncError as exc:
        raise SystemExit(f"[dagflow static] {exc}") from exc
    print(
        f"[dagflow static] {label}: {len(report['added'])} nuevos, "
        f"{len(report['updated'])} modificados, {len(report['removed'])} eliminados, "
        f"{len(report['unchanged'])} sin tocar."
    )
    return report


def read_static_manifest(directory: Path) -> dict:
    manifest_path = directory / STATIC_MANIFEST
    if not manifest_path.is_file():
        raise SystemExit(f"[dagflow static] missing manifest in {directory}: {STATIC_MANIFEST}")
    try:
        return json.loads(manifest_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise SystemExit(f"[dagflow static] invalid manifest in {directory}: {exc}") from exc


def verify_static_copy(destination: Path, label: str) -> None:
    try:
        validate_static_bundle(FRONTEND_DIST)
        validate_static_bundle(destination)
    except StaticSyncError as exc:
        raise SystemExit(f"[dagflow static] {exc}") from exc
    source_manifest = read_static_manifest(FRONTEND_DIST)
    copied_manifest = read_static_manifest(destination)
    if copied_manifest.get("bundle_hash") != source_manifest.get("bundle_hash"):
        raise SystemExit(
            "[dagflow static] copied bundle hash mismatch "
            f"for {label}: {copied_manifest.get('bundle_hash')} != {source_manifest.get('bundle_hash')}"
        )
    source_files = source_manifest.get("files")
    copied_files = copied_manifest.get("files")
    if copied_files != source_files:
        raise SystemExit(f"[dagflow static] copied manifest file list mismatch for {label}")
    for item in source_files or []:
        relative = Path(item["path"])
        copied_path = destination / relative
        if not copied_path.is_file():
            raise SystemExit(f"[dagflow static] copied file missing for {label}: {relative.as_posix()}")
        content = copied_path.read_bytes()
        if len(content) != item["bytes"]:
            raise SystemExit(f"[dagflow static] copied file size mismatch for {label}: {relative.as_posix()}")
        digest = hashlib.sha256(content).hexdigest()
        if digest != item["sha256"]:
            raise SystemExit(f"[dagflow static] copied file hash mismatch for {label}: {relative.as_posix()}")
    print(f"[dagflow static] verified {label} bundle={source_manifest.get('bundle_hash', '')[:12]}")


def remove_dist() -> None:
    if FRONTEND_DIST.exists():
        shutil.rmtree(FRONTEND_DIST)
        print(f"[dagflow static] removed temporary {FRONTEND_DIST}")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Prepare src/dagflow/static for Python-only wheel builds.",
    )
    parser.add_argument(
        "--skip-install",
        action="store_true",
        help="Do not run npm ci/install before building.",
    )
    parser.add_argument(
        "--skip-build",
        action="store_true",
        help="Only copy the existing frontend/dist directory.",
    )
    parser.add_argument(
        "--keep-dist",
        action="store_true",
        help="Keep frontend/dist after copying it into src/dagflow/static.",
    )
    parser.add_argument(
        "--skip-backend-static",
        action="store_true",
        help="Do not sync backend/app/static when that development tree exists.",
    )
    args = parser.parse_args()

    npm = npm_command()
    if not args.skip_build:
        if not args.skip_install:
            install_command = [npm, "ci"] if (FRONTEND_DIR / "package-lock.json").is_file() else [npm, "install"]
            run(install_command, FRONTEND_DIR)
        run([npm, "run", "build"], FRONTEND_DIR)
    write_static_manifest()
    copy_dist_to(DAGFLOW_STATIC, "python package")
    verify_static_copy(DAGFLOW_STATIC, "python package")
    if BACKEND_STATIC.exists() and not args.skip_backend_static:
        copy_dist_to(BACKEND_STATIC, "backend development static")
        verify_static_copy(BACKEND_STATIC, "backend development static")
    if not args.keep_dist:
        remove_dist()


if __name__ == "__main__":
    main()
