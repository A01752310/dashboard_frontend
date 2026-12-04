import json
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from api import serve  # noqa: E402
from rules import Finding  # noqa: E402
from store import IncidentStore  # noqa: E402


class FakeCollector:
    def summary(self) -> dict:
        return {
            "historian_ok": True,
            "mqtt_connected": True,
            "mqtt_subscribed": True,
            "plc_last_seen": "2026-12-04T00:00:00Z",
            "last_seq": 42,
            "cloud_ok": True,
            "cloud_last_received_at": "2026-12-04T00:00:01Z",
            "emitter_ok": True,
            "emitter_last_publish": "INTEGRACION-001|PLCSIEMENS-01|42",
            "last_poll": "2026-12-04T00:00:02Z",
            "last_error": None,
            "tcp_8081": True,
        }


class ApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.store = IncidentStore(self.tmp.name)
        self.store.open_incident("inc-1", Finding(
            "plc_silent", "critical", "plc", "plc", None,
            {"last_seq": 42, "silent_s": 31}), "2026-12-04T00:00:00.000Z")
        self.server = serve(("127.0.0.1", 0), self.store, FakeCollector())
        self.thread = threading.Thread(target=self.server.serve_forever,
                                       daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}"

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.store.close()
        self.tmp.cleanup()

    def get(self, path: str) -> tuple[int, bytes, dict]:
        request = urllib.request.Request(self.base + path)
        with urllib.request.urlopen(request, timeout=5) as response:
            return response.status, response.read(), dict(response.headers)

    def test_health_and_ui(self) -> None:
        status, body, headers = self.get("/health")
        self.assertEqual(status, 200)
        data = json.loads(body)
        self.assertTrue(data["historian_ok"])
        self.assertEqual(data["open_incidents"], 1)
        self.assertEqual(headers.get("Access-Control-Allow-Origin"), "*")
        status, body, _ = self.get("/")
        self.assertEqual(status, 200)
        self.assertIn(b"IT/OT Watchdog", body)

    def test_incidents_and_detail(self) -> None:
        status, body, _ = self.get("/incidents?status=open")
        rows = json.loads(body)
        self.assertEqual(status, 200)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["incident_id"], "inc-1")
        status, body, _ = self.get("/incidents/inc-1")
        detail = json.loads(body)
        self.assertEqual(detail["rule_id"], "plc_silent")
        self.assertEqual(len(detail["events"]), 1)
        status, body, _ = self.get("/incidents/inc-1/events")
        self.assertEqual(json.loads(body)[0]["type"], "opened")

    def test_csv_and_404(self) -> None:
        status, body, headers = self.get("/export.csv?status=all")
        self.assertEqual(status, 200)
        self.assertIn("text/csv", headers["Content-Type"])
        self.assertIn("incident_id", body.decode())
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self.get("/no-existe")
        self.assertEqual(ctx.exception.code, 404)


if __name__ == "__main__":
    unittest.main()
