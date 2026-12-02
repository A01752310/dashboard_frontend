import { TAGS, date } from '../core.js';

export const POSE = Object.freeze({
  EXTENDED: 'extended',
  RETRACTED: 'retracted',
  UNKNOWN: 'unknown',
});

export const FRESHNESS = Object.freeze({
  FRESH: 'fresh',
  STALE: 'stale',
  UNKNOWN: 'unknown',
  NOT_APPLICABLE: 'not_applicable',
});

export const AVAILABILITY = Object.freeze({
  LOADING: 'loading',
  WAITING: 'waiting',
  AVAILABLE: 'available',
  LAST_KNOWN: 'last_known',
  UNAVAILABLE: 'unavailable',
  SIMULATED: 'simulated',
});

export const PROVENANCE = Object.freeze({
  HISTORIAN: 'historian',
  FIXTURE: 'fixture',
  REPLAY: 'replay',
  MANUAL: 'manual',
  NONE: 'none',
});

export const DEFAULT_STALE_AFTER_MS = 30_000;
export const FUTURE_TOLERANCE_MS = 5_000;

const PROVENANCE_LABELS = {
  [PROVENANCE.HISTORIAN]: 'Historian',
  [PROVENANCE.FIXTURE]: 'Fixture local',
  [PROVENANCE.REPLAY]: 'Reproducción',
  [PROVENANCE.MANUAL]: 'Manual',
  [PROVENANCE.NONE]: 'Sin datos',
};

const AVAILABILITY_LABELS = {
  [AVAILABILITY.LOADING]: 'Cargando',
  [AVAILABILITY.WAITING]: 'Esperando lectura',
  [AVAILABILITY.AVAILABLE]: 'Disponible',
  [AVAILABILITY.LAST_KNOWN]: 'Última lectura conocida',
  [AVAILABILITY.UNAVAILABLE]: 'No disponible',
  [AVAILABILITY.SIMULATED]: 'Simulada',
};

const MODE_LABELS = {
  loading: 'Cargando',
  waiting: 'Esperando lectura',
  live: 'En línea',
  offline: 'Desconectado',
  simulation: 'Simulación',
  replay: 'Reproducción',
  manual: 'Prueba manual',
};

const unknownPistons = () => Object.fromEntries(TAGS.map((tag) => [tag, POSE.UNKNOWN]));

/**
 * Only booleans may move the visual model. null, undefined, strings and
 * numbers are unknown; they are never coerced to "retracted".
 */
export function poseOf(value) {
  if (value === true) return POSE.EXTENDED;
  if (value === false) return POSE.RETRACTED;
  return POSE.UNKNOWN;
}

function freshnessFor(record, { now, simulation, replay, staleAfterMs }) {
  if (simulation || replay) {
    return {
      state: FRESHNESS.NOT_APPLICABLE,
      ageSeconds: null,
      receivedAt: null,
      deviceTimestamp: record?.timestamp ?? null,
      deviceTimestampValid: record ? date(record.timestamp) !== null : false,
      reference: 'none',
      reason: replay ? 'replay' : 'simulation',
      label: replay ? 'No aplica (reproducción)' : 'No aplica (simulación)',
    };
  }

  if (!record) {
    return {
      state: FRESHNESS.UNKNOWN,
      ageSeconds: null,
      receivedAt: null,
      deviceTimestamp: null,
      deviceTimestampValid: false,
      reference: 'none',
      reason: 'sin_lectura',
      label: 'Frescura desconocida (sin lectura)',
    };
  }

  const received = date(record.received_at);
  const deviceTimestamp = record.timestamp ?? null;
  const deviceTimestampValid = date(deviceTimestamp) !== null;

  // The PLC RTC is not a reliable freshness clock. Only Historian receipt
  // time can support a freshness claim; absent/invalid values stay unknown.
  if (received === null) {
    return {
      state: FRESHNESS.UNKNOWN,
      ageSeconds: null,
      receivedAt: null,
      deviceTimestamp,
      deviceTimestampValid,
      reference: 'none',
      reason: 'received_at_ausente_o_invalido',
      label: 'Frescura desconocida (sin received_at válido)',
    };
  }

  const nowMs = Number.isFinite(now) ? now : Date.now();
  const ageMs = nowMs - received;

  if (ageMs < -FUTURE_TOLERANCE_MS) {
    return {
      state: FRESHNESS.UNKNOWN,
      ageSeconds: 0,
      receivedAt: record.received_at,
      deviceTimestamp,
      deviceTimestampValid,
      reference: 'historian',
      reason: 'reloj_adelantado',
      label: 'Frescura desconocida (reloj adelantado)',
    };
  }

  const ageSeconds = Math.max(0, Math.floor(ageMs / 1000));
  const state = ageMs <= staleAfterMs ? FRESHNESS.FRESH : FRESHNESS.STALE;
  return {
    state,
    ageSeconds,
    receivedAt: record.received_at,
    deviceTimestamp,
    deviceTimestampValid,
    reference: 'historian',
    reason: null,
    label: state === FRESHNESS.FRESH ? `Fresco · hace ${ageSeconds} s` : `Obsoleto · hace ${ageSeconds} s`,
  };
}

function inferredSensors(pistons) {
  const complete = TAGS.every((tag) => pistons[tag] !== POSE.UNKNOWN);
  return {
    kind: 'inferred',
    complete,
    label: complete ? 'Inferido de los tags' : 'Inferido parcial · faltan tags',
  };
}

function statusLabel({ mode, availability, freshness, status }) {
  if (mode === 'manual') return 'PRUEBA MANUAL';
  if (mode === 'simulation') return 'SIMULACIÓN';
  if (mode === 'replay') return 'REPRODUCCIÓN';
  if (mode === 'loading') return 'CARGANDO';
  if (mode === 'waiting') return 'ESPERANDO LECTURA';
  if (mode === 'offline') {
    return availability === AVAILABILITY.LAST_KNOWN ? 'DESCONECTADO · ÚLTIMA LECTURA' : 'DESCONECTADO';
  }
  if (availability === AVAILABILITY.UNAVAILABLE) return 'SIN LECTURA';
  if (freshness.state === FRESHNESS.STALE) return 'DATO OBSOLETO';
  if (freshness.state === FRESHNESS.UNKNOWN) return 'FRESCURA DESCONOCIDA';
  if (status === 'SIN_DATOS_NUEVOS') return 'SIN DATOS NUEVOS';
  return 'EN LÍNEA';
}

function makeLabels({ mode, availability, provenance, freshness, status }) {
  return {
    mode: MODE_LABELS[mode] || mode,
    availability: AVAILABILITY_LABELS[availability] || availability,
    provenance: PROVENANCE_LABELS[provenance] || provenance,
    freshness: freshness.label,
    status: statusLabel({ mode, availability, freshness, status }),
  };
}

/**
 * Build the small, view-agnostic model consumed by both the SVG and the 3D
 * view. It never invents a reading: no record means unknown pose and no
 * identity/source/sequence placeholders.
 */
export function buildTwinView({
  telemetry = null,
  status = 'CARGANDO',
  simulation = false,
  replay = false,
  now = Date.now(),
  activeRunId = '',
  staleAfterMs = DEFAULT_STALE_AFTER_MS,
} = {}) {
  const hasRecord = Boolean(telemetry && typeof telemetry === 'object');
  const identity = hasRecord
    ? {
        id: Number.isSafeInteger(telemetry.id) ? telemetry.id : null,
        runId: telemetry.run_id ?? null,
        source: telemetry.source ?? null,
        seq: telemetry.seq ?? null,
        activeRunId: activeRunId || null,
        matchesActiveRun: !activeRunId || telemetry.run_id === activeRunId,
      }
    : null;

  const mismatched = Boolean(identity && !identity.matchesActiveRun);
  const recordedPistons = hasRecord && !mismatched
    ? Object.fromEntries(TAGS.map((tag) => [tag, poseOf(telemetry.variables?.[tag])]))
    : unknownPistons();

  const freshness = freshnessFor(telemetry, { now, simulation, replay, staleAfterMs });
  const warnings = [];
  let mode;
  let availability;
  let provenance;

  if (simulation || replay) {
    mode = replay ? 'replay' : 'simulation';
    provenance = replay ? PROVENANCE.REPLAY : PROVENANCE.FIXTURE;
    if (!hasRecord) {
      availability = AVAILABILITY.WAITING;
      warnings.push(replay ? 'Reproducción sin registros todavía.' : 'Simulación sin registros todavía.');
    } else if (mismatched) {
      availability = AVAILABILITY.UNAVAILABLE;
      warnings.push('La lectura del fixture no pertenece a la corrida activa.');
    } else {
      availability = AVAILABILITY.SIMULATED;
      warnings.push(
        replay
          ? 'Reproducción local de fixture; no es telemetría en vivo.'
          : 'Datos simulados de fixture; no provienen del PLC.',
      );
    }
  } else if (!hasRecord) {
    provenance = PROVENANCE.NONE;
    if (status === 'CARGANDO') {
      mode = 'loading';
      availability = AVAILABILITY.LOADING;
    } else if (status === 'INTERRUMPIDA') {
      mode = 'offline';
      availability = AVAILABILITY.UNAVAILABLE;
      warnings.push('Consulta interrumpida sin lectura previa.');
    } else {
      mode = 'waiting';
      availability = AVAILABILITY.WAITING;
    }
  } else if (mismatched) {
    mode = status === 'INTERRUMPIDA' ? 'offline' : 'live';
    availability = AVAILABILITY.UNAVAILABLE;
    provenance = PROVENANCE.HISTORIAN;
    warnings.push('La lectura recibida no pertenece a la corrida activa; no se representa su posición.');
  } else if (status === 'INTERRUMPIDA') {
    mode = 'offline';
    availability = AVAILABILITY.LAST_KNOWN;
    provenance = PROVENANCE.HISTORIAN;
    warnings.push('Consulta interrumpida; se conserva la última lectura válida y su frescura.');
  } else {
    mode = 'live';
    availability = AVAILABILITY.AVAILABLE;
    provenance = PROVENANCE.HISTORIAN;
    if (freshness.state === FRESHNESS.STALE) {
      warnings.push('Dato obsoleto; la frescura se calcula con received_at del Historian.');
    } else if (freshness.state === FRESHNESS.UNKNOWN) {
      warnings.push('Sin received_at válido; no se puede afirmar la frescura.');
    }
  }

  const pistons = availability === AVAILABILITY.UNAVAILABLE ? unknownPistons() : recordedPistons;
  const allUnknown = TAGS.every((tag) => pistons[tag] === POSE.UNKNOWN);
  const sensors = allUnknown ? { kind: 'unknown', complete: false, label: 'Sin lectura' } : inferredSensors(pistons);

  return {
    mode,
    availability,
    provenance,
    identity,
    freshness,
    pistons,
    sensors,
    warnings,
    labels: makeLabels({ mode, availability, provenance, freshness, status }),
  };
}

/**
 * Apply the local manual test on top of the latest base view. It only changes
 * presentation: identity and freshness become manual/not-applicable, and the
 * base view is untouched so exiting restores the latest available reading.
 */
export function applyManualView(base, manualVariables = {}) {
  const pistons = Object.fromEntries(TAGS.map((tag) => [tag, poseOf(manualVariables[tag])]));
  return {
    ...base,
    mode: 'manual',
    availability: AVAILABILITY.SIMULATED,
    provenance: PROVENANCE.MANUAL,
    identity: null,
    freshness: {
      state: FRESHNESS.NOT_APPLICABLE,
      ageSeconds: null,
      receivedAt: null,
      deviceTimestamp: null,
      deviceTimestampValid: false,
      reference: 'none',
      reason: 'manual',
      label: 'No aplica (prueba manual)',
    },
    pistons,
    sensors: { kind: 'inferred', complete: true, label: 'Inferido de la prueba manual' },
    warnings: ['Prueba manual: solo presentación; no es telemetría.'],
    labels: {
      ...base.labels,
      mode: MODE_LABELS.manual,
      availability: AVAILABILITY_LABELS[AVAILABILITY.SIMULATED],
      provenance: PROVENANCE_LABELS[PROVENANCE.MANUAL],
      freshness: 'No aplica (prueba manual)',
      status: 'PRUEBA MANUAL',
    },
  };
}

export function manualVariablesFrom(view) {
  return Object.fromEntries(TAGS.map((tag) => [tag, view?.pistons?.[tag] === POSE.EXTENDED]));
}
