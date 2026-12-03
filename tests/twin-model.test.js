import test from 'node:test';
import assert from 'node:assert/strict';
import {
  POSE,
  FRESHNESS,
  AVAILABILITY,
  PROVENANCE,
  poseOf,
  buildTwinView,
  applyManualView,
  manualVariablesFrom,
} from '../src/twin/model.js';

const now = Date.parse('2026-12-02T23:00:00.000Z');
const record = (overrides = {}) => ({
  id: 10,
  run_id: 'INTEGRACION-001',
  source: 'PLCSIEMENS-01',
  seq: 7,
  timestamp: '2012-01-01T00:00:00.000Z',
  received_at: new Date(now - 5_000).toISOString(),
  variables: { piston1_act: true, piston2_act: false, piston3_act: null },
  ...overrides,
});

test('poseOf accepts only booleans; every other value stays unknown', () => {
  assert.equal(poseOf(true), POSE.EXTENDED);
  assert.equal(poseOf(false), POSE.RETRACTED);
  for (const value of [null, undefined, 0, 1, 'true', 'false', {}, []]) {
    assert.equal(poseOf(value), POSE.UNKNOWN);
  }
});

test('without a record there is no fabricated identity, source, sequence or pose', () => {
  for (const [status, mode, availability] of [
    ['CARGANDO', 'loading', AVAILABILITY.LOADING],
    ['ESPERANDO', 'waiting', AVAILABILITY.WAITING],
    ['SIN_DATOS_NUEVOS', 'waiting', AVAILABILITY.WAITING],
  ]) {
    const view = buildTwinView({ status, now });
    assert.equal(view.mode, mode);
    assert.equal(view.availability, availability);
    assert.equal(view.identity, null);
    assert.equal(view.provenance, PROVENANCE.NONE);
    assert.deepEqual(Object.values(view.pistons), [POSE.UNKNOWN, POSE.UNKNOWN, POSE.UNKNOWN]);
    assert.equal(view.sensors.kind, 'unknown');
    assert.equal(view.freshness.state, FRESHNESS.UNKNOWN);
    assert.equal(view.labels.source, undefined);
  }
});

test('historian receipt time supports fresh/stale freshness without using the PLC clock', () => {
  const fresh = buildTwinView({ telemetry: record(), status: 'EN_LINEA', now, activeRunId: 'INTEGRACION-001' });
  assert.equal(fresh.mode, 'live');
  assert.equal(fresh.availability, AVAILABILITY.AVAILABLE);
  assert.equal(fresh.freshness.state, FRESHNESS.FRESH);
  assert.equal(fresh.freshness.ageSeconds, 5);
  assert.equal(fresh.freshness.reference, 'historian');
  assert.equal(fresh.identity.source, 'PLCSIEMENS-01');
  assert.equal(fresh.identity.seq, 7);
  assert.deepEqual(fresh.pistons, {
    piston1_act: POSE.EXTENDED,
    piston2_act: POSE.RETRACTED,
    piston3_act: POSE.UNKNOWN,
  });
  assert.equal(fresh.sensors.complete, false);

  const stale = buildTwinView({
    telemetry: record({ received_at: new Date(now - 60_000).toISOString() }),
    status: 'SIN_DATOS_NUEVOS',
    now,
  });
  assert.equal(stale.freshness.state, FRESHNESS.STALE);
  assert.equal(stale.freshness.ageSeconds, 60);
  assert.equal(stale.labels.status, 'DATO OBSOLETO');
});

test('missing or invalid received_at leaves freshness unknown, even with a valid PLC timestamp', () => {
  for (const received_at of [null, undefined, '', 'not-a-date']) {
    const view = buildTwinView({
      telemetry: record({ received_at, timestamp: '2026-12-02T22:59:58.000Z' }),
      status: 'EN_LINEA',
      now,
    });
    assert.equal(view.freshness.state, FRESHNESS.UNKNOWN);
    assert.equal(view.freshness.reference, 'none');
    assert.equal(view.freshness.ageSeconds, null);
    assert.equal(view.freshness.deviceTimestamp, '2026-12-02T22:59:58.000Z');
    assert.equal(view.freshness.deviceTimestampValid, true);
    assert.match(view.freshness.label, /desconocida/i);
  }
});

test('small future skew is tolerated, but a far-future receipt remains unknown', () => {
  const slightlyFuture = buildTwinView({
    telemetry: record({ received_at: new Date(now + 2_000).toISOString() }),
    status: 'EN_LINEA',
    now,
  });
  assert.equal(slightlyFuture.freshness.state, FRESHNESS.FRESH);
  assert.equal(slightlyFuture.freshness.ageSeconds, 0);

  const farFuture = buildTwinView({
    telemetry: record({ received_at: new Date(now + 10_000).toISOString() }),
    status: 'EN_LINEA',
    now,
  });
  assert.equal(farFuture.freshness.state, FRESHNESS.UNKNOWN);
  assert.equal(farFuture.freshness.reason, 'reloj_adelantado');
});

test('interrupted connection keeps the last valid reading and its freshness', () => {
  const view = buildTwinView({
    telemetry: record({ received_at: new Date(now - 45_000).toISOString() }),
    status: 'INTERRUMPIDA',
    now,
  });
  assert.equal(view.mode, 'offline');
  assert.equal(view.availability, AVAILABILITY.LAST_KNOWN);
  assert.equal(view.freshness.state, FRESHNESS.STALE);
  assert.equal(view.pistons.piston1_act, POSE.EXTENDED);
  assert.match(view.warnings.join(' '), /interrumpida/i);
});

test('simulation and replay are separate provenance modes with no freshness claim', () => {
  const simulated = buildTwinView({ telemetry: record({ source: 'PLC-SIEMENS-01' }), simulation: true, now });
  assert.equal(simulated.mode, 'simulation');
  assert.equal(simulated.provenance, PROVENANCE.FIXTURE);
  assert.equal(simulated.availability, AVAILABILITY.SIMULATED);
  assert.equal(simulated.freshness.state, FRESHNESS.NOT_APPLICABLE);
  assert.equal(simulated.identity.source, 'PLC-SIEMENS-01');

  const replayed = buildTwinView({ telemetry: record(), simulation: true, replay: true, now });
  assert.equal(replayed.mode, 'replay');
  assert.equal(replayed.provenance, PROVENANCE.REPLAY);
  assert.equal(replayed.freshness.state, FRESHNESS.NOT_APPLICABLE);

  const emptyReplay = buildTwinView({ simulation: true, replay: true, now });
  assert.equal(emptyReplay.mode, 'replay');
  assert.equal(emptyReplay.availability, AVAILABILITY.WAITING);
  assert.equal(emptyReplay.identity, null);
});

test('a reading from another run is not represented as the active cell', () => {
  const view = buildTwinView({
    telemetry: record({ run_id: 'OTRA-CORRIDA' }),
    status: 'EN_LINEA',
    now,
    activeRunId: 'INTEGRACION-001',
  });
  assert.equal(view.identity.matchesActiveRun, false);
  assert.equal(view.availability, AVAILABILITY.UNAVAILABLE);
  assert.equal(view.identity.source, 'PLCSIEMENS-01');
  assert.deepEqual(Object.values(view.pistons), [POSE.UNKNOWN, POSE.UNKNOWN, POSE.UNKNOWN]);
  assert.match(view.warnings.join(' '), /corrida activa/i);
});

test('manual test only changes presentation and can return to the base view', () => {
  const base = buildTwinView({ telemetry: record(), status: 'EN_LINEA', now });
  const manual = applyManualView(base, { piston1_act: false, piston2_act: true, piston3_act: true });
  assert.equal(manual.mode, 'manual');
  assert.equal(manual.provenance, PROVENANCE.MANUAL);
  assert.equal(manual.identity, null);
  assert.equal(manual.freshness.state, FRESHNESS.NOT_APPLICABLE);
  assert.deepEqual(manual.pistons, {
    piston1_act: POSE.RETRACTED,
    piston2_act: POSE.EXTENDED,
    piston3_act: POSE.EXTENDED,
  });
  assert.equal(manual.labels.status, 'PRUEBA MANUAL');
  assert.deepEqual(manualVariablesFrom(base), {
    piston1_act: true,
    piston2_act: false,
    piston3_act: false,
  });
  assert.equal(base.mode, 'live');
  assert.equal(base.pistons.piston1_act, POSE.EXTENDED);
});
