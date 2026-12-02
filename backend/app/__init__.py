"""Dagflow backend package."""

try:
    from dagflow import __version__
except Exception:  # pragma: no cover - backend can still run directly from source.
    __version__ = "1.0.4"
