"""Pruebas del contrato de publicación del watchdog."""
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from publisher import build_snapshot  # noqa: E402

NOW = datetime(2026, 12, 4, 14, 0, 1, tzinfo=timezone.utc).timestamp()


class FakeCollector:
    def __init__(self, **overrides):
        self.values = {
            "last_poll": "2026-12-04T14:00:00.000Z",
            "last_error": None,
            "historian_ok": True,
            "mqtt_connected": True,
            "mqtt_subscribed": True,
            "plc_last_seen": "2026-12-04T13:59:59.000Z",
            "last_seq": 31382,
            "cloud_ok": True,
            "cloud_last_received_at": "2026-12-04T13:59:58.000Z",
            "emitter_ok": False,
            "emitter_last_publish": None,
            "tcp_8081": True,
        }
        self.values.update(overrides)

    def summary(self):
        return dict(self.values)


class FakeStore:
    def __init__(self, rows=None):
        self.rows = rows or []

    def list_incidents(self, status="all", limit=100):
        return [dict(row) for row in self.rows[:limit]]


def incident(severity="warning", **overrides):
    row = {
        "incident_id": "inc-1",
        "rule_id": "emitter_down",
        "severity": severity,
        "stage": "emitter",
        "device_id": "host",
        "signal": None,
        "status": "open",
        "first_seen": "2026-12-04T13:58:00.000Z",
        "last_seen": "2026-12-04T13:59:58.000Z",
        "count": 4,
        "evidence": {"reason": "proceso no está corriendo"},
    }
    row.update(overrides)
    return row


class BuildSnapshotTest(unittest.TestCase):
    def test_contract_and_ok_status(self):
        snapshot = build_snapshot(FakeCollector(), FakeStore(),
                                  now=NOW, host="host-ot")
        self.assertEqual(snapshot["schema"], 1)
        self.assertEqual(snapshot["kind"], "itot-watchdog")
        self.assertEqual(snapshot["host"], "host-ot")
        self.assertEqual(snapshot["status"], "ok")
        self.assertEqual(snapshot["metrics"],
                         {"open": 0, "critical": 0, "warning": 0})
        for key in ("historian_ok", "mqtt_connected", "cloud_ok",
                    "emitter_ok", "tcp_8081", "last_seq", "plc_age_s"):
            self.assertIn(key, snapshot["health"])

    def test_warning_status(self):
        snapshot = build_snapshot(FakeCollector(), FakeStore([incident()]),
                                  now=NOW)
        self.assertEqual(snapshot["status"], "warning")
        self.assertEqual(snapshot["metrics"],
                         {"open": 1, "critical": 0, "warning": 1})

    def test_critical_wins(self):
        rows = [incident(), incident(severity="critical", rule_id="plc_silent")]
        snapshot = build_snapshot(FakeCollector(), FakeStore(rows),
                                  now=NOW)
        self.assertEqual(snapshot["status"], "critical")
        self.assertEqual(snapshot["metrics"],
                         {"open": 2, "critical": 1, "warning": 1})

    def test_ages_are_computed_from_timestamps(self):
        snapshot = build_snapshot(FakeCollector(), FakeStore(),
                                  now=NOW)
        self.assertEqual(snapshot["health"]["plc_age_s"], 2.0)
        self.assertEqual(snapshot["health"]["cloud_age_s"], 3.0)
        self.assertIsNone(snapshot["health"]["emitter_age_s"])

    def test_invalid_timestamps_do_not_crash(self):
        snapshot = build_snapshot(
            FakeCollector(plc_last_seen="ayer",
                          cloud_last_received_at=None),
            FakeStore(), now=NOW)
        self.assertIsNone(snapshot["health"]["plc_age_s"])
        self.assertIsNone(snapshot["health"]["cloud_age_s"])


if __name__ == "__main__":
    unittest.main()
