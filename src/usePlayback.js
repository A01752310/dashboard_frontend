import { useEffect, useRef, useState } from 'react';
import {
  MAX_LAG_RESET_MS,
  advancePlayhead,
  eventClock,
  indexAtOrBefore,
  medianInterval,
  motionMsFor,
  playbackRate,
} from './twin/playback.js';

const IDLE = { record: null, rate: 0, lagMs: 0, intervalMs: null, motionMs: 550 };

/**
 * Reproduce las lecturas a la velocidad real de la base de datos.
 *
 * - Se engancha a la lectura más reciente al cargar y cuando la corrida cambia.
 * - Avanza a 1× por `requestAnimationFrame`, mostrando cada transición en el
 *   momento que le corresponde; si se atrasa más de CATCH_UP_AFTER_MS acelera.
 * - Si no llegan datos, se detiene en la última lectura conocida.
 */
export function usePlayback(rows, { enabled = true } = {}) {
  const [state, setState] = useState(IDLE);
  const rowsRef = useRef([]);
  const playheadRef = useRef(null);
  const currentRef = useRef(null);
  const intervalRef = useRef(null);
  const lastFrameRef = useRef(0);
  const rafRef = useRef(0);

  useEffect(() => {
    rowsRef.current = Array.isArray(rows) ? rows : [];
    if (!enabled) {
      playheadRef.current = null;
      currentRef.current = null;
      lastFrameRef.current = 0;
      setState(IDLE);
      return;
    }
    const ordered = rowsRef.current;
    if (ordered.length === 0) {
      if (currentRef.current !== null) {
        currentRef.current = null;
        setState(IDLE);
      }
      return;
    }

    intervalRef.current = medianInterval(ordered);
    const newest = eventClock(ordered[ordered.length - 1]);
    if (newest === null) return;

    const playhead = playheadRef.current;
    // Primera lectura, cambio de corrida hacia atrás o atasco prolongado:
    // se engancha a lo más reciente en vez de reproducir minutos de historial.
    if (playhead === null || newest < playhead || newest - playhead > MAX_LAG_RESET_MS) {
      playheadRef.current = newest;
      lastFrameRef.current = 0;
      const record = ordered[ordered.length - 1];
      if (record !== currentRef.current) {
        currentRef.current = record;
        setState({
          record,
          rate: 0,
          lagMs: 0,
          intervalMs: intervalRef.current,
          motionMs: motionMsFor(intervalRef.current),
        });
      }
    }
  }, [rows, enabled]);

  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;

    function frame(now) {
      if (!alive) return;
      const ordered = rowsRef.current;
      const newest = ordered.length ? eventClock(ordered[ordered.length - 1]) : null;
      const playhead = playheadRef.current;

      if (newest !== null && playhead !== null) {
        const elapsed = lastFrameRef.current ? Math.max(0, now - lastFrameRef.current) : 0;
        lastFrameRef.current = now;
        const next = advancePlayhead(playhead, newest, Math.min(elapsed, 250));
        playheadRef.current = next;

        const index = indexAtOrBefore(ordered, next);
        const record = index >= 0 ? ordered[index] : null;
        if (record && record !== currentRef.current) {
          currentRef.current = record;
          setState({
            record,
            rate: playbackRate(newest - next),
            lagMs: Math.max(0, newest - next),
            intervalMs: intervalRef.current,
            motionMs: motionMsFor(intervalRef.current),
          });
        }
      } else {
        lastFrameRef.current = 0;
      }

      rafRef.current = requestAnimationFrame(frame);
    }

    rafRef.current = requestAnimationFrame(frame);
    return () => {
      alive = false;
      cancelAnimationFrame(rafRef.current);
      lastFrameRef.current = 0;
    };
  }, [enabled]);

  return state;
}
