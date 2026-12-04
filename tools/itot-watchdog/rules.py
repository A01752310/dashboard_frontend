"""Reglas puras del watchdog IT/OT.

No hace red, no escribe en el PLC ni en el Historian: recibe observaciones y
devuelve hallazgos. Las reglas de condicion continua se reevaluan en cada
paso; los eventos discretos (hueco de seq, señal ausente) se retienen un
tiempo configurable para que sean visibles en la UI y en el historial.
"""
from __future__ import annotations

import statistics
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

SEVERITY_CRITICAL = "critical"
SEVERITY_WARNING = "warning"

SEVERITY_BY_RULE = {
    "historian_api_down": SEVERITY_CRITICAL,
    "historian_telemetry_down": SEVERITY_CRITICAL,
    "historian_mqtt_down": SEVERITY_CRITICAL,
    "plc_silent": SEVERITY_CRITICAL,
    "seq_gap": SEVERITY_WARNING,
    "signal_missing": SEVERITY_WARNING,
    "signal_type": SEVERITY_WARNING,
    "piston_stuck": SEVERITY_WARNING,
    "payload_rejected": SEVERITY_WARNING,
    "cloud_lag": SEVERITY_WARNING,
    "cloud_api_down": SEVERITY_WARNING,
    "emitter_down": SEVERITY_CRITICAL,
    "emitter_lag": SEVERITY_WARNING,
    "emitter_error": SEVERITY_WARNING,
    "disk_pressure": SEVERITY_CRITICAL,
    "collector_error": SEVERITY_CRITICAL,
}

STAGE_BY_RULE = {
    "historian_api_down": ("historian", "historian"),
    "historian_telemetry_down": ("historian", "historian"),
    "historian_mqtt_down": ("broker", "broker"),
    "plc_silent": ("plc", "plc"),
    "seq_gap": ("plc", "plc"),
    "signal_missing": ("plc", "plc"),
    "signal_type": ("plc", "plc"),
    "piston_stuck": ("process", "process"),
    "payload_rejected": ("historian", "historian"),
    "cloud_lag": ("cloud", "ec2"),
    "cloud_api_down": ("cloud", "ec2"),
    "emitter_down": ("emitter", "host"),
    "emitter_lag": ("emitter", "host"),
    "emitter_error": ("emitter", "host"),
    "disk_pressure": ("host", "host"),
    "collector_error": ("watchdog", "host"),
}


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def parse_ts(value: Any) -> float | None:
    """Devuelve epoch UTC o None. Acepta ISO 8601 con Z o offset."""
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.timestamp()


@dataclass(frozen=True)
class Finding:
    rule_id: str
    severity: str
    stage: str
    device_id: str
    signal: str | None
    evidence: dict[str, Any] = field(default_factory=dict)


@dataclass
class SourceState:
    first_seq: int | None = None
    last_seq: int | None = None
    last_seen_wall: float | None = None
    last_received_ts: float | None = None
    intervals: list[float] = field(default_factory=list)
    last_variables: dict[str, Any] | None = None
    tag_last_value: dict[str, Any] = field(default_factory=dict)
    tag_last_change_wall: dict[str, float] = field(default_factory=dict)
    last_any_change_wall: float | None = None
    events_seen: int = 0

    def median_interval(self, fallback: float) -> float:
        return statistics.median(self.intervals) if self.intervals else fallback


class RuleEngine:
    def __init__(self, config: dict[str, Any]):
        self.config = config
        historian = config["historian"]
        self.required_tags: list[str] = list(historian["required_tags"])
        self.run_id: str = historian["run_id"]
        self.source: str = historian["source"]
        self.sources: dict[tuple[str, str], SourceState] = {}
        self.health_fail_since: float | None = None
        self.health_ok_since: float | None = None
        self.mqtt_down_since: float | None = None
        self.last_rejected: int | None = None
        self.last_cloud_ok: float | None = None
        self.last_cloud_received: float | None = None
        self.last_emitter_ok: float | None = None
        self.last_emitter_error: str | None = None
        self.held: dict[tuple[str, str, str, str | None], tuple[float, dict[str, Any]]] = {}
        thresholds = config.get("thresholds", {})
        self.hold_s = float(thresholds.get("discrete_hold_s", 60))
        self.started_wall = time.time()

    # ---- observaciones -------------------------------------------------
    def note_historian(self, ok: bool, health: dict[str, Any] | None,
                       error: str | None, now: float | None = None) -> None:
        now = time.time() if now is None else now
        if ok and isinstance(health, dict):
            self.health_fail_since = None
            if self.health_ok_since is None:
                self.health_ok_since = now
            connected = bool(health.get("mqtt_connected"))
            subscribed = bool(health.get("mqtt_subscribed"))
            if connected and subscribed:
                self.mqtt_down_since = None
            elif self.mqtt_down_since is None:
                self.mqtt_down_since = now
            stats = health.get("stats") or {}
            rejected = stats.get("rejected")
            if isinstance(rejected, int):
                if self.last_rejected is not None and rejected > self.last_rejected:
                    self._hold(("payload_rejected", "historian", "historian", None), now, {
                        "rejected": rejected,
                        "delta": rejected - self.last_rejected,
                    })
                self.last_rejected = rejected
        else:
            self.health_ok_since = None
            if self.health_fail_since is None:
                self.health_fail_since = now

    def _hold(self, key: tuple[str, str, str, str | None], now: float,
              evidence: dict[str, Any]) -> None:
        self.held[key] = (now + self.hold_s, evidence)

    def note_telemetry(self, events: list[dict[str, Any]], now: float | None = None) -> None:
        now = time.time() if now is None else now
        if not events:
            return
        events = sorted(events, key=lambda e: (e.get("seq", 0), str(e.get("received_at", ""))))
        for ev in events:
            if not isinstance(ev, dict):
                continue
            run_id = ev.get("run_id")
            source = ev.get("source")
            seq = ev.get("seq")
            if not isinstance(run_id, str) or not isinstance(source, str) or not isinstance(seq, int):
                continue
            st = self.sources.setdefault((run_id, source), SourceState())
            if st.last_seq is not None and seq <= st.last_seq:
                continue
            if st.last_seq is None:
                st.first_seq = seq
            elif seq > st.last_seq + 1:
                self._hold(("seq_gap", "plc", "plc", None), now, {
                    "from_seq": st.last_seq + 1,
                    "to_seq": seq - 1,
                    "missing": seq - st.last_seq - 1,
                })
            st.last_seq = seq
            st.events_seen += 1
            st.last_seen_wall = now
            recv = parse_ts(ev.get("received_at"))
            if recv is not None:
                if st.last_received_ts is not None:
                    delta = recv - st.last_received_ts
                    if 0 <= delta <= 3600:
                        st.intervals.append(delta)
                        st.intervals = st.intervals[-50:]
                st.last_received_ts = recv
            variables = ev.get("variables")
            if isinstance(variables, dict):
                st.last_variables = variables
                for tag in self.required_tags:
                    if tag not in variables:
                        self._hold(("signal_missing", "plc", "plc", tag), now,
                                   {"seq": seq, "missing": tag})
                        continue
                    value = variables.get(tag)
                    if not isinstance(value, bool):
                        self._hold(("signal_type", "plc", "plc", tag), now,
                                   {"seq": seq, "value_type": type(value).__name__})
                        continue
                    if tag not in st.tag_last_value or st.tag_last_value[tag] != value:
                        st.tag_last_value[tag] = value
                        st.tag_last_change_wall[tag] = now
                        st.last_any_change_wall = now
            else:
                self._hold(("signal_missing", "plc", "plc", "variables"), now,
                           {"seq": seq, "missing": "variables"})

    def note_cloud(self, ok: bool, health: dict[str, Any] | None,
                   error: str | None, now: float | None = None) -> None:
        now = time.time() if now is None else now
        if ok and isinstance(health, dict):
            self.last_cloud_ok = now
            ts = parse_ts(health.get("last_received_at"))
            if ts is not None:
                self.last_cloud_received = ts
        else:
            self.last_cloud_ok = None

    def note_emitter(self, ok: bool, info: dict[str, Any] | None,
                     error: str | None, now: float | None = None) -> None:
        now = time.time() if now is None else now
        if ok:
            self.last_emitter_ok = now
            self.last_emitter_error = None
        else:
            self.last_emitter_error = error or "emisor no disponible"

    def has_recent_events(self, now: float | None = None, window_s: float = 120.0) -> bool:
        now = time.time() if now is None else now
        return any(st.last_seen_wall is not None and now - st.last_seen_wall <= window_s
                   for st in self.sources.values())

    # ---- evaluacion ----------------------------------------------------
    def findings(self, now: float | None = None) -> list[Finding]:
        now = time.time() if now is None else now
        thresholds = self.config.get("thresholds", {})
        out: list[Finding] = []

        if self.health_fail_since is not None:
            waited = now - self.health_fail_since
            if waited >= float(thresholds.get("api_down_after_s", 5)):
                out.append(Finding(
                    "historian_api_down", SEVERITY_BY_RULE["historian_api_down"],
                    "historian", "historian", None,
                    {"waited_s": round(waited, 1), "error": "Historian API sin respuesta"},
                ))
        if self.mqtt_down_since is not None:
            waited = now - self.mqtt_down_since
            if waited >= float(thresholds.get("mqtt_down_after_s", 10)):
                out.append(Finding(
                    "historian_mqtt_down", SEVERITY_BY_RULE["historian_mqtt_down"],
                    "broker", "broker", None,
                    {"waited_s": round(waited, 1), "mqtt_connected": False},
                ))

        # Si la API no responde no se puede juzgar la fuente: se evita duplicar.
        if self.health_fail_since is None:
            for (run_id, source), st in self.sources.items():
                if st.last_seen_wall is None:
                    if now - self.started_wall >= float(thresholds.get("startup_grace_s", 30)):
                        out.append(Finding(
                            "plc_silent", SEVERITY_BY_RULE["plc_silent"],
                            "plc", "plc", None,
                            {"source": source, "reason": "sin eventos desde el inicio"},
                        ))
                    continue
                median = st.median_interval(float(thresholds.get("nominal_interval_s", 60)))
                limit = max(float(thresholds.get("source_silent_min_s", 30)),
                            float(thresholds.get("source_silent_factor", 3)) * median)
                silent = now - st.last_seen_wall
                if silent > limit:
                    stage, device = ("plc", "plc") if self.mqtt_down_since is None else ("broker", "broker")
                    out.append(Finding(
                        "plc_silent", SEVERITY_BY_RULE["plc_silent"], stage, device, None,
                        {"source": source, "last_seq": st.last_seq,
                         "silent_s": round(silent, 1), "threshold_s": round(limit, 1)},
                    ))
                for tag in self.required_tags:
                    last_change = st.tag_last_change_wall.get(tag)
                    if last_change is None:
                        continue
                    unchanged = now - last_change
                    if unchanged <= float(thresholds.get("stuck_after_s", 300)):
                        continue
                    # Solo alertar si otra señal cambió despues de esta: un
                    # proceso completamente quieto no prueba un piston trabado.
                    if st.last_any_change_wall is not None and st.last_any_change_wall > last_change:
                        out.append(Finding(
                            "piston_stuck", SEVERITY_BY_RULE["piston_stuck"],
                            "process", f"actuator-{tag.split('_')[0][-1]}", tag,
                            {"source": source, "value": st.tag_last_value.get(tag),
                             "unchanged_s": round(unchanged, 1)},
                        ))

        for key, (until, evidence) in list(self.held.items()):
            if now <= until:
                rule_id, stage, device_id, signal = key
                out.append(Finding(rule_id, SEVERITY_BY_RULE.get(rule_id, SEVERITY_WARNING),
                                   stage, device_id, signal, dict(evidence)))
            else:
                del self.held[key]

        if self.last_cloud_ok is not None:
            if self.last_cloud_received is not None:
                lag = now - self.last_cloud_received
                if lag > float(thresholds.get("cloud_lag_s", 60)):
                    out.append(Finding(
                        "cloud_lag", SEVERITY_BY_RULE["cloud_lag"], "cloud", "ec2", None,
                        {"last_received_at": datetime.fromtimestamp(
                            self.last_cloud_received, timezone.utc).isoformat(),
                         "lag_s": round(lag, 1)},
                    ))
        elif now - self.started_wall >= float(thresholds.get("api_down_after_s", 5)):
            out.append(Finding(
                "cloud_api_down", SEVERITY_BY_RULE["cloud_api_down"], "cloud", "ec2", None,
                {"error": "API EC2 sin respuesta"},
            ))

        if self.last_emitter_ok is None:
            if now - self.started_wall >= float(thresholds.get("api_down_after_s", 5)):
                out.append(Finding(
                    "emitter_down", SEVERITY_BY_RULE["emitter_down"], "emitter", "host", None,
                    {"error": self.last_emitter_error or "emisor no disponible"},
                ))
        elif self.last_emitter_error:
            out.append(Finding(
                "emitter_error", SEVERITY_BY_RULE["emitter_error"], "emitter", "host", None,
                {"error": self.last_emitter_error},
            ))

        return out
