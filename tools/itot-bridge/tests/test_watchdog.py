"""Pruebas del puente: instantánea del watchdog y endpoint /api/watchdog."""
import json
import pathlib
import sys
import threading
import time
import unittest
import urllib.request

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import mqtt_bridge as bridge  # noqa: E402


def snapshot(**overrides):
    payload = {
        'schema': 1,
        'kind': 'itot-watchdog',
        'generated_at': '2026-12-04T14:00:00+00:00',
        'host': 'host-ot',
        'status': 'warning',
        'health': {
            'historian_ok': True,
            'mqtt_connected': True,
            'mqtt_subscribed': True,
            'cloud_ok': True,
            'emitter_ok': False,
            'tcp_8081': True,
            'plc_last_seen': '2026-12-04T13:59:59+00:00',
            'plc_age_s': 1.0,
            'last_seq': 31382,
            'last_error': None,
        },
        'metrics': {'open': 1, 'critical': 0, 'warning': 1},
        'incidents': [{
            'incident_id': 'inc-1',
            'rule_id': 'emitter_down',
            'severity': 'warning',
            'stage': 'emitter',
            'device_id': 'host',
            'signal': None,
            'status': 'open',
            'first_seen': '2026-12-04T13:58:00+00:00',
            'last_seen': '2026-12-04T13:59:58+00:00',
            'count': 4,
            'evidence': {'reason': 'proceso no está corriendo'},
        }],
    }
    payload.update(overrides)
    return payload


class ParseWatchdogTest(unittest.TestCase):
    def test_valid_snapshot_is_normalized(self):
        parsed = bridge.parse_watchdog(snapshot())
        self.assertEqual(parsed['status'], 'warning')
        self.assertTrue(parsed['health']['historian_ok'])
        self.assertEqual(parsed['metrics'], {'open': 1, 'critical': 0, 'warning': 1})
        self.assertEqual(parsed['incidents'][0]['rule_id'], 'emitter_down')

    def test_accepts_json_bytes(self):
        parsed = bridge.parse_watchdog(json.dumps(snapshot()).encode())
        self.assertEqual(parsed['kind'], 'itot-watchdog')

    def test_rejects_wrong_contract(self):
        for broken in (
            snapshot(schema=2),
            snapshot(kind='telemetry'),
            snapshot(status='degraded'),
            snapshot(generated_at='ayer'),
            snapshot(health='ok'),
            snapshot(incidents='nada'),
            'no es json',
            b'\xff\xfe',
        ):
            with self.assertRaises(ValueError):
                bridge.parse_watchdog(broken)

    def test_drops_malformed_incidents_and_recomputes_metrics(self):
        rows = snapshot()['incidents']
        rows.append({'rule_id': '', 'stage': 'plc', 'severity': 'critical'})
        rows.append({'rule_id': 'plc_silent', 'stage': 'plc', 'severity': 'critical',
                     'status': 'open', 'count': 2})
        parsed = bridge.parse_watchdog(snapshot(incidents=rows))
        self.assertEqual(len(parsed['incidents']), 2)
        self.assertEqual(parsed['metrics'], {'open': 2, 'critical': 1, 'warning': 1})


class WatchdogStoreTest(unittest.TestCase):
    def test_empty_store_is_unavailable(self):
        view = bridge.WatchdogStore().snapshot()
        self.assertFalse(view['available'])
        self.assertTrue(view['stale'])
        self.assertIsNone(view['snapshot'])

    def test_update_marks_fresh_then_stale(self):
        store = bridge.WatchdogStore(stale_after_s=30)
        store.update(bridge.parse_watchdog(snapshot()))
        fresh = store.snapshot()
        self.assertTrue(fresh['available'])
        self.assertFalse(fresh['stale'])
        later = time.time() + 31
        self.assertTrue(store.snapshot(now=later)['stale'])

    def test_rejected_counter(self):
        store = bridge.WatchdogStore()
        store.reject()
        self.assertEqual(store.snapshot()['rejected'], 1)


class EndpointTest(unittest.TestCase):
    def setUp(self):
        self.store = bridge.EventStore()
        self.watchdog = bridge.WatchdogStore()
        self.server = bridge.make_server(port=0, web_root=pathlib.Path('/tmp'),
                                         store=self.store, watchdog_store=self.watchdog)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f'http://127.0.0.1:{self.server.server_port}'

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def get(self, path):
        with urllib.request.urlopen(self.base + path, timeout=5) as response:
            return response.status, json.loads(response.read())

    def test_watchdog_endpoint_unavailable_by_default(self):
        status, body = self.get('/api/watchdog')
        self.assertEqual(status, 200)
        self.assertFalse(body['available'])
        self.assertTrue(body['stale'])

    def test_watchdog_endpoint_returns_latest_snapshot(self):
        self.watchdog.update(bridge.parse_watchdog(snapshot()))
        status, body = self.get('/api/watchdog')
        self.assertEqual(status, 200)
        self.assertTrue(body['available'])
        self.assertEqual(body['snapshot']['status'], 'warning')

    def test_health_includes_watchdog_summary(self):
        self.watchdog.update(bridge.parse_watchdog(snapshot()))
        status, body = self.get('/api/health')
        self.assertEqual(status, 200)
        self.assertTrue(body['watchdog']['available'])
        self.assertFalse(body['watchdog']['stale'])


if __name__ == '__main__':
    unittest.main()
