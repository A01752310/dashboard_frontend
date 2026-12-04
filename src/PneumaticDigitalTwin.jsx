import React, { Suspense, lazy, useEffect, useState } from 'react';
import { TAGS } from './core.js';
import {
  POSE,
  FRESHNESS,
  AVAILABILITY,
  buildTwinView,
  applyManualView,
  manualVariablesFrom,
} from './twin/model.js';
import {
  EQUIPMENT,
  EVIDENCE,
  EVIDENCE_LABELS,
  EVIDENCE_SHORT,
  EVIDENCE_TONE,
  STEPS,
  equipmentById,
  isLastStep,
  linkById,
  linksForEquipment,
  nextStepIndex,
  ROUTE_META,
  ROUTE_LEGEND,
  routeStatusForView,
} from './twin/route.js';
import Route2D from './twin/Route2D.jsx';

const Cell3D = lazy(() => import('./twin/Cell3D.jsx'));
const Route3D = lazy(() => import('./twin/Route3D.jsx'));

class Cell3DBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    this.props.onError?.(error?.message || 'falló la carga de la vista 3D');
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function describe3DFailure(reason) {
  const text = String(reason || '');
  if (/Failed to fetch dynamically imported module|dynamically imported module/i.test(text)) {
    return 'no se pudo cargar el módulo 3D';
  }
  if (/contexto WebGL/i.test(text)) return 'se perdió el contexto WebGL';
  if (/WebGL/i.test(text)) return 'WebGL no está disponible en este navegador';
  return 'error al iniciar la vista 3D';
}

const TONES = {
  green: { background: 'rgba(16, 185, 129, 0.15)', color: '#34d399', borderColor: '#059669', dot: '#10b981' },
  blue: { background: 'rgba(56, 189, 248, 0.15)', color: '#7dd3fc', borderColor: '#0284c7', dot: '#38bdf8' },
  amber: { background: 'rgba(245, 158, 11, 0.15)', color: '#fbbf24', borderColor: '#d97706', dot: '#f59e0b' },
  purple: { background: 'rgba(167, 139, 250, 0.15)', color: '#c4b5fd', borderColor: '#7c3aed', dot: '#a78bfa' },
  red: { background: 'rgba(239, 68, 68, 0.15)', color: '#f87171', borderColor: '#dc2626', dot: '#ef4444' },
  gray: { background: 'rgba(100, 116, 139, 0.15)', color: '#94a3b8', borderColor: '#475569', dot: '#64748b' },
};

function toneFor(view) {
  if (view.mode === 'manual') return 'amber';
  if (view.mode === 'simulation') return 'blue';
  if (view.mode === 'replay') return 'purple';
  if (view.mode === 'offline') return 'red';
  if (view.mode === 'loading' || view.mode === 'waiting') return 'gray';
  if (view.availability === AVAILABILITY.UNAVAILABLE) return 'red';
  if (view.freshness.state === FRESHNESS.STALE) return 'amber';
  if (view.freshness.state === FRESHNESS.UNKNOWN) return 'amber';
  return 'green';
}

function formatTime(value) {
  if (!value) return 'Sin lectura';
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return `${value} (inválida)`;
  return new Date(parsed).toISOString().replace('T', ' ').slice(0, 19) + 'Z';
}

function poseLabel(pose) {
  if (pose === POSE.EXTENDED) return 'EXTENDIDO';
  if (pose === POSE.RETRACTED) return 'RETRAÍDO';
  return 'SIN LECTURA';
}

function sensorOn(pose, position) {
  if (pose === POSE.EXTENDED) return position === 'extended';
  if (pose === POSE.RETRACTED) return position === 'retracted';
  return false;
}

function sensorColor(pose, position) {
  if (pose === POSE.UNKNOWN) return '#334155';
  return sensorOn(pose, position) ? '#10b981' : '#334155';
}

function sensorTextColor(pose, position) {
  if (pose === POSE.UNKNOWN) return '#64748b';
  return sensorOn(pose, position) ? '#34d399' : '#64748b';
}

function hoseProps(pose) {
  if (pose === POSE.EXTENDED) return { stroke: '#38bdf8', strokeDasharray: '6 3' };
  if (pose === POSE.RETRACTED) return { stroke: '#334155', strokeDasharray: 'none' };
  return { stroke: '#475569', strokeDasharray: '3 4' };
}

function rodProps(pose) {
  if (pose === POSE.UNKNOWN) {
    return { opacity: 0.35, strokeDasharray: '5 4', stroke: '#64748b' };
  }
  return { opacity: 1, strokeDasharray: 'none', stroke: '#475569' };
}

function EmptyOverlay({ view }) {
  if (![AVAILABILITY.LOADING, AVAILABILITY.WAITING, AVAILABILITY.UNAVAILABLE].includes(view.availability)) return null;
  const title = view.availability === AVAILABILITY.UNAVAILABLE
    ? 'SIN LECTURA VÁLIDA'
    : view.mode === 'loading' ? 'CARGANDO' : view.mode === 'offline' ? 'SIN LECTURA VÁLIDA' : 'ESPERANDO LECTURA';
  const detail = view.mode === 'loading'
    ? 'Consultando la primera muestra del Historian…'
    : view.mode === 'offline'
      ? 'La consulta se interrumpió y no hay una lectura previa que representar.'
      : 'La celda no tiene una lectura para mostrar; no se inventa una posición.';
  return (
    <g aria-hidden="true">
      <rect x="12" y="12" width="796" height="316" rx="8" fill="#0f172a" opacity="0.78" />
      <rect x="210" y="126" width="400" height="88" rx="8" fill="#111c31" stroke="#334155" strokeDasharray="6 4" />
      <text x="410" y="157" textAnchor="middle" fill="#cbd5e1" fontSize="15" fontWeight="700" fontFamily="monospace">
        {title}
      </text>
      <text x="410" y="181" textAnchor="middle" fill="#94a3b8" fontSize="11" fontFamily="monospace">
        {detail}
      </text>
      <text x="410" y="200" textAnchor="middle" fill="#64748b" fontSize="10" fontFamily="monospace">
        No hay identidad, secuencia ni frescura que declarar.
      </text>
    </g>
  );
}

function EvidenceBadge({ evidence, short = false }) {
  const tone = EVIDENCE_TONE[evidence] || '#94a3b8';
  return (
    <span
      style={{ ...styles.evidenceBadge, borderColor: `${tone}88`, color: tone, background: `${tone}14` }}
      title={EVIDENCE_LABELS[evidence] || evidence}
    >
      <span style={{ ...styles.evidenceDot, backgroundColor: tone }} />
      {short ? EVIDENCE_SHORT[evidence] || evidence : EVIDENCE_LABELS[evidence] || evidence}
    </span>
  );
}

function RouteEquipmentPanel({ equipment, onClose }) {
  if (!equipment) return null;
  const links = linksForEquipment(equipment.id);
  return (
    <aside style={styles.equipmentPanel} data-testid="route-equipment-panel" aria-live="polite">
      <div style={styles.equipmentPanelTop}>
        <div>
          <span style={styles.equipmentKicker}>INSPECCIÓN DE EQUIPO</span>
          <h4 style={styles.equipmentTitle}>{equipment.name}</h4>
          <p style={styles.equipmentRole}>{equipment.role}</p>
        </div>
        <button type="button" onClick={onClose} style={styles.closeButton} aria-label="Cerrar inspección de equipo">
          ×
        </button>
      </div>
      <div style={styles.equipmentMeta}>
        <EvidenceBadge evidence={equipment.evidence} />
        <span style={styles.equipmentSource}>{equipment.source}</span>
      </div>
      <p style={styles.equipmentDetail}>{equipment.detail}</p>
      <div style={styles.equipmentSection}>
        <span style={styles.equipmentSectionTitle}>Interfaces representadas</span>
        <div style={styles.portList}>
          {equipment.ports.length === 0 ? (
            <span style={styles.equipmentMuted}>Servicio lógico · sin puerto físico asignado en la demo.</span>
          ) : (
            equipment.ports.map((port) => (
              <span key={port.id} style={styles.portChip} title={EVIDENCE_LABELS[port.evidence]}>
                <span style={{ ...styles.portDot, backgroundColor: EVIDENCE_TONE[port.evidence] || '#94a3b8' }} />
                {port.label} · {port.transport}
              </span>
            ))
          )}
        </div>
      </div>
      <div style={styles.equipmentSection}>
        <span style={styles.equipmentSectionTitle}>Enlaces conectados</span>
        <div style={styles.equipmentLinks}>
          {links.map((link) => {
            const otherId = link.from.equipmentId === equipment.id ? link.to.equipmentId : link.from.equipmentId;
            const other = equipmentById(otherId);
            return (
              <div key={link.id} style={styles.equipmentLinkRow}>
                <span style={{ ...styles.linkTypeDot, backgroundColor: link.type === 'logical' ? '#a78bfa' : link.portPending ? '#f59e0b' : '#64748b' }} />
                <span style={styles.equipmentLinkText}>
                  <strong>{other?.label || otherId}</strong> · {link.transport}
                </span>
                <EvidenceBadge evidence={link.evidence} short />
              </div>
            );
          })}
        </div>
      </div>
      <div style={styles.equipmentFacts}>
        {equipment.facts.map((fact) => <span key={fact}>· {fact}</span>)}
      </div>
    </aside>
  );
}

function RouteControls({
  stepIndex,
  playing,
  focus,
  onFocus,
  onPlay,
  onNext,
  onReset,
  onOverview,
  onSelectEquipment,
}) {
  const current = STEPS[stepIndex] || STEPS[0];
  const focusOptions = [
    { id: 'all', label: 'General' },
    { id: 'ot', label: 'OT' },
    { id: 'idmz', label: 'IDMZ' },
    { id: 'it', label: 'IT' },
    { id: 'cloud', label: 'Cloud' },
  ];
  return (
    <div style={styles.routeControls} data-testid="route-controls">
      <div style={styles.routeControlsTop}>
        <div style={styles.routeStepHeading}>
          <span style={styles.routeKicker}>SEGUIR UN DATO</span>
          <strong style={styles.routeStepTitle}>{current.title}</strong>
          <span style={styles.routeStepCount}>Paso {stepIndex + 1} / {STEPS.length}</span>
          <EvidenceBadge evidence={current.evidence} short />
        </div>
        <div style={styles.routeButtons}>
          <button type="button" onClick={onPlay} style={{ ...styles.routeButton, ...(playing ? styles.routeButtonActive : {}) }} data-testid="route-play">
            {playing ? 'Pausar' : 'Reproducir'}
          </button>
          <button type="button" onClick={onNext} style={styles.routeButton} disabled={isLastStep(stepIndex)} data-testid="route-next">
            Siguiente
          </button>
          <button type="button" onClick={onReset} style={styles.routeButton} data-testid="route-reset">
            Reiniciar
          </button>
          <button type="button" onClick={onOverview} style={styles.routeButtonPrimary} data-testid="route-overview">
            Vista general
          </button>
        </div>
      </div>
      <p style={styles.routeAction}>{current.action}</p>
      <p style={styles.routeDetail}>{current.detail}</p>
      <div style={styles.routeToolRow}>
        <span style={styles.routeToolLabel}>Enfoque</span>
        {focusOptions.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={focus === option.id}
            onClick={() => onFocus?.(option.id)}
            style={{ ...styles.routeFocusButton, ...(focus === option.id ? styles.routeFocusButtonActive : {}) }}
            data-testid={`route-focus-${option.id}`}
          >
            {option.label}
          </button>
        ))}
        <span style={styles.routeToolHint}>El enfoque no cambia el paso activo.</span>
      </div>
      <div style={styles.routeStepRail} role="group" aria-label="Saltos del recorrido">
        {STEPS.map((step, index) => {
          const equipment = equipmentById(step.equipmentId);
          return (
            <button
              key={step.id}
              type="button"
              title={`${step.title} · ${equipment?.label || step.equipmentId}`}
              aria-label={`Ir al paso ${index + 1}: ${step.title}`}
              aria-pressed={index === stepIndex}
              onClick={() => onSelectEquipment(step.equipmentId, index)}
              style={{
                ...styles.routeStepDot,
                backgroundColor: index === stepIndex ? '#38bdf8' : index < stepIndex ? '#0e7490' : '#1e293b',
                borderColor: index === stepIndex ? '#7dd3fc' : '#334155',
              }}
            />
          );
        })}
      </div>
    </div>
  );
}
export default function PneumaticDigitalTwin({ view, motionMs = 550, playback = null }) {
  const base = view || buildTwinView();
  const motion = Math.max(60, Math.min(550, Number.isFinite(motionMs) ? motionMs : 550));
  const [manual, setManual] = useState(false);
  const [viewMode, setViewMode] = useState('2d');
  const [fallback3D, setFallback3D] = useState(null);
  const [routeFallback, setRouteFallback] = useState(null);
  const [routeStep, setRouteStep] = useState(0);
  const [routePlaying, setRoutePlaying] = useState(false);
  const [routeSelected, setRouteSelected] = useState(null);
  const [routeFocus, setRouteFocus] = useState('all');
  const [manualVars, setManualVars] = useState({
    piston1_act: false,
    piston2_act: false,
    piston3_act: false,
  });

  useEffect(() => {
    if (viewMode !== 'route' || !routePlaying) return undefined;
    if (isLastStep(routeStep)) {
      setRoutePlaying(false);
      return undefined;
    }
    const timer = setTimeout(() => {
      setRouteStep((current) => nextStepIndex(current));
    }, 1800);
    return () => clearTimeout(timer);
  }, [viewMode, routePlaying, routeStep]);

  const handle3DFailure = React.useCallback((reason) => {
    console.warn('[twin] Vista 3D no disponible:', reason);
    setFallback3D(describe3DFailure(reason));
    setViewMode('2d');
  }, []);

  const handleRouteFailure = React.useCallback((reason) => {
    console.warn('[twin] Recorrido 3D no disponible:', reason);
    setRouteFallback(describe3DFailure(reason));
  }, []);

  const openRoute = () => {
    setFallback3D(null);
    setRouteFallback(null);
    setRoutePlaying(false);
    setRouteStep(0);
    setRouteSelected(null);
    setRouteFocus('all');
    setViewMode('route');
  };

  const closeRoute = () => {
    setRoutePlaying(false);
    setRouteFallback(null);
    setRouteSelected(null);
    setRouteFocus('all');
    setViewMode('2d');
  };

  const selectRouteStep = (equipmentId, stepIndex) => {
    setRouteStep(Math.max(0, Math.min(stepIndex, STEPS.length - 1)));
    setRouteSelected(equipmentId || null);
    setRoutePlaying(false);
  };

  const selectRouteEquipment = (equipmentId) => {
    setRouteSelected((current) => (current === equipmentId ? null : equipmentId));
  };

  const display = manual ? applyManualView(base, manualVars) : base;
  const routeStatus = routeStatusForView(display);
  const selectedEquipment = routeSelected ? equipmentById(routeSelected) : null;
  const activeRouteStep = STEPS[routeStep] || STEPS[0];
  const activeRouteLink = activeRouteStep?.linkId ? linkById(activeRouteStep.linkId) : null;
  const tone = TONES[toneFor(display)];
  const identity = display.identity;
  const identityText = manual
    ? 'Manual (sin lectura)'
    : identity
      ? `${identity.runId ?? 'Sin run'} · ${identity.source ?? 'Sin source'} · Seq ${identity.seq ?? '—'}`
      : 'Sin lectura';
  const metaSource = manual ? 'Manual' : identity?.source ?? 'Sin lectura';
  const metaRun = manual ? '—' : identity?.runId ?? 'Sin lectura';
  const metaSeq = manual ? '—' : identity ? `#${identity.seq}` : 'Sin lectura';

  function enterManual() {
    setManualVars(manualVariablesFrom(base));
    setManual(true);
  }

  function exitManual() {
    setManual(false);
  }

  function toggleManual(tag) {
    setManualVars((previous) => ({ ...previous, [tag]: !previous[tag] }));
  }

  const transitionStyle = {
    transition: `transform ${motion}ms cubic-bezier(0.4, 0, 0.2, 1), fill ${Math.round(motion * 0.6)}ms ease, stroke ${Math.round(motion * 0.6)}ms ease, opacity ${Math.round(motion * 0.6)}ms ease`,
  };

  const p1 = display.pistons.piston1_act;
  const p2 = display.pistons.piston2_act;
  const p3 = display.pistons.piston3_act;
  const h1 = hoseProps(p1);
  const h2 = hoseProps(p2);
  const h3 = hoseProps(p3);
  const rod1 = rodProps(p1);
  const rod2 = rodProps(p2);
  const rod3 = rodProps(p3);

  return (
    <div
      style={styles.card}
      data-twin-mode={display.mode}
      data-twin-availability={display.availability}
      data-twin-freshness={display.freshness.state}
      data-twin-provenance={display.provenance}
      data-twin-manual={manual ? '1' : '0'}
      data-twin-view={viewMode}
      data-twin-3d-fallback={fallback3D ? '1' : '0'}
    >
      <div style={styles.header}>
        <div>
          <h3 id="twin-title" style={styles.title}>Gemelo Digital — Celda Neumática</h3>
          <div style={styles.metaRow}>
            <span>Origen: <strong>{metaSource}</strong></span>
            <span>Run: <strong>{metaRun}</strong></span>
            <span>Seq: <strong>{metaSeq}</strong></span>
          </div>
        </div>

        <div style={styles.headerActions}>
          <button
            type="button"
            onClick={manual ? exitManual : enterManual}
            aria-pressed={manual}
            style={{
              ...styles.simButton,
              backgroundColor: manual ? '#f59e0b' : '#1e293b',
              color: manual ? '#0f172a' : '#cbd5e1',
            }}
          >
            {manual ? 'Salir de prueba manual' : 'Probar manual'}
          </button>

          <span
            style={{
              ...styles.statusBadge,
              backgroundColor: tone.background,
              color: tone.color,
              borderColor: tone.borderColor,
            }}
            data-testid="twin-status"
          >
            <span style={{ ...styles.statusDot, backgroundColor: tone.dot }} />
            {display.labels.status}
          </span>
        </div>
      </div>

      <div style={styles.viewToolbar} role="group" aria-label="Vista del gemelo">
        <span style={styles.viewLabel}>Vista</span>
        <button
          type="button"
          data-testid="view-2d"
          aria-pressed={viewMode === '2d'}
          onClick={() => setViewMode('2d')}
          style={{ ...styles.viewTab, ...(viewMode === '2d' ? styles.viewTabActive : {}) }}
        >
          2D · Esquema
        </button>
        <button
          type="button"
          data-testid="view-3d"
          aria-pressed={viewMode === '3d'}
          onClick={() => { setFallback3D(null); setViewMode('3d'); }}
          style={{ ...styles.viewTab, ...(viewMode === '3d' ? styles.viewTabActive : {}) }}
        >
          3D · Celda
        </button>
        <button
          type="button"
          data-testid="view-route"
          aria-pressed={viewMode === 'route'}
          onClick={openRoute}
          style={{ ...styles.viewTab, ...(viewMode === 'route' ? styles.viewTabActive : {}) }}
        >
          Recorrido · 3D
        </button>
        <span style={styles.viewHint}>
          {viewMode === 'route' ? 'Mapa funcional · Three.js bajo demanda' : 'La vista 3D carga Three.js solo al abrirla.'}
        </span>
      </div>

      {fallback3D && (
        <div style={styles.fallbackNotice} role="status" data-testid="3d-fallback">
          <strong>Vista 3D no disponible:</strong> {fallback3D}. Se mantiene el esquema SVG; la telemetría y el modo manual siguen activos.
        </div>
      )}

      {manual && (
        <div style={styles.manualBanner} role="status">
          <strong>PRUEBA MANUAL</strong>
          <span>Solo presentación: los controles no escriben al PLC ni cambian la telemetría. Al salir se restaura la última lectura disponible y su frescura.</span>
        </div>
      )}

      <div style={styles.readout} aria-live="polite">
        <div style={styles.readoutItem}><span>Modo</span><strong>{display.labels.mode}</strong></div>
        <div style={styles.readoutItem}><span>Procedencia</span><strong>{display.labels.provenance}</strong></div>
        <div style={styles.readoutItem}><span>Disponibilidad</span><strong>{display.labels.availability}</strong></div>
        <div style={styles.readoutItem}><span>Frescura</span><strong>{display.labels.freshness}</strong></div>
        <div style={styles.readoutItem}><span>Identidad</span><strong>{identityText}</strong></div>
        <div style={styles.readoutItem}><span>Recibido (Historian)</span><strong>{formatTime(display.freshness.receivedAt)}</strong></div>
        {playback?.enabled && (
          <div style={styles.readoutItem} data-testid="twin-playback" title={playback.lagMs > 0 ? `Retraso de reproducción: ${(playback.lagMs / 1000).toFixed(1)} s` : 'Reproducción al día'}>
            <span>Ritmo</span>
            <strong>{playback.evPerSec ? `Tiempo real · ${Math.round(playback.evPerSec)} ev/s` : 'Tiempo real'}</strong>
          </div>
        )}
      </div>

      {viewMode === 'route' && (
        <section
          style={styles.routeShell}
          data-testid="twin-view-route"
          data-twin-route-fallback={routeFallback ? '1' : '0'}
          aria-label="Recorrido físico y lógico de la telemetría IT/OT"
        >
          <div style={styles.routeHeader}>
            <div>
              <span style={styles.routeKicker}>RECORRIDO FÍSICO Y LÓGICO</span>
              <h4 style={styles.routeTitle}>{ROUTE_META.title}</h4>
              <p style={styles.routeScope}>{ROUTE_META.scope}</p>
            </div>
            <div style={styles.routeHeaderBadges}>
              <span style={{ ...styles.routeStatusBadge, color: routeStatus.tone, borderColor: `${routeStatus.tone}66` }}>
                {routeStatus.label}
              </span>
              <span style={styles.routeModelBadge}>Modelo representativo</span>
            </div>
          </div>

          <div style={styles.routeProvenance} data-testid="route-provenance">
            <span><strong>Lectura:</strong> {routeStatus.label}</span>
            {!manual && identity && (
              <>
                <span><strong>Run:</strong> {identity.runId ?? 'Sin run'}</span>
                <span><strong>Source:</strong> {identity.source ?? 'Sin source'}</span>
                <span><strong>Seq:</strong> {identity.seq ?? '—'}</span>
              </>
            )}
            {manual && <span><strong>Procedencia:</strong> prueba manual de presentación</span>}
            <span style={styles.routeProvenanceNote}>La animación ilustra el recorrido; no es una observación directa de cada salto.</span>
          </div>

          <RouteControls
            stepIndex={routeStep}
            playing={routePlaying}
            focus={routeFocus}
            onFocus={setRouteFocus}
            onPlay={() => {
              if (isLastStep(routeStep)) {
                setRouteStep(0);
                setRoutePlaying(true);
              } else {
                setRoutePlaying((current) => !current);
              }
            }}
            onNext={() => {
              setRoutePlaying(false);
              setRouteStep((current) => nextStepIndex(current));
            }}
            onReset={() => {
              setRoutePlaying(false);
              setRouteStep(0);
              setRouteSelected(null);
              setRouteFocus('all');
            }}
            onOverview={() => {
              setRoutePlaying(false);
              setRouteStep(0);
              setRouteSelected(null);
              setRouteFocus('all');
            }}
            onSelectEquipment={selectRouteStep}
          />

          <div style={styles.routeStage}>
            {routeFallback ? (
              <Route2D
                view={display}
                stepIndex={routeStep}
                selectedId={routeSelected}
                focus={routeFocus}
                onSelect={selectRouteEquipment}
                onBack={() => {
                  setRoutePlaying(false);
                  setRouteStep(0);
                  setRouteSelected(null);
                }}
              />
            ) : (
              <Cell3DBoundary onError={handleRouteFailure}>
                <Suspense fallback={<div style={styles.viewLoading} role="status">Cargando recorrido 3D y Three.js…</div>}>
                  <Route3D
                    view={display}
                    stepIndex={routeStep}
                    selectedId={routeSelected}
                    focus={routeFocus}
                    onSelect={selectRouteEquipment}
                    onError={handleRouteFailure}
                  />
                </Suspense>
              </Cell3DBoundary>
            )}
          </div>

          <RouteEquipmentPanel equipment={selectedEquipment} onClose={() => setRouteSelected(null)} />

          {routeFallback && (
            <div style={styles.fallbackNotice} role="status" data-testid="route-3d-fallback">
              <strong>Recorrido 3D no disponible:</strong> {routeFallback}. Se muestra el mapa funcional 2D; la inspección, los saltos y la telemetría siguen activos.
            </div>
          )}

          <div style={styles.routeEvidenceFooter}>
            <div style={styles.routeLegend}>
              {ROUTE_LEGEND.map((item) => (
                <span key={item.type} style={styles.routeLegendItem} title={item.detail}>
                  <span
                    style={{
                      ...styles.routeLegendLine,
                      borderTopStyle: item.type === 'physical' ? 'solid' : 'dashed',
                      borderTopColor: item.type === 'pending' ? '#f59e0b' : item.type === 'logical' ? '#a78bfa' : '#64748b',
                    }}
                  />
                  <strong>{item.label}</strong>
                  <span>{item.detail}</span>
                </span>
              ))}
              {Object.entries(EVIDENCE_LABELS).map(([evidence, label]) => (
                <span key={evidence} style={styles.routeLegendEvidence}>
                  <span style={{ ...styles.evidenceDot, backgroundColor: EVIDENCE_TONE[evidence] }} />
                  {label}
                </span>
              ))}
            </div>
            <p style={styles.routeFinePrint}><strong>● Lectura activa:</strong> marcador y realce del enlace o equipo del paso; no es cableado adicional.</p>
            <ul style={{ ...styles.routeFinePrint, paddingInlineStart: 20 }} aria-label="Evidencias de validación">
              <li><strong>Validación local:</strong> recepción, persistencia y API del Historian comprobadas en la integración local.</li>
              <li><strong>Smoke sintético AWS:</strong> ingesta sintética validada; no acredita la lectura desde OT.</li>
              <li><strong>Lectura real hasta el dashboard cloud:</strong> pendiente de acreditar.</li>
            </ul>
            <p style={styles.routeFinePrint}>{ROUTE_META.note}</p>
            <p style={styles.routeFinePrint}>
              Alcance excluido: {ROUTE_META.outOfScope.join(' · ')}. Los puertos marcados «Por confirmar» no se presentan como cotejados.
              El S7-1200 no se dibuja hasta confirmar referencia y función.
            </p>
            <p style={styles.routeFinePrint}>
              Paso activo: {activeRouteStep.title} · {activeRouteLink ? `${activeRouteLink.transport} · ${EVIDENCE_LABELS[activeRouteLink.evidence] || activeRouteLink.evidence}` : 'equipo seleccionado'}.
            </p>
          </div>
        </section>
      )}

      {viewMode === '2d' ? (
        <div style={styles.svgContainer} data-testid="twin-view-2d">
          <svg
          viewBox="0 0 820 340"
          style={styles.svg}
          role="img"
          aria-label={`Esquema de la celda neumática. ${display.labels.status}. ${display.labels.freshness}. Posición lógica ilustrativa, no una medición de carrera.`}
        >
          <title>Celda neumática: representación lógica de tres pistones</title>
          <desc>
            La posición de cada vástago se deriva de un tag booleano. Los finales de carrera son inferidos y no
            sensores independientes. La vista no mide presión, caudal ni carrera.
          </desc>
          <defs>
            <pattern id="hmiGrid" width="20" height="20" patternUnits="userSpaceOnUse">
              <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#1e293b" strokeWidth="1" />
            </pattern>
            <linearGradient id="cylinderMetal" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#94a3b8" />
              <stop offset="50%" stopColor="#e2e8f0" />
              <stop offset="100%" stopColor="#64748b" />
            </linearGradient>
            <linearGradient id="cylinderMetalV" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#64748b" />
              <stop offset="50%" stopColor="#e2e8f0" />
              <stop offset="100%" stopColor="#94a3b8" />
            </linearGradient>
          </defs>

          <rect x="0" y="0" width="820" height="340" rx="10" fill="#0f172a" />
          <rect x="0" y="0" width="820" height="340" rx="10" fill="url(#hmiGrid)" />

          <line x1="60" y1="305" x2="760" y2="305" stroke="#334155" strokeWidth="4" strokeLinecap="round" />
          <text x="70" y="324" fill="#64748b" fontSize="11" fontFamily="monospace">
            LÍNEA NEUMÁTICA PRINCIPAL · PRESIÓN NO INSTRUMENTADA
          </text>

          <g>
            <text x="55" y="42" fill="#e2e8f0" fontSize="13" fontWeight="bold" fontFamily="monospace">
              PISTÓN 1 (HORIZONTAL)
            </text>
            <text x="55" y="56" fill={p1 === POSE.UNKNOWN ? '#fbbf24' : '#64748b'} fontSize="10" fontFamily="monospace">
              {poseLabel(p1)}
            </text>

            <g transform="translate(180 0)">
              <path
                d="M 200 305 L 200 125 L 180 125"
                fill="none"
                {...h1}
                strokeWidth="3"
                style={transitionStyle}
              />

              <rect
                x="15"
                y="96"
                width="80"
                height="14"
                rx="2"
                fill="#cbd5e1"
                stroke={rod1.stroke}
                strokeDasharray={rod1.strokeDasharray}
                opacity={rod1.opacity}
                style={{
                  ...transitionStyle,
                  transform: p1 === POSE.EXTENDED ? 'scaleX(2.625)' : 'scaleX(1)',
                  transformBox: 'fill-box',
                  transformOrigin: 'right center',
                }}
              />
              <rect
                x="6"
                y="90"
                width="14"
                height="26"
                rx="3"
                fill="#38bdf8"
                opacity={rod1.opacity}
                style={{
                  ...transitionStyle,
                  transform: p1 === POSE.EXTENDED ? 'translateX(-130px)' : 'translateX(0)',
                }}
              />

              <rect x="70" y="80" width="150" height="46" rx="4" fill="url(#cylinderMetal)" stroke="#475569" strokeWidth="2" />
              <rect x="64" y="76" width="14" height="54" rx="2" fill="#1e3a8a" />
              <rect x="212" y="76" width="14" height="54" rx="2" fill="#1e3a8a" />

              <g>
                <rect x="174" y="64" width="28" height="12" rx="2" fill="#1e293b" stroke="#475569" strokeDasharray={p1 === POSE.UNKNOWN ? '3 2' : 'none'} />
                <circle cx="188" cy="70" r="4" fill={sensorColor(p1, 'retracted')} />
                <text x="188" y="58" textAnchor="middle" fill={sensorTextColor(p1, 'retracted')} fontSize="10" fontFamily="monospace">
                  S1-RET
                </text>

                <rect x="86" y="64" width="28" height="12" rx="2" fill="#1e293b" stroke="#475569" strokeDasharray={p1 === POSE.UNKNOWN ? '3 2' : 'none'} />
                <circle cx="100" cy="70" r="4" fill={sensorColor(p1, 'extended')} />
                <text x="100" y="58" textAnchor="middle" fill={sensorTextColor(p1, 'extended')} fontSize="10" fontFamily="monospace">
                  S1-EXT
                </text>
              </g>
            </g>
          </g>

          <g>
            <text x="515" y="42" textAnchor="middle" fill="#e2e8f0" fontSize="13" fontWeight="bold" fontFamily="monospace">
              PISTÓN 2 (VERTICAL)
            </text>
            <text x="515" y="56" textAnchor="middle" fill={p2 === POSE.UNKNOWN ? '#fbbf24' : '#64748b'} fontSize="10" fontFamily="monospace">
              {poseLabel(p2)}
            </text>

            <path
              d="M 455 305 L 455 95 L 490 95"
              fill="none"
              {...h2}
              strokeWidth="3"
              style={transitionStyle}
            />

            <rect
              x="508"
              y="160"
              width="14"
              height="60"
              rx="2"
              fill="#cbd5e1"
              stroke={rod2.stroke}
              strokeDasharray={rod2.strokeDasharray}
              opacity={rod2.opacity}
              style={{
                ...transitionStyle,
                transform: p2 === POSE.EXTENDED ? 'scaleY(2.75)' : 'scaleY(1)',
                transformBox: 'fill-box',
                transformOrigin: 'center top',
              }}
            />
            <rect
              x="501"
              y="214"
              width="28"
              height="12"
              rx="3"
              fill="#38bdf8"
              opacity={rod2.opacity}
              style={{
                ...transitionStyle,
                transform: p2 === POSE.EXTENDED ? 'translateY(105px)' : 'translateY(0)',
              }}
            />

            <rect x="492" y="65" width="46" height="125" rx="4" fill="url(#cylinderMetalV)" stroke="#475569" strokeWidth="2" />
            <rect x="488" y="60" width="54" height="12" rx="2" fill="#1e3a8a" />
            <rect x="488" y="182" width="54" height="12" rx="2" fill="#1e3a8a" />

            <g>
              <rect x="542" y="80" width="12" height="24" rx="2" fill="#1e293b" stroke="#475569" strokeDasharray={p2 === POSE.UNKNOWN ? '3 2' : 'none'} />
              <circle cx="548" cy="92" r="4" fill={sensorColor(p2, 'retracted')} />
              <text x="560" y="96" fill={sensorTextColor(p2, 'retracted')} fontSize="10" fontFamily="monospace">
                S2-RET
              </text>

              <rect x="542" y="150" width="12" height="24" rx="2" fill="#1e293b" stroke="#475569" strokeDasharray={p2 === POSE.UNKNOWN ? '3 2' : 'none'} />
              <circle cx="548" cy="162" r="4" fill={sensorColor(p2, 'extended')} />
              <text x="560" y="166" fill={sensorTextColor(p2, 'extended')} fontSize="10" fontFamily="monospace">
                S2-EXT
              </text>
            </g>
          </g>

          <g>
            <text x="705" y="42" textAnchor="middle" fill="#e2e8f0" fontSize="13" fontWeight="bold" fontFamily="monospace">
              PISTÓN 3 (VERTICAL)
            </text>
            <text x="705" y="56" textAnchor="middle" fill={p3 === POSE.UNKNOWN ? '#fbbf24' : '#64748b'} fontSize="10" fontFamily="monospace">
              {poseLabel(p3)}
            </text>

            <path
              d="M 645 305 L 645 95 L 680 95"
              fill="none"
              {...h3}
              strokeWidth="3"
              style={transitionStyle}
            />

            <rect
              x="698"
              y="160"
              width="14"
              height="60"
              rx="2"
              fill="#cbd5e1"
              stroke={rod3.stroke}
              strokeDasharray={rod3.strokeDasharray}
              opacity={rod3.opacity}
              style={{
                ...transitionStyle,
                transform: p3 === POSE.EXTENDED ? 'scaleY(2.75)' : 'scaleY(1)',
                transformBox: 'fill-box',
                transformOrigin: 'center top',
              }}
            />
            <rect
              x="691"
              y="214"
              width="28"
              height="12"
              rx="3"
              fill="#38bdf8"
              opacity={rod3.opacity}
              style={{
                ...transitionStyle,
                transform: p3 === POSE.EXTENDED ? 'translateY(105px)' : 'translateY(0)',
              }}
            />

            <rect x="682" y="65" width="46" height="125" rx="4" fill="url(#cylinderMetalV)" stroke="#475569" strokeWidth="2" />
            <rect x="678" y="60" width="54" height="12" rx="2" fill="#1e3a8a" />
            <rect x="678" y="182" width="54" height="12" rx="2" fill="#1e3a8a" />

            <g>
              <rect x="734" y="236" width="26" height="14" rx="2" fill="#334155" stroke="#94a3b8" strokeDasharray={p3 === POSE.UNKNOWN ? '3 2' : 'none'} />
              <rect x="728" y="238" width="6" height="10" fill={p3 === POSE.EXTENDED ? '#f59e0b' : '#475569'} />
              {p3 === POSE.EXTENDED && (
                <circle cx="724" cy="243" r="10" fill="none" stroke="#f59e0b" strokeWidth="2" strokeDasharray="3 2" />
              )}
              <circle cx="747" cy="243" r="3.5" fill={p3 === POSE.UNKNOWN ? '#334155' : sensorColor(p3, 'extended')} />
              <text x="747" y="266" textAnchor="middle" fill={sensorTextColor(p3, 'extended')} fontSize="10" fontFamily="monospace">
                S3-IND
              </text>
            </g>
          </g>

          <EmptyOverlay view={display} />
        </svg>
        </div>
      ) : viewMode === '3d' ? (
        <div style={styles.svgContainer} data-testid="twin-view-3d">
          <Cell3DBoundary onError={handle3DFailure}>
            <Suspense fallback={<div style={styles.viewLoading} role="status">Cargando vista 3D y Three.js…</div>}>
              <Cell3D view={display} onError={handle3DFailure} />
            </Suspense>
          </Cell3DBoundary>
        </div>
      ) : null}

      <div style={styles.footerGrid}>
        {TAGS.map((tag, index) => {
          const pose = display.pistons[tag];
          const labels = ['Pistón 1 (Horizontal)', 'Pistón 2 (Vertical)', 'Pistón 3 (Vertical)'];
          const sensors = ['Final de carrera', 'Final de carrera', 'Inductivo'];
          const sensorSuffix = pose === POSE.UNKNOWN ? 'Sin lectura' : 'Inferido';
          return (
            <button
              key={tag}
              type="button"
              onClick={() => manual && toggleManual(tag)}
              disabled={!manual}
              aria-label={`${labels[index]}: ${poseLabel(pose)}${manual ? '; pulsar para cambiar la prueba manual' : ''}`}
              style={{
                ...styles.pistonCard,
                borderColor: pose === POSE.EXTENDED ? '#0ea5e9' : pose === POSE.UNKNOWN ? '#475569' : '#1e293b',
                cursor: manual ? 'pointer' : 'default',
              }}
            >
              <div style={styles.pistonCardTop}>
                <span style={styles.pistonLabel}>{labels[index]}</span>
                <span
                  style={{
                    ...styles.pill,
                    backgroundColor: pose === POSE.EXTENDED
                      ? 'rgba(14, 165, 233, 0.2)'
                      : pose === POSE.UNKNOWN
                        ? 'rgba(245, 158, 11, 0.16)'
                        : 'rgba(100, 116, 139, 0.2)',
                    color: pose === POSE.EXTENDED ? '#38bdf8' : pose === POSE.UNKNOWN ? '#fbbf24' : '#94a3b8',
                  }}
                >
                  {poseLabel(pose)}
                </span>
              </div>
              <div style={styles.pistonSub}>
                Tag: <code>{tag}</code> · Sensor: {sensors[index]} · {sensorSuffix}
              </div>
            </button>
          );
        })}
      </div>

      <div style={styles.sensorNote}>
        <strong>Finales de carrera inferidos.</strong> Se derivan del tag booleano de cada pistón; no son sensores
        independientes. La escena ilustra posición lógica, no carrera, presión ni caudal.
      </div>

      {display.warnings.length > 0 && (
        <ul style={styles.warnings} aria-label="Advertencias del gemelo">
          {display.warnings.map((warning) => <li key={warning}>{warning}</li>)}
        </ul>
      )}

      <div style={styles.timestampBar}>
        <span>Recibido en Historian: <code>{formatTime(display.freshness.receivedAt)}</code></span>
        <span>Hora del PLC: <code>{formatTime(display.freshness.deviceTimestamp)}</code>{display.freshness.deviceTimestamp && !display.freshness.deviceTimestampValid ? ' (no válida)' : ''}</span>
        <span>Frescura: <strong>{display.labels.freshness}</strong></span>
      </div>
    </div>
  );
}

const styles = {
  card: {
    backgroundColor: '#0b1120',
    border: '1px solid #1e293b',
    borderRadius: '12px',
    padding: '18px',
    color: '#f8fafc',
    fontFamily: 'system-ui, -apple-system, sans-serif',
    width: '100%',
    boxSizing: 'border-box',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    flexWrap: 'wrap',
    gap: '12px',
    marginBottom: '12px',
  },
  title: {
    margin: '0 0 4px 0',
    fontSize: '16px',
    fontWeight: 600,
    color: '#f1f5f9',
  },
  metaRow: {
    display: 'flex',
    gap: '14px',
    fontSize: '12px',
    color: '#94a3b8',
    flexWrap: 'wrap',
  },
  headerActions: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    flexWrap: 'wrap',
  },
  simButton: {
    border: '1px solid #334155',
    borderRadius: '6px',
    padding: '5px 10px',
    minHeight: '32px',
    fontSize: '12px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  statusBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '4px 10px',
    borderRadius: '999px',
    fontSize: '11px',
    fontWeight: 700,
    border: '1px solid',
  },
  statusDot: {
    width: '7px',
    height: '7px',
    borderRadius: '50%',
  },
  manualBanner: {
    display: 'flex',
    gap: '10px',
    alignItems: 'baseline',
    flexWrap: 'wrap',
    background: 'rgba(245, 158, 11, 0.12)',
    border: '1px solid rgba(245, 158, 11, 0.55)',
    color: '#fde68a',
    borderRadius: '8px',
    padding: '8px 12px',
    marginBottom: '12px',
    fontSize: '12px',
    lineHeight: 1.45,
  },
  readout: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
    gap: '8px',
    marginBottom: '12px',
  },
  readoutItem: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    background: '#0f172a',
    border: '1px solid #1e293b',
    borderRadius: '7px',
    padding: '7px 9px',
    fontSize: '11px',
    color: '#94a3b8',
  },
  viewToolbar: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
    marginBottom: '10px',
    padding: '6px 8px',
    background: '#0f172a',
    border: '1px solid #1e293b',
    borderRadius: '8px',
  },
  viewLabel: {
    fontSize: '10px',
    textTransform: 'uppercase',
    letterSpacing: '0.6px',
    color: '#64748b',
    marginRight: '2px',
  },
  viewTab: {
    border: '1px solid #334155',
    background: '#111c31',
    color: '#cbd5e1',
    borderRadius: '6px',
    padding: '5px 9px',
    fontSize: '11px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  viewTabActive: {
    background: '#0ea5e9',
    borderColor: '#38bdf8',
    color: '#082f49',
  },
  viewHint: {
    fontSize: '10px',
    color: '#64748b',
    marginLeft: 'auto',
  },
  fallbackNotice: {
    marginBottom: '10px',
    padding: '7px 10px',
    border: '1px solid rgba(245, 158, 11, 0.55)',
    background: 'rgba(245, 158, 11, 0.12)',
    color: '#fde68a',
    borderRadius: '7px',
    fontSize: '11px',
    lineHeight: 1.45,
  },
  viewLoading: {
    position: 'absolute',
    inset: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: '#0f172a',
    color: '#94a3b8',
    fontSize: '12px',
    fontFamily: 'monospace',
  },
  svgContainer: {
    width: '100%',
    position: 'relative',
    aspectRatio: '820 / 340',
    minHeight: '280px',
    overflow: 'hidden',
    borderRadius: '10px',
    border: '1px solid #1e293b',
    backgroundColor: '#0f172a',
    marginBottom: '14px',
  },
  svg: {
    width: '100%',
    maxWidth: '960px',
    margin: '0 auto',
    height: 'auto',
    display: 'block',
    stroke: 'none',
    strokeWidth: 1,
    fill: 'none',
  },
  routeShell: {
    marginBottom: '14px',
    border: '1px solid #1e293b',
    borderRadius: '12px',
    background: '#08111f',
    overflow: 'hidden',
  },
  routeHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: '12px',
    flexWrap: 'wrap',
    padding: '12px 14px',
    borderBottom: '1px solid #1e293b',
    background: 'linear-gradient(110deg, #0b1f33 0%, #08111f 58%, #111827 100%)',
  },
  routeKicker: {
    display: 'block',
    color: '#38bdf8',
    fontSize: '9px',
    fontWeight: 700,
    letterSpacing: '0.12em',
    fontFamily: 'monospace',
  },
  routeTitle: {
    margin: '3px 0 2px',
    color: '#e2e8f0',
    fontSize: '17px',
    lineHeight: 1.2,
  },
  routeScope: {
    margin: 0,
    color: '#94a3b8',
    fontSize: '11px',
  },
  routeHeaderBadges: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexWrap: 'wrap',
  },
  routeStatusBadge: {
    padding: '4px 8px',
    borderRadius: '999px',
    border: '1px solid',
    fontSize: '10px',
    fontWeight: 700,
    background: 'rgba(8, 17, 31, 0.7)',
  },
  routeModelBadge: {
    padding: '4px 8px',
    borderRadius: '4px',
    border: '1px solid #334155',
    color: '#94a3b8',
    fontSize: '9px',
    fontFamily: 'monospace',
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
  },
  routeProvenance: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    flexWrap: 'wrap',
    padding: '7px 14px',
    borderBottom: '1px solid #142033',
    background: '#0b1424',
    color: '#94a3b8',
    fontSize: '10.5px',
  },
  routeProvenanceNote: {
    marginLeft: 'auto',
    color: '#64748b',
    fontStyle: 'italic',
  },
  routeControls: {
    padding: '11px 14px 9px',
    borderBottom: '1px solid #142033',
    background: '#0b1424',
  },
  routeControlsTop: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    flexWrap: 'wrap',
  },
  routeStepHeading: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
    minWidth: 0,
  },
  routeStepTitle: {
    color: '#f8fafc',
    fontSize: '13px',
  },
  routeStepCount: {
    color: '#64748b',
    fontSize: '10px',
    fontFamily: 'monospace',
  },
  routeButtons: {
    display: 'flex',
    alignItems: 'center',
    gap: '5px',
    flexWrap: 'wrap',
  },
  routeButton: {
    border: '1px solid #334155',
    background: '#111c31',
    color: '#cbd5e1',
    borderRadius: '5px',
    padding: '5px 8px',
    fontSize: '10.5px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  routeButtonActive: {
    background: '#0c4a6e',
    borderColor: '#0ea5e9',
    color: '#e0f2fe',
  },
  routeButtonPrimary: {
    border: '1px solid #0ea5e9',
    background: '#0ea5e9',
    color: '#082f49',
    borderRadius: '5px',
    padding: '5px 8px',
    fontSize: '10.5px',
    fontWeight: 700,
    cursor: 'pointer',
  },
  routeAction: {
    margin: '6px 0 1px',
    color: '#bae6fd',
    fontSize: '12px',
    lineHeight: 1.4,
  },
  routeDetail: {
    margin: 0,
    color: '#94a3b8',
    fontSize: '11px',
    lineHeight: 1.45,
  },
  routeStepRail: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    flexWrap: 'wrap',
    marginTop: '8px',
  },
  routeToolRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    flexWrap: 'wrap',
    marginTop: '7px',
  },
  routeToolLabel: {
    color: '#64748b',
    fontSize: '9px',
    fontFamily: 'monospace',
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
    marginRight: '2px',
  },
  routeFocusButton: {
    border: '1px solid #334155',
    background: '#0f172a',
    color: '#94a3b8',
    borderRadius: '4px',
    padding: '2px 6px',
    fontSize: '9.5px',
    cursor: 'pointer',
  },
  routeFocusButtonActive: {
    borderColor: '#38bdf8',
    background: '#0c4a6e',
    color: '#e0f2fe',
  },
  routeToolHint: {
    color: '#475569',
    fontSize: '9px',
    marginLeft: '4px',
  },
  routeStepDot: {
    width: '12px',
    height: '12px',
    borderRadius: '50%',
    border: '1px solid',
    padding: 0,
    cursor: 'pointer',
  },
  routeStage: {
    position: 'relative',
    width: '100%',
    minHeight: '600px',
    background: '#08111f',
  },
  equipmentPanel: {
    position: 'relative',
    margin: '0 12px 10px',
    zIndex: 5,
    width: 'auto',
    maxHeight: 'none',
    overflow: 'visible',
    border: '1px solid #334155',
    borderRadius: '9px',
    background: 'rgba(8, 17, 31, 0.96)',
    boxShadow: '0 12px 28px rgba(0, 0, 0, 0.42)',
    padding: '11px 12px',
    color: '#cbd5e1',
    textAlign: 'left',
  },
  equipmentPanelTop: {
    display: 'flex',
    justifyContent: 'space-between',
    gap: '8px',
    alignItems: 'flex-start',
  },
  equipmentKicker: {
    color: '#fbbf24',
    fontSize: '8.5px',
    fontFamily: 'monospace',
    letterSpacing: '0.08em',
  },
  equipmentTitle: {
    margin: '2px 0',
    color: '#f8fafc',
    fontSize: '15px',
    lineHeight: 1.2,
  },
  equipmentRole: {
    margin: 0,
    color: '#94a3b8',
    fontSize: '10.5px',
    lineHeight: 1.3,
  },
  closeButton: {
    border: '1px solid #334155',
    background: '#111c31',
    color: '#cbd5e1',
    borderRadius: '5px',
    width: '24px',
    height: '24px',
    cursor: 'pointer',
    fontSize: '16px',
    lineHeight: 1,
  },
  equipmentMeta: {
    display: 'flex',
    alignItems: 'center',
    gap: '7px',
    flexWrap: 'wrap',
    margin: '8px 0 5px',
  },
  equipmentSource: {
    fontSize: '9.5px',
    color: '#64748b',
  },
  equipmentDetail: {
    margin: '5px 0 8px',
    fontSize: '10.5px',
    color: '#cbd5e1',
    lineHeight: 1.45,
  },
  equipmentSection: {
    marginTop: '8px',
  },
  equipmentSectionTitle: {
    display: 'block',
    color: '#7dd3fc',
    fontSize: '9px',
    fontFamily: 'monospace',
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
    marginBottom: '4px',
  },
  equipmentMuted: {
    color: '#64748b',
    fontSize: '10px',
  },
  portList: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '4px',
  },
  portChip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    border: '1px solid #334155',
    borderRadius: '4px',
    padding: '3px 5px',
    color: '#cbd5e1',
    background: '#0f172a',
    fontSize: '9.5px',
    fontFamily: 'monospace',
  },
  portDot: {
    width: '5px',
    height: '5px',
    borderRadius: '50%',
  },
  equipmentLinks: {
    display: 'flex',
    flexDirection: 'column',
    gap: '3px',
  },
  equipmentLinkRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '5px',
    fontSize: '10px',
  },
  linkTypeDot: {
    width: '6px',
    height: '6px',
    borderRadius: '50%',
    flex: '0 0 auto',
  },
  equipmentLinkText: {
    flex: 1,
    minWidth: 0,
    color: '#cbd5e1',
  },
  equipmentFacts: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    marginTop: '8px',
    paddingTop: '7px',
    borderTop: '1px solid #1e293b',
    color: '#94a3b8',
    fontSize: '9.5px',
    lineHeight: 1.35,
  },
  evidenceBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    padding: '2px 5px',
    border: '1px solid',
    borderRadius: '999px',
    fontSize: '9px',
    fontWeight: 700,
    whiteSpace: 'nowrap',
  },
  evidenceDot: {
    display: 'inline-block',
    width: '5px',
    height: '5px',
    borderRadius: '50%',
    flex: '0 0 auto',
  },
  routeEvidenceFooter: {
    padding: '9px 14px 12px',
    borderTop: '1px solid #142033',
    background: '#07101f',
  },
  routeLegend: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    flexWrap: 'wrap',
    marginBottom: '6px',
  },
  routeLegendItem: {
    display: 'inline-flex',
    alignItems: 'baseline',
    gap: '5px',
    color: '#94a3b8',
    fontSize: '9.5px',
  },
  routeLegendLine: {
    width: '22px',
    borderTopWidth: '2px',
    height: 0,
    alignSelf: 'center',
  },
  routeLegendEvidence: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    color: '#64748b',
    fontSize: '9px',
  },
  routeFinePrint: {
    margin: '3px 0 0',
    color: '#64748b',
    fontSize: '9.5px',
    lineHeight: 1.45,
  },
  footerGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
    gap: '10px',
  },
  pistonCard: {
    background: '#0f172a',
    border: '1px solid',
    borderRadius: '8px',
    padding: '10px 12px',
    transition: 'border-color 0.2s ease',
    textAlign: 'left',
    fontFamily: 'inherit',
    color: 'inherit',
    width: '100%',
    boxSizing: 'border-box',
  },
  pistonCardTop: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '4px',
    gap: '8px',
  },
  pistonLabel: {
    fontSize: '13px',
    fontWeight: 600,
    color: '#e2e8f0',
  },
  pill: {
    fontSize: '10px',
    fontWeight: 700,
    padding: '2px 7px',
    borderRadius: '4px',
    letterSpacing: '0.4px',
    whiteSpace: 'nowrap',
  },
  pistonSub: {
    fontSize: '11px',
    color: '#64748b',
  },
  sensorNote: {
    marginTop: '12px',
    padding: '8px 10px',
    borderLeft: '3px solid #f59e0b',
    background: 'rgba(245, 158, 11, 0.07)',
    color: '#fcd34d',
    fontSize: '11px',
    lineHeight: 1.5,
  },
  warnings: {
    margin: '10px 0 0 0',
    padding: '8px 10px 8px 24px',
    color: '#fbbf24',
    background: 'rgba(245, 158, 11, 0.07)',
    borderRadius: '7px',
    fontSize: '11px',
    lineHeight: 1.5,
  },
  timestampBar: {
    marginTop: '12px',
    display: 'flex',
    gap: '14px',
    flexWrap: 'wrap',
    fontSize: '11px',
    color: '#64748b',
  },
};
