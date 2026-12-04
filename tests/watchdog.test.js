import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WATCHDOG_STALE_MS,
  isWatchdogStale,
  watchdogAge,
  watchdogBadge,
  watchdogHost,
  watchdogIncidents,
  watchdogMetrics,
  watchdogNodes,
} from '../src/watchdog.js';

const NOW = Date.parse('2026-12-04T14:00:10.000Z');
const view = (overrides = {}) => ({
  available: true,
  stale: false,
  received_at: '2026-12-04T14:00:09.000Z',
  age_s: 1,
  snapshot: {
    schema: 1,
    kind: 'itot-watchdog',
    generated_at: '2026-12-04T14:00:09.000Z',
    host: 'host-ot',
    status: 'ok',
    health: {
      historian_ok: true,
      mqtt_connected: true,
      mqtt_subscribed: true,
      cloud_ok: true,
      emitter_ok: true,
      tcp_8081: true,
      plc_last_seen: '2026-12-04T14:00:08.000Z',
      plc_age_s: 2,
      last_seq: 31382,
    },
    metrics: { open: 0, critical: 0, warning: 0 },
    incidents: [],
  },
  ...overrides,
});

test('sin instantánea el watchdog se muestra como sin conexión', () => {
  const badge = watchdogBadge({ available: false, snapshot: null }, NOW);
  assert.equal(badge.key, 'offline');
  assert.equal(badge.tone, 'waiting');
  assert.equal(isWatchdogStale({ available: false }, NOW), true);
});

test('un latido viejo se marca como stale aunque el puente diga lo contrario', () => {
  const old = view({
    stale: false,
    received_at: '2026-12-04T13:59:00.000Z',
    snapshot: { ...view().snapshot, generated_at: '2026-12-04T13:59:00.000Z' },
  });
  assert.equal(watchdogAge(old, NOW), 70);
  assert.equal(isWatchdogStale(old, NOW), true);
  assert.equal(watchdogBadge(old, NOW).key, 'stale');
});

test('la frescura usa el umbral configurado', () => {
  const recent = view({
    received_at: new Date(NOW - WATCHDOG_STALE_MS + 1_000).toISOString(),
    snapshot: { ...view().snapshot, generated_at: new Date(NOW - WATCHDOG_STALE_MS + 1_000).toISOString() },
  });
  assert.equal(isWatchdogStale(recent, NOW), false);
  assert.equal(watchdogBadge(recent, NOW).key, 'ok');
});

test('los estados del watchdog se traducen a la insignia', () => {
  const critical = view({ snapshot: { ...view().snapshot, status: 'critical' } });
  const warning = view({ snapshot: { ...view().snapshot, status: 'warning' } });
  assert.equal(watchdogBadge(critical, NOW).key, 'critical');
  assert.equal(watchdogBadge(critical, NOW).tone, 'error');
  assert.equal(watchdogBadge(warning, NOW).key, 'warning');
  assert.equal(watchdogBadge(view(), NOW).key, 'ok');
});

test('los nodos reflejan la salud publicada y los datos ausentes', () => {
  const health = view().snapshot.health;
  const nodes = watchdogNodes(view({ snapshot: { ...view().snapshot, health: { ...health, emitter_ok: false, tcp_8081: undefined } } }));
  const byKey = Object.fromEntries(nodes.map(node => [node.key, node]));
  assert.equal(byKey.historian_ok.ok, true);
  assert.equal(byKey.emitter_ok.ok, false);
  assert.equal(byKey.tcp_8081.known, false);
  assert.equal(byKey.tcp_8081.ok, false);
});

test('los incidentes abiertos se ordenan por severidad y descartan resueltos', () => {
  const rows = [
    { incident_id: 'w', rule_id: 'emitter_lag', severity: 'warning', stage: 'emitter', status: 'open', last_seen: '2026-12-04T14:00:00.000Z' },
    { incident_id: 'c', rule_id: 'plc_silent', severity: 'critical', stage: 'plc', status: 'open', last_seen: '2026-12-04T13:59:00.000Z' },
    { incident_id: 'r', rule_id: 'disk_pressure', severity: 'critical', stage: 'host', status: 'resolved', last_seen: '2026-12-04T14:00:00.000Z' },
  ];
  const incidents = watchdogIncidents(view({ snapshot: { ...view().snapshot, incidents: rows } }));
  assert.deepEqual(incidents.map(row => row.incident_id), ['c', 'w']);
});

test('métricas y host toleran campos ausentes', () => {
  assert.deepEqual(watchdogMetrics({ snapshot: {} }), { open: 0, critical: 0, warning: 0 });
  assert.equal(watchdogHost({ snapshot: {} }), 'host sin identificar');
  assert.equal(watchdogHost(view()), 'host-ot');
});
