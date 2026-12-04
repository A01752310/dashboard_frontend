// Pure station cycle state machine. No clock, randomness, or side effects:
// every rendered value is a deterministic function of accumulated elapsedMs.
//
// Timeline for one manufactured part (milliseconds):
//
//     0 - 1000   P1 extend    part travels in, placement 0 -> 1
//  1000 - 1200   P1 hold     placement held at 1
//  1200 - 2500   P1 retract  placement held at 1
//  2500 - 3000   P2 extend    seal becomes true exactly at 3000
//  3000 - 3300   P2 hold
//  3300 - 3800   P2 retract
//  3800 - 4300   P3 extend    serial is issued exactly at 4300
//  4300 - 4600   P3 hold
//  4600 - 5100   P3 retract   completed increments exactly at 5100
//
// The serial is derived from the completed count, so successful runs get
// unique increasing serials. A reset while running aborts the part without
// counting it; the completed count is always preserved by reset.

const CYCLE_MS = 5100;
const PLACE_MS = 1000;
const STAMPING_START_MS = 2500;
const MARKING_START_MS = 3800;
const SEAL_AT_MS = 3000;
const SERIAL_AT_MS = 4300;

// Each entry is [extendStart, extendEnd, retractStart, retractEnd].
// Hold runs from extendEnd to retractStart.
const STROKE_SEGMENTS = [
  [0, 1000, 1200, 2500],
  [2500, 3000, 3300, 3800],
  [3800, 4300, 4600, 5100],
];

const SERIAL_PREFIX = 'SIM-';

function clamp01(value) {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

function strokeAt(elapsedMs, segment) {
  const extendStart = segment[0];
  const extendEnd = segment[1];
  const retractStart = segment[2];
  const retractEnd = segment[3];

  if (elapsedMs <= extendStart) {
    return 0;
  }
  if (elapsedMs < extendEnd) {
    return clamp01((elapsedMs - extendStart) / (extendEnd - extendStart));
  }
  if (elapsedMs < retractStart) {
    return 1;
  }
  if (elapsedMs < retractEnd) {
    return clamp01(1 - (elapsedMs - retractStart) / (retractEnd - retractStart));
  }
  return 0;
}

function placementAt(elapsedMs) {
  if (elapsedMs <= 0) {
    return 0;
  }
  if (elapsedMs >= PLACE_MS) {
    return 1;
  }
  return clamp01(elapsedMs / PLACE_MS);
}

function phaseAt(elapsedMs, status) {
  if (status === 'complete' || elapsedMs >= CYCLE_MS) {
    return 'complete';
  }
  if (elapsedMs >= MARKING_START_MS) {
    return 'marking';
  }
  if (elapsedMs >= STAMPING_START_MS) {
    return 'stamping';
  }
  return 'placing';
}

function serialFor(completedCount) {
  return SERIAL_PREFIX + String(completedCount).padStart(4, '0');
}

export function initialCycle() {
  return { status: 'idle', elapsedMs: 0, completed: 0 };
}

export function stationReducer(state, action) {
  if (!action || typeof action.type !== 'string') {
    return state;
  }

  switch (action.type) {
    case 'start': {
      if (state.status !== 'idle' && state.status !== 'complete') {
        return state;
      }
      return { ...state, status: 'running', elapsedMs: 0 };
    }

    case 'pause': {
      if (state.status !== 'running') {
        return state;
      }
      return { ...state, status: 'paused' };
    }

    case 'resume': {
      if (state.status !== 'paused') {
        return state;
      }
      return { ...state, status: 'running' };
    }

    case 'reset': {
      return { status: 'idle', elapsedMs: 0, completed: state.completed };
    }

    case 'fail': {
      if (state.status !== 'running' && state.status !== 'paused') {
        return state;
      }
      return { ...state, status: 'failed' };
    }

    case 'advance': {
      if (state.status !== 'running') {
        return state;
      }
      const deltaMs = Number(action.deltaMs);
      if (!Number.isFinite(deltaMs) || deltaMs <= 0) {
        return state;
      }
      const nextElapsedMs = state.elapsedMs + deltaMs;
      if (nextElapsedMs >= CYCLE_MS) {
        return {
          status: 'complete',
          elapsedMs: CYCLE_MS,
          completed: state.completed + 1,
        };
      }
      return { ...state, elapsedMs: nextElapsedMs };
    }

    default:
      return state;
  }
}

export function stationFrame(state) {
  if (!state || state.status === 'idle') {
    return {
      phase: 'idle',
      strokes: [0, 0, 0],
      placement: 0,
      sealed: false,
      serial: null,
    };
  }

  const rawElapsed = Number.isFinite(state.elapsedMs) ? state.elapsedMs : 0;
  const elapsedMs = Math.min(Math.max(0, rawElapsed), CYCLE_MS);
  const completed = Number.isFinite(state.completed) ? state.completed : 0;
  const serialNumber = state.status === 'complete' ? completed : completed + 1;

  return {
    phase: phaseAt(elapsedMs, state.status),
    strokes: STROKE_SEGMENTS.map((segment) => strokeAt(elapsedMs, segment)),
    placement: placementAt(elapsedMs),
    sealed: elapsedMs >= SEAL_AT_MS,
    serial: elapsedMs >= SERIAL_AT_MS ? serialFor(serialNumber) : null,
  };
}
