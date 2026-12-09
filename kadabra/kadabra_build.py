#!/usr/bin/env python3
"""Restore a Dagflow project from a Kadabra text bundle.

The builder is dependency-free on purpose so it can run on a locked-down
corporate Windows workstation with only Python available.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import stat
import sys


VERSION_MARKER = "KADABRA_PROJECT_V2"
MANIFEST_START = "===== KADABRA MANIFEST START ====="
MANIFEST_END = "===== KADABRA MANIFEST END ====="
FILE_START = "===== KADABRA FILE START ====="
FILE_END = "===== KADABRA FILE END ====="
CONTENT_START = "===== KADABRA CONTENT START ====="
CONTENT_END = "===== KADABRA CONTENT END ====="


def _fail(message: str) -> None:
    print(f"[kadabra] ERROR: {message}", file=sys.stderr)
    raise SystemExit(1)


def _safe_target(root: Path, relative_path: str) -> Path:
    rel = Path(relative_path)
    if rel.is_absolute() or ".." in rel.parts:
        _fail(f"Unsafe path in bundle: {relative_path}")
    target = (root / rel).resolve()
    root_resolved = root.resolve()
    if root_resolved != target and root_resolved not in target.parents:
        _fail(f"Path escapes restore target: {relative_path}")
    return target


def _parse_headers(block: str) -> tuple[dict[str, str], str]:
    if CONTENT_START not in block or CONTENT_END not in block:
        _fail("Incomplete file block: content markers were not found")
    header_text, content_part = block.split(CONTENT_START, 1)
    content_text, _ = content_part.split(CONTENT_END, 1)
    headers: dict[str, str] = {}
    for raw_line in header_text.strip().splitlines():
        if ":" not in raw_line:
            continue
        key, value = raw_line.split(":", 1)
        headers[key.strip()] = value.strip()
    return headers, content_text.strip()


def read_bundle(path: Path) -> tuple[dict, list[tuple[dict[str, str], bytes]]]:
    raw = path.read_text(encoding="utf-8")
    if not raw.startswith(VERSION_MARKER):
        _fail("Unsupported format. This builder expects KADABRA_PROJECT_V2.")
    if MANIFEST_START not in raw or MANIFEST_END not in raw:
        _fail("Kadabra manifest was not found.")

    manifest_text = raw.split(MANIFEST_START, 1)[1].split(MANIFEST_END, 1)[0]
    try:
        manifest = json.loads(manifest_text)
    except json.JSONDecodeError as exc:
        _fail(f"Manifest is not valid JSON: {exc}")

    files: list[tuple[dict[str, str], bytes]] = []
    remaining = raw.split(MANIFEST_END, 1)[1]
    for chunk in remaining.split(FILE_START)[1:]:
        if FILE_END not in chunk:
            _fail("File block without closing marker.")
        block = chunk.split(FILE_END, 1)[0]
        headers, encoded = _parse_headers(block)
        if headers.get("content_encoding") != "base64":
            _fail(f"Unsupported encoding in {headers.get('path', '<missing path>')}")
        normalized = "".join(encoded.split())
        try:
            data = base64.b64decode(normalized.encode("ascii"), validate=True)
        except Exception as exc:  # noqa: BLE001
            _fail(f"Could not decode {headers.get('path', '<missing path>')}: {exc}")
        files.append((headers, data))
    return manifest, files


def restore(bundle: Path, target: Path, force: bool) -> None:
    manifest, files = read_bundle(bundle)
    if target.exists() and any(target.iterdir()) and not force:
        _fail(
            f"Target {target} exists and is not empty. "
            "Use --force if you intentionally want to write into it."
        )
    target.mkdir(parents=True, exist_ok=True)

    restored = 0
    for headers, data in files:
        rel_path = headers.get("path")
        if not rel_path:
            _fail("Bundle contains a file without path.")

        expected_size = int(headers.get("size", "-1"))
        if expected_size != len(data):
            _fail(f"Invalid size for {rel_path}: expected {expected_size}, got {len(data)}")
        digest = hashlib.sha256(data).hexdigest()
        if digest != headers.get("sha256"):
            _fail(f"Invalid SHA256 for {rel_path}")

        out_path = _safe_target(target, rel_path)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_bytes(data)

        mode_text = headers.get("mode", "0644")
        try:
            mode = int(mode_text, 8)
            os.chmod(out_path, stat.S_IMODE(mode))
        except Exception:
            pass
        restored += 1

    print(f"[kadabra] Project restored at: {target}")
    print(f"[kadabra] Files restored: {restored}")
    print(f"[kadabra] Bundle: {manifest.get('name', bundle.name)}")
    print("")
    if manifest.get("kind") == "dagflow_desktop_packager_kit":
        print("Windows packager quick start:")
        print("1. Open PowerShell or CMD in the Dagflow project folder.")
        print("2. Create the venv if needed: py -3.9 -m venv .venv")
        print("3. Install runtime dependencies: .venv\\Scripts\\python -m pip install -r backend\\requirements.txt")
        print("4. Install build tools: .venv\\Scripts\\python -m pip install -r requirements-build.txt")
        print("5. Open the GUI: .venv\\Scripts\\python empaquetar_dagflow.py")
        print("6. Verify the PC and generate Dagflow.exe; the full Kadabra already includes runtime images.")
        return
    print("Windows corporate quick start:")
    print("1. Open PowerShell or CMD in the restored folder.")
    print("2. Create the venv with Python 3.9.12: py -3.9 -m venv .venv")
    print("3. Verify: .venv\\Scripts\\python --version")
    print("4. Install runtime dependencies: .venv\\Scripts\\python -m pip install -r backend\\requirements.txt")
    print("5. Run: .venv\\Scripts\\python ejecutar_dagflow.py --port 8010")
    print("6. Dagflow opens your browser. To reopen it, use the desktop tray's Open Dagflow action.")
    print("7. Runtime icons and splash are already included; external branding images are optional.")


def main() -> None:
    parser = argparse.ArgumentParser(description="Restore a Dagflow project from Kadabra TXT.")
    parser.add_argument("bundle", type=Path, help="Path to the .txt Kadabra bundle")
    parser.add_argument("target", type=Path, help="Folder where Dagflow will be reconstructed")
    parser.add_argument("--force", action="store_true", help="Allow writing into a non-empty folder")
    args = parser.parse_args()
    restore(args.bundle.resolve(), args.target.resolve(), args.force)


if __name__ == "__main__":
    main()
