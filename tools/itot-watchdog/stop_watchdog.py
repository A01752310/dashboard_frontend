#!/usr/bin/env python3
"""Detiene el watchdog por su PID exacto, sin matar otros procesos."""
from __future__ import annotations

import os
import signal
import sys
import time
from pathlib import Path

STATE = Path.home() / ".local/state/itot-watchdog"
PID = STATE / "watchdog.pid"


def main() -> int:
    if not PID.exists():
        print("not_running")
        return 0
    try:
        pid = int(PID.read_text(encoding="utf-8").strip())
    except (OSError, ValueError):
        print("pid_invalid")
        return 2
    cmdline = Path(f"/proc/{pid}/cmdline")
    if cmdline.exists():
        text = cmdline.read_bytes().replace(b"\x00", b" ").decode(
            "utf-8", errors="replace")
        if "watchdog.py" not in text:
            print(f"refusing: pid {pid} no es watchdog.py")
            return 3
    try:
        os.kill(pid, signal.SIGTERM)
    except ProcessLookupError:
        PID.unlink(missing_ok=True)
        print("not_running")
        return 0
    for _ in range(50):
        try:
            os.kill(pid, 0)
        except OSError:
            PID.unlink(missing_ok=True)
            print(f"stopped pid={pid}")
            return 0
        time.sleep(0.2)
    print(f"still_running pid={pid}; revisar manualmente")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
