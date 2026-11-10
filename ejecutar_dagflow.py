#!/usr/bin/env python3
"""Run the restored Dagflow source tree without installing Dagflow itself."""
from __future__ import annotations

import os
from pathlib import Path
import sys


def main() -> None:
    root = Path(__file__).resolve().parent
    paths = [str(root / "src"), str(root / "backend")]
    sys.path[:0] = paths
    # The desktop control center uses `python -m dagflow.cli` to restart.
    existing = os.environ.get("PYTHONPATH")
    os.environ["PYTHONPATH"] = os.pathsep.join([*paths, *([existing] if existing else [])])
    from dagflow.cli import main as launch

    launch()


if __name__ == "__main__":
    main()
