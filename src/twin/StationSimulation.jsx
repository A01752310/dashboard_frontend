import React, {Suspense, useCallback, useEffect, useReducer, useRef, useState} from 'react';
import {initialCycle, stationReducer, stationFrame} from './stationCycle.js';
import './station.css';

const Station3D = React.lazy(() => import('./Station3D.jsx'));

const MAX_DELTA_MS = 50;

const PHASE_LABELS = {
  idle: 'En espera',
  placing: 'Colocación',
  stamping: 'Estampado',
  marking: 'Marcado',
  complete: 'Completada'
};

const STATUS_LABELS = {
  idle: 'En espera',
  running: 'En marcha',
  paused: 'Pausada',
  complete: 'Completada',
  failed: 'No disponible'
};

class SceneErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = {failed: false};
  }

  static getDerivedStateFromError() {
    return {failed: true};
  }

  componentDidCatch() {
    if (this.props.onError) this.props.onError();
  }

  render() {
    if (this.state.failed) return <UnavailableScene />;
    return this.props.children;
  }
}

function UnavailableScene() {
  return <div className="station-stage__error" role="alert" data-testid="station-unavailable">
    <strong>Simulación 3D no disponible</strong>
    <p>No se pudo iniciar la escena local o se perdió su contexto gráfico.</p>
  </div>;
}

export default function StationSimulation({ dashboardHref }) {
  const [state, dispatch] = useReducer(stationReducer, null, () => initialCycle());
  const [sceneReady, setSceneReady] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const viewportRef = useRef(null);
  const lastTimestamp = useRef(null);
  const frameRequest = useRef(0);
  const frame = stationFrame(state);
  const running = state.status === 'running';

  const handleReady = useCallback(() => {
    setSceneReady(true);
  }, []);

  const handleError = useCallback(() => {
    setSceneReady(false);
    setUnavailable(true);
    dispatch({type: 'fail'});
  }, []);

  useEffect(() => {
    if (!running || unavailable) return undefined;

    let cancelled = false;
    const tick = timestamp => {
      if (cancelled) return;
      const previous = lastTimestamp.current;
      lastTimestamp.current = timestamp;
      const deltaMs = previous === null ? 0 : Math.min(Math.max(timestamp - previous, 0), MAX_DELTA_MS);
      if (deltaMs > 0) dispatch({type: 'advance', deltaMs});
      frameRequest.current = requestAnimationFrame(tick);
    };

    frameRequest.current = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      lastTimestamp.current = null;
      if (frameRequest.current) cancelAnimationFrame(frameRequest.current);
      frameRequest.current = 0;
    };
  }, [running, unavailable]);

  useEffect(() => {
    if (!sceneReady || unavailable || !viewportRef.current) return undefined;
    const canvas = viewportRef.current.querySelector('canvas');
    if (!canvas) return undefined;
    const handleContextLost = event => {
      event.preventDefault();
      handleError();
    };
    canvas.addEventListener('webglcontextlost', handleContextLost);
    return () => canvas.removeEventListener('webglcontextlost', handleContextLost);
  }, [sceneReady, unavailable, handleError]);

  const canStart = sceneReady && !unavailable && state.status !== 'running' && state.status !== 'paused' && state.status !== 'failed';
  const canPause = sceneReady && !unavailable && state.status === 'running';
  const canResume = sceneReady && !unavailable && state.status === 'paused';
  const canReset = !unavailable && state.status !== 'idle' && state.status !== 'failed';

  const start = () => {
    if (!canStart) return;
    dispatch({type: 'start'});
  };
  const pause = () => {
    if (!canPause) return;
    dispatch({type: 'pause'});
  };
  const resume = () => {
    if (!canResume) return;
    dispatch({type: 'resume'});
  };
  const reset = () => {
    if (!canReset) return;
    dispatch({type: 'reset'});
  };

  let hint = 'Preparando la escena 3D…';
  if (unavailable) hint = 'La escena local se detuvo. Recarga la página para volver a intentarlo.';
  else if (sceneReady && state.status === 'idle') hint = 'Puesto listo. Inicia un ciclo para fabricar una pieza local.';
  else if (state.status === 'running') hint = 'Ciclo en curso. La animación avanza con el reloj del navegador.';
  else if (state.status === 'paused') hint = 'Ciclo pausado. Al continuar no se recupera el tiempo detenido.';
  else if (state.status === 'complete') hint = 'Ciclo completado. La pieza anterior permanece visible.';

  return <main id="gemelo" className="station-sim" data-testid="station-sim">
    <header className="station-sim__desk" data-testid="station-desk-header">
      <div className="station-sim__titles">
        <p className="station-sim__eyebrow">Mesa de trabajo local</p>
        <h1>Estación 3D</h1>
        <p className="station-sim__subtitle">Gemelo digital de la célula de fabricación. Escena local, sin conexión con la planta.</p>
      </div>
      <div className="station-sim__actions">
        <span className="station-sim__badge" data-testid="sim-local-badge">Simulación local</span>
        <a href={dashboardHref} className="station-button station-button--quiet" data-testid="station-back">Volver al gemelo</a>
      </div>
    </header>

    <div className="station-sim__layout">
      <section className="station-stage" aria-labelledby="station-stage-title">
        <div className="station-stage__heading">
          <h2 id="station-stage-title">Escena de la estación</h2>
          <span className={`station-stage__state ${sceneReady && !unavailable ? 'is-ready' : ''}`}>
            {sceneReady && !unavailable ? '3D listo' : 'Preparando 3D'}
          </span>
        </div>
        <div className="station-stage__viewport" ref={viewportRef}>
          {unavailable ? <UnavailableScene /> : <SceneErrorBoundary onError={handleError}>
            <Suspense fallback={<div className="station-stage__loading" role="status">Preparando escena 3D…</div>}>
              <Station3D frame={frame} onReady={handleReady} onError={handleError} />
            </Suspense>
          </SceneErrorBoundary>}
        </div>
      </section>

      <aside className="station-panel" aria-labelledby="station-panel-title">
        <div className="station-panel__heading">
          <p className="station-sim__eyebrow">Control local</p>
          <h2 id="station-panel-title">Ciclo de fabricación</h2>
        </div>

        <dl className="station-metrics">
          <div>
            <dt>Estado</dt>
            <dd data-testid="station-status">{STATUS_LABELS[state.status] || STATUS_LABELS.idle}</dd>
          </div>
          <div>
            <dt>Fase</dt>
            <dd data-testid="station-phase">{PHASE_LABELS[frame.phase] || PHASE_LABELS.idle}</dd>
          </div>
          <div>
            <dt>Completadas</dt>
            <dd data-testid="station-completed">{state.completed}</dd>
          </div>
          <div>
            <dt>Sello</dt>
            <dd data-testid="station-seal">{frame.sealed ? 'Sí' : 'No'}</dd>
          </div>
          <div className="station-metrics__wide">
            <dt>Identificador</dt>
            <dd data-testid="station-serial">{frame.serial ?? '—'}</dd>
          </div>
        </dl>

        <p className="station-panel__hint" role="status" aria-live="polite">{hint}</p>

        <div className="station-controls" aria-label="Controles del ciclo">
          <button type="button" className="station-button station-button--primary" data-testid="station-start" onClick={start} disabled={!canStart}>
            Iniciar ciclo
          </button>
          <button type="button" className="station-button" data-testid="station-pause" onClick={pause} disabled={!canPause}>
            Pausar
          </button>
          <button type="button" className="station-button" data-testid="station-resume" onClick={resume} disabled={!canResume}>
            Continuar
          </button>
          <button type="button" className="station-button station-button--quiet" data-testid="station-reset" onClick={reset} disabled={!canReset}>
            Reiniciar
          </button>
        </div>
      </aside>
    </div>
  </main>;
}
