import React, { Suspense, lazy, useState } from 'react';
import { TAGS } from './core.js';
import {
  POSE,
  FRESHNESS,
  AVAILABILITY,
  buildTwinView,
  applyManualView,
  manualVariablesFrom,
} from './twin/model.js';

const Cell3D = lazy(() => import('./twin/Cell3D.jsx'));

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

export default function PneumaticDigitalTwin({ view }) {
  const base = view || buildTwinView();
  const [manual, setManual] = useState(false);
  const [viewMode, setViewMode] = useState('2d');
  const [fallback3D, setFallback3D] = useState(null);
  const [manualVars, setManualVars] = useState({
    piston1_act: false,
    piston2_act: false,
    piston3_act: false,
  });

  const handle3DFailure = React.useCallback((reason) => {
    console.warn('[twin] Vista 3D no disponible:', reason);
    setFallback3D(describe3DFailure(reason));
    setViewMode('2d');
  }, []);

  const display = manual ? applyManualView(base, manualVars) : base;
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
    transition: 'transform 0.35s cubic-bezier(0.22, 1, 0.36, 1), fill 0.25s ease, stroke 0.25s ease, opacity 0.25s ease',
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
        <span style={styles.viewHint}>La vista 3D carga Three.js solo al abrirla.</span>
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
      </div>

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

            <path
              d="M 90 305 L 90 125 L 110 125"
              fill="none"
              {...h1}
              strokeWidth="3"
              style={transitionStyle}
            />

            <g style={{ ...transitionStyle, transform: `translateX(${p1 === POSE.EXTENDED ? 95 : 0}px)` }}>
              <rect x="195" y="96" width="115" height="14" rx="2" fill="#cbd5e1" stroke={rod1.stroke} strokeDasharray={rod1.strokeDasharray} opacity={rod1.opacity} />
              <rect x="305" y="90" width="14" height="26" rx="3" fill="#38bdf8" opacity={rod1.opacity} />
            </g>

            <rect x="70" y="80" width="150" height="46" rx="4" fill="url(#cylinderMetal)" stroke="#475569" strokeWidth="2" />
            <rect x="64" y="76" width="14" height="54" rx="2" fill="#1e3a8a" />
            <rect x="212" y="76" width="14" height="54" rx="2" fill="#1e3a8a" />

            <g>
              <rect x="88" y="64" width="28" height="12" rx="2" fill="#1e293b" stroke="#475569" strokeDasharray={p1 === POSE.UNKNOWN ? '3 2' : 'none'} />
              <circle cx="102" cy="70" r="4" fill={sensorColor(p1, 'retracted')} />
              <text x="102" y="58" textAnchor="middle" fill={sensorTextColor(p1, 'retracted')} fontSize="10" fontFamily="monospace">
                S1-RET
              </text>

              <rect x="176" y="64" width="28" height="12" rx="2" fill="#1e293b" stroke="#475569" strokeDasharray={p1 === POSE.UNKNOWN ? '3 2' : 'none'} />
              <circle cx="190" cy="70" r="4" fill={sensorColor(p1, 'extended')} />
              <text x="190" y="58" textAnchor="middle" fill={sensorTextColor(p1, 'extended')} fontSize="10" fontFamily="monospace">
                S1-EXT
              </text>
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

            <g style={{ ...transitionStyle, transform: `translateY(${p2 === POSE.EXTENDED ? 75 : 0}px)` }}>
              <rect x="508" y="160" width="14" height="90" rx="2" fill="#cbd5e1" stroke={rod2.stroke} strokeDasharray={rod2.strokeDasharray} opacity={rod2.opacity} />
              <rect x="501" y="244" width="28" height="12" rx="3" fill="#38bdf8" opacity={rod2.opacity} />
            </g>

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

            <g style={{ ...transitionStyle, transform: `translateY(${p3 === POSE.EXTENDED ? 75 : 0}px)` }}>
              <rect x="698" y="160" width="14" height="90" rx="2" fill="#cbd5e1" stroke={rod3.stroke} strokeDasharray={rod3.strokeDasharray} opacity={rod3.opacity} />
              <rect x="691" y="244" width="28" height="12" rx="3" fill="#38bdf8" opacity={rod3.opacity} />
            </g>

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
      ) : (
        <div style={styles.svgContainer} data-testid="twin-view-3d">
          <Cell3DBoundary onError={handle3DFailure}>
            <Suspense fallback={<div style={styles.viewLoading} role="status">Cargando vista 3D y Three.js…</div>}>
              <Cell3D view={display} onError={handle3DFailure} />
            </Suspense>
          </Cell3DBoundary>
        </div>
      )}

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
