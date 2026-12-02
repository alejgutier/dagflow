"""Runtime version helper.

When versioneer is available in the build environment, setup.py uses it to
resolve the package version. This lightweight runtime helper keeps installed
packages stable even in environments where the generated versioneer module is
not present.
"""

from __future__ import annotations


def get_versions() -> dict[str, str]:
    return {"version": "1.0.4", "full-revisionid": ""}
