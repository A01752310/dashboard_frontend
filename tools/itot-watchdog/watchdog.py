"""Watchdog IT/OT de solo lectura.

Consulta el relay del Historian y la API de la EC2, vigila el emisor local y
convierte las observaciones en incidentes con etapa, equipo, señal y
evidencia. No escribe en el PLC, en el broker ni en el Historian.

Uso:
    python3 watchdog.py --config config.json
    python3 watchdog.py --config config.json --once
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import shutil
import signal
import socket
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from api import serve
from publisher import WatchdogPublisher, build_snapshot
from rules import (Finding, RuleEngine, SEVERITY_BY_RULE, SEVERITY_CRITICAL,
                   SEVERITY_WARNING, parse_ts, utc_now)
from store import IncidentStore

LOG = logging.getLogger("itot-watchdog")

DEFAULTS: dict[str, Any] = {
    "bind": "127.0.0.1",
    "port": 19090,
    "poll_interval_s": 1.0,
    "historian": {
        "health_url": "http://historian.example/health",
        "telemetry_url": "http://historian.example/telemetry?limit=50",
        "tcp_host": "historian.example",
        "tcp_port": 8081,
        "run_id": "INTEGRACION-001",
        "source": "PLCSIEMENS-01",
        "required_tags": ["piston1_act", "piston2_act", "piston3_act"],
    },
    "cloud": {
        "health_url": "http://cloud.example/api/health",
        "lag_after_s": 60,
    },
    "emitter": {
        "state_path": "~/.local/state/itot-emisor/estado.json",
        "log_path": "~/itot-emisor/pkg/emisor.log",
        "pid_path": "~/itot-emisor/pkg/emisor.pid",
        "lag_after_s": 30,
        "error_window_lines": 30,
    },
    "thresholds": {
        "api_down_after_s": 5,
        "mqtt_down_after_s": 10,
        "startup_grace_s": 30,
        "source_silent_min_s": 30,
        "source_silent_factor": 3,
        "nominal_interval_s": 60,
        "stuck_after_s": 300,
        "cloud_lag_s": 60,
        "discrete_hold_s": 60,
        "heartbeat_s": 30,
    },
    "storage": {
        "dir": "~/.local/state/itot-watchdog",
        "retention_days": 90,
        "min_free_gb": 1.0,
    },
}


def deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    out = dict(base)
    for key, value in override.items():
        if isinstance(value, dict) and isinstance(out.get(key), dict):
            out[key] = deep_merge(out[key], value)
        else:
            out[key] = value
    return out


def load_config(path: str | None) -> dict[str, Any]:
    config = json.loads(json.dumps(DEFAULTS))
    if path:
        with open(path, "r", encoding="utf-8") as fh:
            config = deep_merge(config, json.load(fh))
    config["storage"]["dir"] = os.path.expanduser(config["storage"]["dir"])
    for key in ("state_path", "log_path", "pid_path"):
        config["emitter"][key] = os.path.expanduser(config["emitter"][key])
    publish = config.get("publish")
    if isinstance(publish, dict):
        for key in ("ca", "cert", "key"):
            if isinstance(publish.get(key), str):
                publish[key] = os.path.expanduser(publish[key])
    return config


def http_json(url: str, timeout: float = 3.0) -> tuple[bool, Any, str | None]:
    request = urllib.request.Request(
        url, headers={"Accept": "application/json",
                      "User-Agent": "itot-watchdog/1.0"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read(2_000_000)
        return True, json.loads(raw), None
    except Exception as exc:  # noqa: BLE001 - se reporta como observación
        return False, None, f"{type(exc).__name__}: {exc}"


def tcp_probe(host: str, port: int, timeout: float = 2.0) -> bool:
    sock = socket.socket()
    sock.settimeout(timeout)
    try:
        sock.connect((host, int(port)))
        return True
    except OSError:
        return False
    finally:
        sock.close()


def _iso(epoch: float | None) -> str | None:
    if epoch is None:
        return None
    return datetime.fromtimestamp(epoch, timezone.utc).isoformat(
        timespec="seconds").replace("+00:00", "Z")


def _tail(path: Path, lines: int) -> list[str]:
    try:
        with open(path, "rb") as fh:
            fh.seek(0, os.SEEK_END)
            size = fh.tell()
            block = min(size, 64 * 1024)
            fh.seek(size - block)
            data = fh.read().decode("utf-8", errors="replace")
        return data.splitlines()[-lines:]
    except OSError:
        return []


class IncidentManager:
    def __init__(self, store: IncidentStore, heartbeat_s: float = 30.0,
                 startup_grace_s: float = 30.0):
        self.store = store
        self.heartbeat_s = heartbeat_s
        self.startup_grace_s = startup_grace_s
        self.open: dict[tuple[str, str, str, str | None], dict[str, Any]] = {}
        self.started_wall = time.time()
        self.seed()

    def seed(self) -> None:
        for row in self.store.list_incidents(status="open", limit=500):
            key = (row["rule_id"], row["stage"], row["device_id"], row["signal"])
            self.open[key] = {
                "incident_id": row["incident_id"],
                "first_seen": row["first_seen"],
                "count": row["count"],
                "last_evidence": row["evidence"],
                "last_event_wall": 0.0,
                "finding": Finding(row["rule_id"], row["severity"],
                                   row["stage"], row["device_id"],
                                   row["signal"], row["evidence"]),
            }

    def _new_id(self) -> str:
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S")
        return f"inc-{stamp}-{uuid.uuid4().hex[:8]}"

    def apply(self, findings: list[Finding], now: float | None = None) -> None:
        now = time.time() if now is None else now
        current: dict[tuple[str, str, str, str | None], Finding] = {}
        for finding in findings:
            key = (finding.rule_id, finding.stage, finding.device_id, finding.signal)
            current[key] = finding
            existing = self.open.get(key)
            if existing is None:
                incident_id = self._new_id()
                self.store.open_incident(incident_id, finding, utc_now())
                self.open[key] = {
                    "incident_id": incident_id,
                    "first_seen": utc_now(),
                    "count": 1,
                    "last_evidence": finding.evidence,
                    "last_event_wall": now,
                    "finding": finding,
                }
                continue
            existing["finding"] = finding
            discrete = finding.rule_id in ("seq_gap", "signal_missing",
                                            "signal_type", "payload_rejected")
            should_update = (now - existing["last_event_wall"] >= self.heartbeat_s
                             or (discrete and finding.evidence != existing["last_evidence"]))
            if should_update:
                self.store.update_incident(
                    existing["incident_id"], finding, existing["first_seen"],
                    existing["count"], utc_now())
                existing["count"] += 1
                existing["last_evidence"] = finding.evidence
                existing["last_event_wall"] = now
        for key, existing in list(self.open.items()):
            if key in current:
                continue
            # Tras un reinicio no se resuelven incidentes sembrados durante la
            # ventana de gracia: la primera pasada aun no tiene historial y
            # resolver/reabrir el mismo fallo ensucia el registro.
            if now - self.started_wall < self.startup_grace_s:
                continue
            self.store.resolve_incident(
                existing["incident_id"], existing["finding"],
                existing["first_seen"], existing["count"], utc_now())
            del self.open[key]


class Collector:
    def __init__(self, config: dict[str, Any], engine: RuleEngine,
                 manager: IncidentManager):
        self.config = config
        self.engine = engine
        self.manager = manager
        self.last_poll: str | None = None
        self.last_error: str | None = None
        self.last_findings: list[Finding] = []
        self.historian_ok = False
        self.mqtt_connected = False
        self.mqtt_subscribed = False
        self.cloud_ok = False
        self.cloud_last_received_at: str | None = None
        self.emitter_ok = False
        self.emitter_last_publish: str | None = None
        self.tcp_8081 = False

    def summary(self) -> dict[str, Any]:
        sources = self.engine.sources
        last_seen = max((s.last_seen_wall for s in sources.values()
                         if s.last_seen_wall is not None), default=None)
        last_seq = max((s.last_seq for s in sources.values()
                        if s.last_seq is not None), default=None)
        return {
            "last_poll": self.last_poll,
            "last_error": self.last_error,
            "historian_ok": self.historian_ok,
            "mqtt_connected": self.mqtt_connected,
            "mqtt_subscribed": self.mqtt_subscribed,
            "plc_last_seen": _iso(last_seen),
            "last_seq": last_seq,
            "cloud_ok": self.cloud_ok,
            "cloud_last_received_at": self.cloud_last_received_at,
            "emitter_ok": self.emitter_ok,
            "emitter_last_publish": self.emitter_last_publish,
            "tcp_8081": self.tcp_8081,
        }

    def _probe_emitter(self, now: float) -> list[Finding]:
        cfg = self.config["emitter"]
        extra: list[Finding] = []
        state_path = Path(cfg["state_path"])
        log_path = Path(cfg["log_path"])
        pid_path = Path(cfg["pid_path"])
        state = None
        state_age = None
        if state_path.exists():
            try:
                state = json.loads(state_path.read_text(encoding="utf-8"))
                state_age = now - state_path.stat().st_mtime
                published = state.get("published") if isinstance(state, dict) else None
                if isinstance(published, list) and published:
                    self.emitter_last_publish = str(published[-1])[-80:]
            except (OSError, ValueError, json.JSONDecodeError):
                state = None
        alive = True
        if pid_path.exists():
            try:
                pid = int(pid_path.read_text(encoding="utf-8").strip())
                os.kill(pid, 0)
                cmdline = Path(f"/proc/{pid}/cmdline")
                if cmdline.exists():
                    text = cmdline.read_bytes().replace(b"\x00", b" ").decode(
                        "utf-8", errors="replace")
                    alive = "emisor" in text
            except (OSError, ValueError, ProcessLookupError):
                alive = False
        ok = state is not None and alive
        error = None
        if not alive:
            error = "proceso emisor no está corriendo"
        elif state is None:
            error = "estado del emisor no disponible"
        self.engine.note_emitter(ok, state if isinstance(state, dict) else None,
                                 error, now)
        if not ok:
            return extra
        if state_age is not None and state_age > float(cfg["lag_after_s"]) \
                and self.engine.has_recent_events(now):
            extra.append(Finding(
                "emitter_lag", SEVERITY_WARNING, "emitter", "host", None,
                {"state_age_s": round(state_age, 1),
                 "last_published": self.emitter_last_publish},
            ))
        if log_path.exists():
            tail = _tail(log_path, int(cfg["error_window_lines"]))
            errors = [line for line in tail if "error" in line.lower()]
            if errors:
                extra.append(Finding(
                    "emitter_error", SEVERITY_WARNING, "emitter", "host", None,
                    {"last_error": errors[-1][:300],
                     "log_mtime": _iso(log_path.stat().st_mtime)},
                ))
        self.emitter_ok = ok
        return extra

    def _probe_disk(self, now: float) -> list[Finding]:
        path = self.config["storage"]["dir"]
        try:
            usage = shutil.disk_usage(path)
        except OSError:
            return []
        free_gb = usage.free / 1_000_000_000
        minimum = float(self.config["storage"].get("min_free_gb", 1.0))
        if free_gb < minimum:
            return [Finding("disk_pressure", SEVERITY_CRITICAL, "host", "host",
                            None, {"free_gb": round(free_gb, 2),
                                   "min_gb": minimum, "path": path})]
        return []

    def poll_once(self) -> dict[str, Any]:
        now = time.time()
        extra: list[Finding] = []
        try:
            ok, health, error = http_json(self.config["historian"]["health_url"])
            self.historian_ok = bool(ok)
            if ok and isinstance(health, dict):
                self.mqtt_connected = bool(health.get("mqtt_connected"))
                self.mqtt_subscribed = bool(health.get("mqtt_subscribed"))
            self.engine.note_historian(ok, health, error, now)
            if ok:
                t_ok, telemetry, t_error = http_json(
                    self.config["historian"]["telemetry_url"])
                if t_ok and isinstance(telemetry, list):
                    self.engine.note_telemetry(telemetry, now)
                elif not t_ok:
                    extra.append(Finding(
                        "historian_telemetry_down", SEVERITY_CRITICAL,
                        "historian", "historian", None,
                        {"error": t_error or "telemetry sin respuesta"},
                    ))
            self.tcp_8081 = tcp_probe(
                self.config["historian"]["tcp_host"],
                int(self.config["historian"]["tcp_port"]))
        except Exception as exc:  # noqa: BLE001
            self.last_error = f"{type(exc).__name__}: {exc}"
            extra.append(Finding("collector_error", SEVERITY_CRITICAL,
                                 "watchdog", "host", None,
                                 {"error": self.last_error}))

        try:
            c_ok, cloud, c_error = http_json(self.config["cloud"]["health_url"])
            self.cloud_ok = bool(c_ok)
            if c_ok and isinstance(cloud, dict):
                self.cloud_last_received_at = cloud.get("last_received_at")
            self.engine.note_cloud(c_ok, cloud, c_error, now)
        except Exception as exc:  # noqa: BLE001
            self.cloud_ok = False
            extra.append(Finding("collector_error", SEVERITY_CRITICAL,
                                 "watchdog", "host", None,
                                 {"error": f"cloud: {type(exc).__name__}: {exc}"}))

        try:
            extra.extend(self._probe_emitter(now))
        except Exception as exc:  # noqa: BLE001
            extra.append(Finding("collector_error", SEVERITY_CRITICAL,
                                 "watchdog", "host", None,
                                 {"error": f"emisor: {type(exc).__name__}: {exc}"}))
        extra.extend(self._probe_disk(now))

        findings = self.engine.findings(now) + extra
        self.manager.apply(findings, now)
        self.last_findings = findings
        self.last_poll = utc_now()
        return {"polled_at": self.last_poll,
                "findings": [f.rule_id for f in findings],
                "open": len(self.manager.open)}


def _pid_is_watchdog(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    cmdline = Path(f"/proc/{pid}/cmdline")
    if not cmdline.exists():
        return True
    text = cmdline.read_bytes().replace(b"\x00", b" ").decode(
        "utf-8", errors="replace")
    return "watchdog.py" in text


def _write_pid(path: Path) -> None:
    if path.exists():
        try:
            pid = int(path.read_text(encoding="utf-8").strip())
        except (OSError, ValueError):
            pid = -1
        if pid > 0 and _pid_is_watchdog(pid):
            raise RuntimeError(f"already_running: PID {pid}")
        path.unlink(missing_ok=True)
    path.write_text(str(os.getpid()) + "\n", encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Watchdog IT/OT de solo lectura")
    parser.add_argument("--config", default=str(Path(__file__).with_name("config.json")))
    parser.add_argument("--once", action="store_true",
                        help="ejecuta una pasada y termina")
    parser.add_argument("--no-api", action="store_true")
    parser.add_argument("--bind")
    parser.add_argument("--port", type=int)
    parser.add_argument("--pidfile")
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO,
                         format="%(asctime)sZ %(levelname)s %(message)s")
    logging.Formatter.converter = time.gmtime

    config = load_config(args.config if Path(args.config).exists() else None)
    if args.bind:
        config["bind"] = args.bind
    if args.port:
        config["port"] = args.port
    state_dir = Path(config["storage"]["dir"])
    state_dir.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(state_dir, 0o700)
    except OSError:
        pass

    store = IncidentStore(state_dir)
    engine = RuleEngine(config)
    manager = IncidentManager(store, float(
        config["thresholds"].get("heartbeat_s", 30)),
        float(config["thresholds"].get("startup_grace_s", 30)))
    collector = Collector(config, engine, manager)
    publisher = WatchdogPublisher(config, collector, store)

    if args.once:
        result = collector.poll_once()
        print(json.dumps({"poll": result,
                          "health": collector.summary(),
                          "snapshot": build_snapshot(collector, store),
                          "open": store.list_incidents(status="open", limit=50)},
                         ensure_ascii=False, indent=2))
        store.close()
        return 0

    pid_path = Path(args.pidfile) if args.pidfile else state_dir / "watchdog.pid"
    try:
        _write_pid(pid_path)
    except RuntimeError as exc:
        print(str(exc), file=sys.stderr)
        return 3

    server = None
    if not args.no_api:
        server = serve((config["bind"], int(config["port"])), store, collector)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        LOG.info("API en http://%s:%s/", config["bind"], config["port"])

    publisher.start()

    stop = threading.Event()

    def _signal(_signum, _frame):
        stop.set()

    signal.signal(signal.SIGINT, _signal)
    signal.signal(signal.SIGTERM, _signal)

    interval = float(config["poll_interval_s"])
    LOG.info("watchdog iniciado; intervalo %.1fs; estado %s", interval, state_dir)
    try:
        while not stop.is_set():
            try:
                collector.poll_once()
            except Exception as exc:  # noqa: BLE001
                LOG.exception("fallo de pasada: %s", exc)
                collector.last_error = f"{type(exc).__name__}: {exc}"
            publisher.publish()
            stop.wait(interval)
    finally:
        publisher.stop()
        if server is not None:
            server.shutdown()
            server.server_close()
        try:
            if pid_path.read_text(encoding="utf-8").strip() == str(os.getpid()):
                pid_path.unlink(missing_ok=True)
        except OSError:
            pass
        store.close()
        LOG.info("watchdog detenido")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
