import test from 'node:test';
import assert from 'node:assert/strict';

import {
  initialCycle,
  stationReducer,
  stationFrame,
} from '../src/twin/stationCycle.js';

const CYCLE_MS = 5100;

function start() {
  return stationReducer(initialCycle(), { type: 'start' });
}

function advanceTo(state, elapsedMs) {
  return stationReducer(state, {
    type: 'advance',
    deltaMs: elapsedMs - state.elapsedMs,
  });
}

function completeCycle(state) {
  return stationReducer(state, { type: 'advance', deltaMs: CYCLE_MS });
}

function idleFrame() {
  return {
    phase: 'idle',
    strokes: [0, 0, 0],
    placement: 0,
    sealed: false,
    serial: null,
  };
}

function assertClose(actual, expected, message) {
  assert.ok(
    Math.abs(actual - expected) < 1e-9,
    message || 'expected ' + actual + ' to be close to ' + expected,
  );
}

test('initial cycle is idle with retracted strokes, no placement and no serial', () => {
  const state = initialCycle();
  assert.deepEqual(state, { status: 'idle', elapsedMs: 0, completed: 0 });
  assert.deepEqual(stationFrame(state), idleFrame());
});

test('start begins placing and a 500 ms advance seats placement at 0.5', () => {
  let state = start();
  assert.equal(state.status, 'running');

  let frame = stationFrame(state);
  assert.equal(frame.phase, 'placing');
  assert.equal(frame.placement, 0);
  assert.deepEqual(frame.strokes, [0, 0, 0]);

  state = stationReducer(state, { type: 'advance', deltaMs: 500 });
  frame = stationFrame(state);
  assert.equal(frame.phase, 'placing');
  assert.equal(frame.placement, 0.5);
  assert.deepEqual(frame.strokes, [0.5, 0, 0]);
});

test('placement locks at 1.0 at 1000 ms and never drifts afterward', () => {
  let state = advanceTo(start(), 1000);
  assert.equal(stationFrame(state).placement, 1);

  state = advanceTo(state, 1450);
  assert.equal(stationFrame(state).placement, 1);

  state = advanceTo(state, 3800);
  assert.equal(stationFrame(state).placement, 1);

  state = advanceTo(state, 5100);
  assert.equal(stationFrame(state).placement, 1);
});

test('P1 pushes the housing and retracts before P2 can advance', () => {
  for (const time of [0, 250, 500, 750, 1000]) {
    const frame = stationFrame(advanceTo(start(), time));
    assert.equal(frame.strokes[0], frame.placement);
    assert.equal(frame.phase, 'placing');
    assert.deepEqual(frame.strokes.slice(1), [0, 0]);
  }
  const retracting = stationFrame(advanceTo(start(), 1850));
  assert.equal(retracting.placement, 1);
  assert.equal(retracting.strokes[0], 0.5);
  const next = stationFrame(advanceTo(start(), 2500));
  assert.equal(next.phase, 'stamping');
  assert.deepEqual(next.strokes, [0, 0, 0]);
  assert.equal(next.sealed, false);
});

test('seal turns on exactly at 3000 ms when stroke 2 is fully extended, not at 2999 ms', () => {
  let state = advanceTo(start(), 2999);
  let frame = stationFrame(state);
  assert.equal(frame.sealed, false);
  assertClose(frame.strokes[1], 0.998);
  assert.equal(frame.serial, null);

  state = advanceTo(state, 3000);
  frame = stationFrame(state);
  assert.equal(frame.sealed, true);
  assert.equal(frame.strokes[1], 1);
  assert.equal(frame.strokes[2], 0);
});

test('serial is issued exactly at 4300 ms at P3 full stroke while completed still waits', () => {
  let state = advanceTo(start(), 4299);
  let frame = stationFrame(state);
  assert.equal(frame.serial, null);
  assert.equal(frame.sealed, true);
  assertClose(frame.strokes[2], 0.998);
  assert.equal(state.completed, 0);

  state = advanceTo(state, 4300);
  frame = stationFrame(state);
  assert.equal(frame.strokes[2], 1);
  assert.equal(frame.serial, 'SIM-0001');
  assert.equal(frame.sealed, true);
  assert.equal(state.completed, 0);

  state = advanceTo(state, 5099);
  assert.equal(stationFrame(state).serial, 'SIM-0001');
  assert.equal(state.completed, 0);
  assert.equal(state.status, 'running');
});

test('completed increments and strokes return to zero only at 5100 ms after the final retract', () => {
  let state = advanceTo(start(), 5099);
  assert.equal(state.completed, 0);

  state = advanceTo(state, 5100);
  assert.equal(state.status, 'complete');
  assert.equal(state.completed, 1);
  assert.equal(state.elapsedMs, 5100);

  assert.deepEqual(stationFrame(state), {
    phase: 'complete',
    strokes: [0, 0, 0],
    placement: 1,
    sealed: true,
    serial: 'SIM-0001',
  });
});

test('one oversized advance completes exactly once and later advances never double-count', () => {
  let state = stationReducer(start(), { type: 'advance', deltaMs: 1_000_000 });
  assert.equal(state.status, 'complete');
  assert.equal(state.completed, 1);
  assert.equal(state.elapsedMs, 5100);

  state = stationReducer(state, { type: 'advance', deltaMs: 1_000_000 });
  assert.equal(state.status, 'complete');
  assert.equal(state.completed, 1);
  assert.equal(state.elapsedMs, 5100);

  state = stationReducer(state, { type: 'advance', deltaMs: 0 });
  assert.equal(state.completed, 1);
});

test('a paused cycle ignores arbitrarily large advances and resumes where it stopped', () => {
  let state = advanceTo(start(), 1450);
  state = stationReducer(state, { type: 'pause' });
  assert.equal(state.status, 'paused');

  const frozen = stationFrame(state);
  const skipped = stationReducer(state, { type: 'advance', deltaMs: 999_999 });
  assert.equal(skipped.elapsedMs, 1450);
  assert.deepEqual(stationFrame(skipped), frozen);

  const resumed = stationReducer(skipped, { type: 'resume' });
  assert.equal(resumed.status, 'running');
  assertClose(stationFrame(resumed).strokes[0], 1 - (1450 - 1200) / (2500 - 1200));

  const finished = stationReducer(resumed, { type: 'advance', deltaMs: 3650 });
  assert.equal(finished.status, 'complete');
  assert.equal(finished.completed, 1);
});

test('reset mid-run aborts without incrementing completed and keeps earlier completions', () => {
  let state = completeCycle(start());
  assert.equal(state.completed, 1);

  state = stationReducer(state, { type: 'reset' });
  state = stationReducer(state, { type: 'start' });
  state = advanceTo(state, 3000);
  assert.equal(stationFrame(state).sealed, true);

  const aborted = stationReducer(state, { type: 'reset' });
  assert.equal(aborted.status, 'idle');
  assert.equal(aborted.elapsedMs, 0);
  assert.equal(aborted.completed, 1);
  assert.deepEqual(stationFrame(aborted), idleFrame());
});

test('reset after completion preserves the completed count and clears the displayed part', () => {
  const completed = completeCycle(start());
  assert.equal(completed.completed, 1);

  const reset = stationReducer(completed, { type: 'reset' });
  assert.equal(reset.completed, 1);
  assert.deepEqual(stationFrame(reset), idleFrame());
});

test('fail freezes elapsed time and the frame, and later advances are ignored', () => {
  let state = advanceTo(start(), 1450);
  const frameBefore = stationFrame(state);
  assert.equal(frameBefore.phase, 'placing');
  assertClose(frameBefore.strokes[0], 1 - (1450 - 1200) / (2500 - 1200));

  state = stationReducer(state, { type: 'fail' });
  assert.equal(state.status, 'failed');
  assert.equal(state.elapsedMs, 1450);
  assert.deepEqual(stationFrame(state), frameBefore);

  const after = stationReducer(state, { type: 'advance', deltaMs: 1_000_000 });
  assert.equal(after.elapsedMs, 1450);
  assert.equal(after.completed, 0);
  assert.deepEqual(stationFrame(after), frameBefore);
});

test('fail after sealing keeps the sealed flag and issued serial frozen', () => {
  let state = advanceTo(start(), 4400);
  const frameBefore = stationFrame(state);
  assert.equal(frameBefore.sealed, true);
  assert.equal(frameBefore.serial, 'SIM-0001');
  assert.equal(frameBefore.strokes[2], 1);

  state = stationReducer(state, { type: 'fail' });
  assert.equal(state.status, 'failed');
  assert.deepEqual(stationFrame(state), frameBefore);

  const after = stationReducer(state, { type: 'advance', deltaMs: 5000 });
  assert.deepEqual(stationFrame(after), frameBefore);
  assert.equal(after.completed, 0);
});

test('successive successful runs receive unique serials incremented by completed count', () => {
  const first = completeCycle(start());
  const firstSerial = stationFrame(first).serial;

  const second = completeCycle(
    stationReducer(stationReducer(first, { type: 'reset' }), { type: 'start' }),
  );
  const secondSerial = stationFrame(second).serial;

  assert.equal(firstSerial, 'SIM-0001');
  assert.equal(secondSerial, 'SIM-0002');
  assert.notEqual(firstSerial, secondSerial);
  assert.equal(first.completed, 1);
  assert.equal(second.completed, 2);
});

test('a deterministic sweep keeps every placement and stroke clamped inside [0,1]', () => {
  let state = start();

  for (let elapsed = 0; elapsed <= CYCLE_MS; elapsed += 50) {
    state = advanceTo(state, elapsed);
    const frame = stationFrame(state);

    assert.ok(frame.placement >= 0 && frame.placement <= 1);
    for (const stroke of frame.strokes) {
      assert.ok(stroke >= 0 && stroke <= 1);
    }
  }

  assert.equal(state.status, 'complete');
  assert.equal(state.completed, 1);
  assert.equal(state.elapsedMs, CYCLE_MS);
});


test('start immediately after completion prepares a blank next housing', () => {
  const first = completeCycle(start());
  const next = stationReducer(first, { type: 'start' });
  assert.equal(next.status, 'running');
  assert.equal(next.completed, 1);
  assert.equal(stationFrame(next).placement, 0);
  assert.equal(stationFrame(next).sealed, false);
  assert.equal(stationFrame(next).serial, null);
  const second = completeCycle(next);
  assert.equal(second.completed, 2);
  assert.equal(stationFrame(second).serial, 'SIM-0002');
});
