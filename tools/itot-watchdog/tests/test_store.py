import hashlib
import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from rules import Finding  # noqa: E402
from store import GENESIS, IncidentStore  # noqa: E402


class StoreTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.store = IncidentStore(self.tmp.name)
        self.finding = Finding("plc_silent", "critical", "plc", "plc", None,
                               {"last_seq": 10, "silent_s": 31})
        self.other = Finding("signal_missing", "warning", "plc", "plc",
                             "piston2_act", {"seq": 12})
        self.store.open_incident("inc-1", self.finding,
                                 "2026-12-04T00:00:00.000Z")
        self.store.update_incident("inc-1", self.other,
                                   "2026-12-04T00:00:00.000Z", 1,
                                   "2026-12-04T00:00:10.000Z")
        self.store.resolve_incident("inc-1", self.other,
                                    "2026-12-04T00:00:00.000Z", 2,
                                    "2026-12-04T00:00:20.000Z")

    def tearDown(self) -> None:
        self.store.close()
        self.tmp.cleanup()

    def test_chain_and_projection(self) -> None:
        lines = [json.loads(x) for x in
                 self.store.log_path.read_text(encoding="utf-8").splitlines()]
        self.assertEqual(len(lines), 3)
        head = GENESIS
        for n, event in enumerate(lines, 1):
            self.assertEqual(event["seq"], n)
            self.assertEqual(event["prev_hash"], head)
            body = {k: v for k, v in event.items() if k != "hash"}
            self.assertEqual(
                hashlib.sha256(json.dumps(body, sort_keys=True,
                                          separators=(",", ":")).encode()).hexdigest(),
                event["hash"])
            head = event["hash"]
        incident = self.store.get_incident("inc-1")
        self.assertEqual(incident["status"], "resolved")
        self.assertEqual(incident["count"], 2)
        events = self.store.list_events("inc-1")
        self.assertEqual([e["type"] for e in events],
                         ["opened", "updated", "resolved"])

    def test_triggers_block_mutation(self) -> None:
        with self.assertRaises(sqlite3.DatabaseError):
            self.store.db.execute("UPDATE incident_events SET count=99")
        self.store.db.rollback()
        with self.assertRaises(sqlite3.DatabaseError):
            self.store.db.execute("DELETE FROM incident_events")
        self.store.db.rollback()
        self.assertEqual(len(self.store.list_events("inc-1")), 3)

    def test_rebuild_matches(self) -> None:
        before = self.store.metrics()
        result = self.store.rebuild()
        self.assertEqual(result["events"], 3)
        after = self.store.metrics()
        self.assertEqual(before["events"], after["events"])
        self.assertEqual(self.store.get_incident("inc-1")["status"], "resolved")
        with self.assertRaises(sqlite3.DatabaseError):
            self.store.db.execute("DELETE FROM incident_events")
        self.store.db.rollback()

    def test_filters_and_csv(self) -> None:
        self.assertEqual(len(self.store.list_incidents(status="resolved")), 1)
        self.assertEqual(len(self.store.list_incidents(status="open")), 0)
        csv_text = self.store.export_csv(status="resolved")
        self.assertIn("inc-1", csv_text)
        self.assertIn("plc_silent", csv_text)


if __name__ == "__main__":
    unittest.main()
