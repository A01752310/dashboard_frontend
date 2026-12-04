import { date } from '../core.js';

/**
 * Reloj de reproducción del gemelo.
 *
 * El PLC entrega ~7–13 lecturas por segundo, pero el gemelo solo puede pintar
 * un estado por render. En lugar de muestrear a 1 Hz (y perder la mayoría de
 * los cambios), se reproduce la línea de tiempo real de las lecturas: el
 * cabezal avanza a velocidad 1× y, si se acumula retraso, acelera de forma
 * acotada hasta alcanzar la lectura más reciente.
 *
 * La referencia temporal es `received_at` (llegada al puente) porque el
 * `timestamp` del PLC solo tiene resolución de un segundo y no refleja el
 * ritmo real de las muestras.
 */

export const CATCH_UP_AFTER_MS = 1200;
export const MAX_PLAYBACK_SPEED = 3;
export const MAX_LAG_RESET_MS = 5000;

export function eventClock(record) {
  const received = date(record?.received_at);
  if (received !== null) return received;
  return date(record?.timestamp);
}

/**
 * Índice de la última lectura cuyo reloj es <= stamp.
 * `rows` debe estar ordenado por el mismo reloj (lo garantiza `merge`).
 * Devuelve -1 si ninguna lectura es anterior al instante pedido.
 */
export function indexAtOrBefore(rows, stamp) {
  if (!Array.isArray(rows) || rows.length === 0 || !Number.isFinite(stamp)) return -1;
  let low = 0;
  let high = rows.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const value = eventClock(rows[mid]);
    const clock = value === null ? -Infinity : value;
    if (clock <= stamp) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}

/**
 * Intervalo típico entre lecturas consecutivas, en milisegundos.
 * Ignora duplicados (delta 0) y devuelve null si no hay dos lecturas válidas.
 */
export function medianInterval(rows) {
  if (!Array.isArray(rows) || rows.length < 2) return null;
  const stamps = [];
  for (const record of rows) {
    const stamp = eventClock(record);
    if (stamp !== null) stamps.push(stamp);
  }
  if (stamps.length < 2) return null;
  const deltas = [];
  for (let index = 1; index < stamps.length; index += 1) {
    const delta = stamps[index] - stamps[index - 1];
    if (delta > 0) deltas.push(delta);
  }
  if (deltas.length === 0) return null;
  deltas.sort((a, b) => a - b);
  return deltas[Math.floor(deltas.length / 2)];
}

/**
 * Duración de la transición visual. Debe ser menor que el intervalo entre
 * lecturas para que el movimiento siga el ritmo real en lugar de emborronarse.
 */
export function motionMsFor(intervalMs) {
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) return 550;
  return Math.max(60, Math.min(550, Math.round(intervalMs * 0.85)));
}

/**
 * Velocidad del cabezal: 1× mientras el retraso es tolerable; por encima del
 * umbral acelera proporcionalmente, con techo para no saltarse transiciones.
 */
export function playbackRate(lagMs, { catchUpAfterMs = CATCH_UP_AFTER_MS, maxSpeed = MAX_PLAYBACK_SPEED } = {}) {
  if (!Number.isFinite(lagMs) || lagMs <= 0) return 0;
  if (lagMs <= catchUpAfterMs) return 1;
  return Math.min(maxSpeed, 1 + (lagMs - catchUpAfterMs) / catchUpAfterMs);
}

/** Avanza el cabezal dtMs de tiempo real sin pasarse de la lectura más nueva. */
export function advancePlayhead(playhead, newest, dtMs, options) {
  if (!Number.isFinite(playhead) || !Number.isFinite(newest)) return playhead;
  if (newest <= playhead) return playhead;
  const step = Math.max(0, Number.isFinite(dtMs) ? dtMs : 0) * playbackRate(newest - playhead, options);
  return Math.min(newest, playhead + step);
}
