"""Where the exchange module's shipped configuration lives (sources.json, events.json, checklist.json, mr3.json).

Replaces the previous implementation's `resource_path`, which also had to cope with a PyInstaller one-file build."""
from __future__ import annotations

from pathlib import Path

EXCHANGE_DIR = Path(__file__).resolve().parent


def resource_path(name: str) -> str:
    return str(EXCHANGE_DIR / name)
