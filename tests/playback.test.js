import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CATCH_UP_AFTER_MS,
  MAX_PLAYBACK_SPEED,
  advancePlayhead,
  eventClock,
  indexAtOrBefore,
  medianInterval,
  motionMsFor,
  playbackRate,
} from '../src/twin/playback.js';

const base = Date.parse('2026-12-04T01:47:15.000Z');
const row = (seq, offsetMs) => ({
  seq,
  timestamp: '2026-12-04T01:47:08Z',
  received_at: new Date(base + offsetMs).toISOString(),
  variables: { piston1_act: seq % 2 === 1, piston2_act: false, piston3_act: false },
});

test('eventClock usa received_at y cae a timestamp solo si falta', () => {
  assert.equal(eventClock(row(1, 0)), base);
  assert.equal(eventClock({ timestamp: '2026-12-04T01:47:08Z' }), Date.parse('2026-12-04T01:47:08Z'));
  assert.equal(eventClock({ received_at: 'no-es-fecha', timestamp: '2026-12-04T01:47:08Z' }), Date.parse('2026-12-04T01:47:08Z'));
  assert.equal(eventClock(null), null);
});

test('indexAtOrBefore devuelve la última lectura que ya ocurrió', () => {
  const rows = [row(1, 0), row(2, 77), row(3, 154), row(4, 231)];
  assert.equal(indexAtOrBefore(rows, base - 1), -1);
  assert.equal(indexAtOrBefore(rows, base), 0);
  assert.equal(indexAtOrBefore(rows, base + 76), 0);
  assert.equal(indexAtOrBefore(rows, base + 77), 1);
  assert.equal(indexAtOrBefore(rows, base + 10_000), 3);
  assert.equal(indexAtOrBefore([], base), -1);
});

test('medianInterval mide el ritmo real e ignora duplicados y huecos nulos', () => {
  const rows = [row(1, 0), row(2, 77), row(3, 154), row(4, 231), row(5, 308)];
  assert.ok(Math.abs(medianInterval(rows) - 77) < 0.001);
  assert.equal(medianInterval([row(1, 0)]), null);
  assert.equal(medianInterval([row(1, 0), { ...row(2, 0), received_at: row(1, 0).received_at }]), null);
});

test('motionMsFor acorta la transición por debajo del intervalo real', () => {
  assert.equal(motionMsFor(77), 65);
  assert.equal(motionMsFor(5), 60);
  assert.equal(motionMsFor(5000), 550);
  assert.equal(motionMsFor(null), 550);
});

test('playbackRate va a 1x y acelera solo cuando se acumula retraso', () => {
  assert.equal(playbackRate(0), 0);
  assert.equal(playbackRate(-10), 0);
  assert.equal(playbackRate(500), 1);
  assert.equal(playbackRate(CATCH_UP_AFTER_MS), 1);
  assert.equal(playbackRate(CATCH_UP_AFTER_MS * 2), 2);
  assert.equal(playbackRate(60_000), MAX_PLAYBACK_SPEED);
});

test('advancePlayhead avanza a ritmo real sin pasarse de la última lectura', () => {
  assert.equal(advancePlayhead(1000, 2000, 100), 1100);
  assert.equal(advancePlayhead(1000, 1050, 100), 1050);
  assert.equal(advancePlayhead(2000, 1000, 100), 2000);
  // Con 2.4 s de retraso la velocidad es 2x: 100 ms reales -> 200 ms de línea.
  assert.equal(advancePlayhead(1000, 3400, 100), 1200);
});
