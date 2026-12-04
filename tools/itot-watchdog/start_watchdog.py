#!/usr/bin/env python3
"""Arranca el watchdog desacoplado del terminal, con log y PID propios."""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent
STATE = Path.home() / ".local/state/itot-watchdog"
PID = STATE / "watchdog.pid"
LOG = STATE / "watchdog.log"


def alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    cmdline = Path(f"/proc/{pid}/cmdline")
    if not cmdline.exists():
        return True
    return "watchdog.py" in cmdline.read_bytes().replace(
        b"\x00", b" ").decode("utf-8", errors="replace")


def main() -> int:
    STATE.mkdir(parents=True, exist_ok=True)
    if PID.exists():
        try:
            pid = int(PID.read_text(encoding="utf-8").strip())
        except (OSError, ValueError):
            pid = -1
        if pid > 0 and alive(pid):
            print(f"already_running pid={pid}")
            return 0
        PID.unlink(missing_ok=True)
    LOG.parent.mkdir(parents=True, exist_ok=True)
    with open(LOG, "ab") as log:
        process = subprocess.Popen(
            [sys.executable, str(BASE / "watchdog.py"),
             "--config", str(BASE / "config.json")],
            cwd=str(BASE), stdin=subprocess.DEVNULL, stdout=log,
            stderr=log, start_new_session=True, close_fds=True,
        )
    print(f"started pid={process.pid} log={LOG}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
