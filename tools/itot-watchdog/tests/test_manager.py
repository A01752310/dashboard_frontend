import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from rules import Finding  # noqa: E402
from store import IncidentStore  # noqa: E402
from watchdog import IncidentManager  # noqa: E402


class ManagerTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.store = IncidentStore(self.tmp.name)
        self.manager = IncidentManager(self.store, heartbeat_s=30,
                                       startup_grace_s=0)
        self.base = self.manager.started_wall + 10

    def tearDown(self) -> None:
        self.store.close()
        self.tmp.cleanup()

    def _incident(self):
        rows = self.store.list_incidents(status="open", limit=10)
        self.assertEqual(len(rows), 1, rows)
        return rows[0]

    def test_continuous_updates_are_throttled(self) -> None:
        f = Finding("cloud_lag", "warning", "cloud", "ec2", None, {"lag_s": 1})
        self.manager.apply([f], self.base)
        inc = self._incident()
        self.assertEqual(len(self.store.list_events(inc["incident_id"])), 1)

        f2 = Finding("cloud_lag", "warning", "cloud", "ec2", None, {"lag_s": 2})
        self.manager.apply([f2], self.base + 1)
        self.assertEqual(len(self.store.list_events(inc["incident_id"])), 1)

        f3 = Finding("cloud_lag", "warning", "cloud", "ec2", None, {"lag_s": 31})
        self.manager.apply([f3], self.base + 40)
        self.assertEqual(len(self.store.list_events(inc["incident_id"])), 2)

        self.manager.apply([], self.base + 100)
        events = self.store.list_events(inc["incident_id"])
        self.assertEqual([e["type"] for e in events],
                         ["opened", "updated", "resolved"])

    def test_discrete_updates_are_immediate(self) -> None:
        f = Finding("seq_gap", "warning", "plc", "plc", None,
                    {"from_seq": 2, "to_seq": 4, "missing": 3})
        self.manager.apply([f], self.base)
        inc = self._incident()
        f2 = Finding("seq_gap", "warning", "plc", "plc", None,
                     {"from_seq": 6, "to_seq": 8, "missing": 3})
        self.manager.apply([f2], self.base + 1)
        events = self.store.list_events(inc["incident_id"])
        self.assertEqual([e["type"] for e in events], ["opened", "updated"])
        self.assertEqual(events[-1]["evidence"]["from_seq"], 6)


if __name__ == "__main__":
    unittest.main()
