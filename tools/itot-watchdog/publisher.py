"""Publica la instantánea del watchdog por MQTT/TLS hacia AWS IoT Core.

El dashboard no habla directamente con el host: el watchdog publica en
`ciberseguridad/itot/watchdog`, el puente de la EC2 se suscribe y el
frontend lee `GET /api/watchdog`. Es un canal de solo lectura.

La instantánea es la única fuente de verdad. Si el watchdog no publica, el
dashboard muestra "sin conexión"; nunca se completa con valores inventados.
"""
from __future__ import annotations

import json
import logging
import socket
import time
from typing import Any

from rules import parse_ts, utc_now

LOG = logging.getLogger("itot-watchdog.publish")

SCHEMA = 1
KIND = "itot-watchdog"
MAX_INCIDENTS = 50


def _age(stamp: Any, now: float) -> float | None:
    epoch = parse_ts(stamp)
    if epoch is None:
        return None
    return round(max(0.0, now - epoch), 1)


def _open_incidents(store: Any) -> list[dict[str, Any]]:
    rows = store.list_incidents(status="open", limit=MAX_INCIDENTS)
    incidents: list[dict[str, Any]] = []
    for row in rows:
        incidents.append({
            "incident_id": row.get("incident_id"),
            "rule_id": row.get("rule_id"),
            "severity": row.get("severity"),
            "stage": row.get("stage"),
            "device_id": row.get("device_id"),
            "signal": row.get("signal"),
            "status": row.get("status", "open"),
            "first_seen": row.get("first_seen"),
            "last_seen": row.get("last_seen"),
            "count": row.get("count", 0),
            # La evidencia detallada (rutas, errores internos) se queda en el
            # host. El dashboard solo necesita metadatos para la vista de salud.
            "evidence": {},
        })
    return incidents


def build_snapshot(collector: Any, store: Any, now: float | None = None,
                   host: str | None = None) -> dict[str, Any]:
    """Construye el contrato `itot-watchdog` v1 a partir del colector y el store."""
    current = time.time() if now is None else now
    health = dict(collector.summary())
    health["plc_age_s"] = _age(health.get("plc_last_seen"), current)
    health["cloud_age_s"] = _age(health.get("cloud_last_received_at"), current)
    health["emitter_age_s"] = _age(health.get("emitter_last_publish"), current)
    incidents = _open_incidents(store)
    critical = sum(1 for row in incidents if row["severity"] == "critical")
    warning = sum(1 for row in incidents if row["severity"] == "warning")
    status = "critical" if critical else "warning" if warning else "ok"
    return {
        "schema": SCHEMA,
        "kind": KIND,
        "generated_at": utc_now(),
        "host": host or socket.gethostname(),
        "status": status,
        "health": health,
        "metrics": {
            "open": len(incidents),
            "critical": critical,
            "warning": warning,
        },
        "incidents": incidents,
    }


class WatchdogPublisher:
    """Publicador MQTT opcional; si falta paho o configuración, se desactiva."""

    def __init__(self, config: dict[str, Any], collector: Any, store: Any):
        cfg = config.get("publish") or {}
        self.enabled = bool(cfg.get("enabled"))
        self.topic = str(cfg.get("topic") or "ciberseguridad/itot/watchdog")
        self.interval_s = max(1.0, float(cfg.get("interval_s", 5)))
        self.qos = int(cfg.get("qos", 1))
        self.retain = bool(cfg.get("retain", True))
        self.endpoint = cfg.get("endpoint")
        self.port = int(cfg.get("port", 8883))
        self.ca = cfg.get("ca")
        self.cert = cfg.get("cert")
        self.key = cfg.get("key")
        self.client_id = str(cfg.get("client_id") or "itot-watchdog-publisher")
        self.collector = collector
        self.store = store
        self.client: Any = None
        self.last_publish = 0.0
        self.last_error: str | None = None
        self.published = 0
        self.rejected = 0

    def start(self) -> None:
        if not self.enabled:
            LOG.info("publicación MQTT desactivada")
            return
        missing = [name for name, value in (
            ("endpoint", self.endpoint), ("ca", self.ca),
            ("cert", self.cert), ("key", self.key),
        ) if not value]
        if missing:
            LOG.warning("publicación MQTT sin %s; desactivada",
                        ", ".join(missing))
            self.enabled = False
            return
        try:
            import paho.mqtt.client as mqtt
        except ImportError:
            LOG.warning("paho-mqtt no está instalado; publicación desactivada")
            self.enabled = False
            return
        try:
            client = mqtt.Client(client_id=self.client_id,
                                 protocol=mqtt.MQTTv311)
            client.tls_set(ca_certs=self.ca, certfile=self.cert,
                           keyfile=self.key)
            client.reconnect_delay_set(min_delay=1, max_delay=30)
            client.on_connect = self._on_connect
            client.on_disconnect = self._on_disconnect
            client.connect_async(self.endpoint, self.port, keepalive=30)
            client.loop_start()
            self.client = client
            LOG.info("publicador MQTT hacia %s:%s tema %s",
                     self.endpoint, self.port, self.topic)
        except Exception as exc:  # noqa: BLE001
            LOG.warning("no se pudo iniciar el publicador MQTT: %s", exc)
            self.enabled = False

    def _on_connect(self, _client: Any, _userdata: Any, _flags: Any,
                    reason_code: Any, _properties: Any = None) -> None:
        if reason_code == 0:
            LOG.info("publicador MQTT conectado")
        else:
            LOG.warning("publicador MQTT rechazado: %s", reason_code)

    def _on_disconnect(self, *_args: Any) -> None:
        LOG.warning("publicador MQTT desconectado")

    def publish(self, force: bool = False) -> bool:
        if not self.enabled or self.client is None:
            return False
        now = time.time()
        if not force and now - self.last_publish < self.interval_s:
            return False
        try:
            payload = json.dumps(
                build_snapshot(self.collector, self.store, now),
                ensure_ascii=False, separators=(",", ":"))
            info = self.client.publish(self.topic, payload,
                                       qos=self.qos, retain=self.retain)
            if info.rc != 0:
                self.rejected += 1
                self.last_error = f"publish rc={info.rc}"
                LOG.warning("no se pudo publicar el watchdog: %s",
                            self.last_error)
                return False
            self.last_publish = now
            self.last_error = None
            self.published += 1
            return True
        except Exception as exc:  # noqa: BLE001
            self.rejected += 1
            self.last_error = f"{type(exc).__name__}: {exc}"
            LOG.warning("fallo publicando el watchdog: %s", self.last_error)
            return False

    def stop(self) -> None:
        if self.client is None:
            return
        try:
            self.client.loop_stop()
            self.client.disconnect()
        except Exception:  # noqa: BLE001
            pass
        self.client = None
