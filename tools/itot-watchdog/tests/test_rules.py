import sys
import time
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from rules import Finding, RuleEngine  # noqa: E402


def config() -> dict:
    return {
        "historian": {
            "run_id": "INTEGRACION-001",
            "source": "PLCSIEMENS-01",
            "required_tags": ["piston1_act", "piston2_act", "piston3_act"],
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
        },
    }


def event(seq: int, variables: dict, received_at: str | None = None) -> dict:
    return {
        "run_id": "INTEGRACION-001",
        "source": "PLCSIEMENS-01",
        "seq": seq,
        "received_at": received_at or "2026-12-04T00:00:00Z",
        "variables": variables,
    }


class RuleTests(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = RuleEngine(config())
        self.t = self.engine.started_wall + 10
        self.engine.note_historian(True, {
            "mqtt_connected": True, "mqtt_subscribed": True,
            "stats": {"accepted": 0, "duplicate": 0, "rejected": 0},
        }, None, self.t)

    def rules(self, now: float | None = None) -> list[str]:
        return [f.rule_id for f in self.engine.findings(now or self.t + 1)]

    def test_signal_missing_and_type(self) -> None:
        self.engine.note_telemetry([event(1, {
            "piston1_act": True, "piston2_act": False, "piston3_act": True,
        })], self.t)
        self.engine.note_telemetry([event(2, {
            "piston1_act": True, "piston3_act": True,
        })], self.t + 1)
        findings = self.engine.findings(self.t + 2)
        missing = [f for f in findings if f.rule_id == "signal_missing"]
        self.assertTrue(any(f.signal == "piston2_act" for f in missing))
        self.engine.note_telemetry([event(3, {
            "piston1_act": "true", "piston2_act": False, "piston3_act": True,
        })], self.t + 2)
        findings = self.engine.findings(self.t + 3)
        self.assertTrue(any(f.rule_id == "signal_type" and f.signal == "piston1_act"
                            for f in findings))

    def test_seq_gap(self) -> None:
        self.engine.note_telemetry([event(1, {
            "piston1_act": True, "piston2_act": False, "piston3_act": True,
        })], self.t)
        self.engine.note_telemetry([event(5, {
            "piston1_act": True, "piston2_act": False, "piston3_act": True,
        })], self.t + 1)
        gap = [f for f in self.engine.findings(self.t + 2) if f.rule_id == "seq_gap"]
        self.assertEqual(gap[0].evidence["missing"], 3)
        self.assertEqual(gap[0].evidence["from_seq"], 2)

    def test_plc_silent(self) -> None:
        self.engine.note_telemetry([event(1, {
            "piston1_act": True, "piston2_act": False, "piston3_act": True,
        })], self.t)
        self.engine.note_telemetry([event(2, {
            "piston1_act": True, "piston2_act": False, "piston3_act": True,
        })], self.t + 1)
        self.assertNotIn("plc_silent", self.rules(self.t + 20))
        self.assertIn("plc_silent", self.rules(self.t + 40))

    def test_piston_stuck_only_when_another_changed(self) -> None:
        self.engine.note_telemetry([event(1, {
            "piston1_act": False, "piston2_act": False, "piston3_act": False,
        })], self.t)
        self.engine.note_telemetry([event(2, {
            "piston1_act": True, "piston2_act": False, "piston3_act": False,
        })], self.t + 10)
        self.engine.note_telemetry([event(3, {
            "piston1_act": True, "piston2_act": True, "piston3_act": False,
        })], self.t + 20)
        findings = self.engine.findings(self.t + 500)
        stuck = [f.signal for f in findings if f.rule_id == "piston_stuck"]
        self.assertIn("piston1_act", stuck)
        self.assertNotIn("piston2_act", stuck)

        engine2 = RuleEngine(config())
        engine2.note_historian(True, {
            "mqtt_connected": True, "mqtt_subscribed": True, "stats": {},
        }, None, self.t)
        engine2.note_telemetry([event(1, {
            "piston1_act": False, "piston2_act": False, "piston3_act": False,
        })], self.t)
        self.assertNotIn("piston_stuck",
                         [f.rule_id for f in engine2.findings(self.t + 500)])

    def test_mqtt_and_api_down(self) -> None:
        self.engine.note_historian(True, {
            "mqtt_connected": False, "mqtt_subscribed": False, "stats": {},
        }, None, self.t)
        self.assertIn("historian_mqtt_down", self.rules(self.t + 11))
        engine = RuleEngine(config())
        engine.note_historian(False, None, "URLError: refused", engine.started_wall)
        self.assertIn("historian_api_down",
                      [f.rule_id for f in engine.findings(engine.started_wall + 6)])

    def test_api_down_suppresses_plc_silent(self) -> None:
        engine = RuleEngine(config())
        t = engine.started_wall + 10
        engine.note_historian(True, {
            "mqtt_connected": True, "mqtt_subscribed": True, "stats": {},
        }, None, t)
        engine.note_telemetry([event(1, {
            "piston1_act": True, "piston2_act": False, "piston3_act": True,
        })], t)
        engine.note_historian(False, None, "RemoteDisconnected", t + 1)
        rules = [f.rule_id for f in engine.findings(t + 500)]
        self.assertIn("historian_api_down", rules)
        self.assertNotIn("plc_silent", rules)

    def test_cloud_lag(self) -> None:
        iso = datetime.fromtimestamp(self.t, timezone.utc).isoformat()
        self.engine.note_cloud(True, {"last_received_at": iso}, None, self.t)
        findings = self.engine.findings(self.t + 100)
        self.assertTrue(any(f.rule_id == "cloud_lag" for f in findings))

    def test_payload_rejected(self) -> None:
        self.engine.note_historian(True, {
            "mqtt_connected": True, "mqtt_subscribed": True,
            "stats": {"rejected": 1},
        }, None, self.t + 2)
        findings = self.engine.findings(self.t + 3)
        self.assertTrue(any(f.rule_id == "payload_rejected" for f in findings))


if __name__ == "__main__":
    unittest.main()
