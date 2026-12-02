import React, { useState } from 'react';

const DEFAULT_TELEMETRY = {
  run_id: 'INTEGRACION-001',
  source: 'PLCSIEMENS-01',
  seq: 0,
  timestamp: '--',
  variables: {
    piston1_act: false,
    piston2_act: false,
    piston3_act: false,
  },
};

export default function PneumaticDigitalTwin({ telemetry = null, isConnected = true }) {
  // Modo de prueba local para validar animaciones sin depender del PLC
  const [simMode, setSimMode] = useState(false);
  const [simVars, setSimVars] = useState({
    piston1_act: false,
    piston2_act: false,
    piston3_act: false,
  });

  const data = telemetry || DEFAULT_TELEMETRY;
  const vars = simMode ? simVars : (data.variables || DEFAULT_TELEMETRY.variables);

  const p1 = Boolean(vars.piston1_act);
  const p2 = Boolean(vars.piston2_act);
  const p3 = Boolean(vars.piston3_act);

  const toggleSim = (key) => {
    setSimVars((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const transitionStyle = {
    transition: 'transform 0.35s cubic-bezier(0.22, 1, 0.36, 1), fill 0.25s ease, stroke 0.25s ease',
  };

  return (
    <div style={styles.card}>
      {/* Barra superior estilo SCADA / HMI */}
      <div style={styles.header}>
        <div>
          <h3 id="twin-title" style={styles.title}>Gemelo Digital — Tablero Neumático</h3>
          <div style={styles.metaRow}>
            <span>Origen: <strong>{data.source}</strong></span>
            <span>Run: <strong>{data.run_id}</strong></span>
            <span>Seq: <strong>#{data.seq}</strong></span>
          </div>
        </div>

        <div style={styles.headerActions}>
          <button
            type="button"
            onClick={() => setSimMode((prev) => !prev)}
            style={{
              ...styles.simButton,
              backgroundColor: simMode ? '#f59e0b' : '#1e293b',
              color: simMode ? '#0f172a' : '#cbd5e1',
            }}
          >
            {simMode ? 'Modo Simulación: ON' : 'Probar Manual'}
          </button>

          <span
            style={{
              ...styles.statusBadge,
              backgroundColor: isConnected ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)',
              color: isConnected ? '#34d399' : '#f87171',
              borderColor: isConnected ? '#059669' : '#dc2626',
            }}
          >
            <span
              style={{
                ...styles.statusDot,
                backgroundColor: isConnected ? '#10b981' : '#ef4444',
              }}
            />
            {isConnected ? 'ONLINE' : 'OFFLINE'}
          </span>
        </div>
      </div>

      {/* Lienzo SVG del tablero */}
      <div style={styles.svgContainer}>
        <svg viewBox="0 0 820 340" style={styles.svg} role="img" aria-label="Esquema animado del tablero neumático con tres pistones">
          <defs>
            {/* Patrón de cuadrícula del panel Festo */}
            <pattern id="hmiGrid" width="20" height="20" patternUnits="userSpaceOnUse">
              <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#1e293b" strokeWidth="1" />
            </pattern>
            {/* Gradiente metálico para los cilindros */}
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

          {/* Fondo del tablero */}
          <rect x="0" y="0" width="820" height="340" rx="10" fill="#0f172a" />
          <rect x="0" y="0" width="820" height="340" rx="10" fill="url(#hmiGrid)" />

          {/* Línea neumática principal (manifold inferior) */}
          <line x1="60" y1="305" x2="760" y2="305" stroke="#334155" strokeWidth="4" strokeLinecap="round" />
          <text x="70" y="324" fill="#64748b" fontSize="11" fontFamily="monospace">
            LÍNEA NEUMÁTICA PRINCIPAL (6 BAR)
          </text>

          {/* ================= PISTÓN 1 (HORIZONTAL - IZQUIERDA ARRIBA) ================= */}
          <g>
            <text x="55" y="42" fill="#e2e8f0" fontSize="13" fontWeight="bold" fontFamily="monospace">
              PISTÓN 1 (HORIZONTAL)
            </text>

            {/* Manguera de aire */}
            <path
              d="M 90 305 L 90 125 L 110 125"
              fill="none"
              stroke={p1 ? '#38bdf8' : '#334155'}
              strokeWidth="3"
              strokeDasharray={p1 ? '6 3' : 'none'}
              style={transitionStyle}
            />

            {/* Vástago móvil (se extiende +95px hacia la derecha) */}
            <g style={{ ...transitionStyle, transform: `translateX(${p1 ? 95 : 0}px)` }}>
              <rect x="195" y="96" width="115" height="14" rx="2" fill="#cbd5e1" stroke="#475569" />
              {/* Cabeza del vástago */}
              <rect x="305" y="90" width="14" height="26" rx="3" fill="#38bdf8" />
            </g>

            {/* Cuerpo del cilindro */}
            <rect x="70" y="80" width="150" height="46" rx="4" fill="url(#cylinderMetal)" stroke="#475569" strokeWidth="2" />
            <rect x="64" y="76" width="14" height="54" rx="2" fill="#1e3a8a" />
            <rect x="212" y="76" width="14" height="54" rx="2" fill="#1e3a8a" />

            {/* Sensores de Final de Carrera Pistón 1 */}
            <g>
              {/* Sensor Retraído */}
              <rect x="88" y="64" width="28" height="12" rx="2" fill="#1e293b" stroke="#475569" />
              <circle cx="102" cy="70" r="4" fill={!p1 ? '#10b981' : '#334155'} />
              <text x="102" y="58" textAnchor="middle" fill={!p1 ? '#34d399' : '#64748b'} fontSize="10" fontFamily="monospace">
                S1-RET
              </text>

              {/* Sensor Extendido */}
              <rect x="176" y="64" width="28" height="12" rx="2" fill="#1e293b" stroke="#475569" />
              <circle cx="190" cy="70" r="4" fill={p1 ? '#10b981' : '#334155'} />
              <text x="190" y="58" textAnchor="middle" fill={p1 ? '#34d399' : '#64748b'} fontSize="10" fontFamily="monospace">
                S1-EXT
              </text>
            </g>
          </g>

          {/* ================= PISTÓN 2 (VERTICAL - CENTRO) ================= */}
          <g>
            <text x="515" y="42" textAnchor="middle" fill="#e2e8f0" fontSize="13" fontWeight="bold" fontFamily="monospace">
              PISTÓN 2 (VERTICAL)
            </text>

            {/* Manguera de aire */}
            <path
              d="M 455 305 L 455 95 L 490 95"
              fill="none"
              stroke={p2 ? '#38bdf8' : '#334155'}
              strokeWidth="3"
              strokeDasharray={p2 ? '6 3' : 'none'}
              style={transitionStyle}
            />

            {/* Vástago móvil (se extiende +75px hacia abajo) */}
            <g style={{ ...transitionStyle, transform: `translateY(${p2 ? 75 : 0}px)` }}>
              <rect x="508" y="160" width="14" height="90" rx="2" fill="#cbd5e1" stroke="#475569" />
              <rect x="501" y="244" width="28" height="12" rx="3" fill="#38bdf8" />
            </g>

            {/* Cuerpo del cilindro */}
            <rect x="492" y="65" width="46" height="125" rx="4" fill="url(#cylinderMetalV)" stroke="#475569" strokeWidth="2" />
            <rect x="488" y="60" width="54" height="12" rx="2" fill="#1e3a8a" />
            <rect x="488" y="182" width="54" height="12" rx="2" fill="#1e3a8a" />

            {/* Sensores de Final de Carrera Pistón 2 */}
            <g>
              {/* Retraído (arriba) */}
              <rect x="542" y="80" width="12" height="24" rx="2" fill="#1e293b" stroke="#475569" />
              <circle cx="548" cy="92" r="4" fill={!p2 ? '#10b981' : '#334155'} />
              <text x="560" y="96" fill={!p2 ? '#34d399' : '#64748b'} fontSize="10" fontFamily="monospace">
                S2-RET
              </text>

              {/* Extendido (abajo) */}
              <rect x="542" y="150" width="12" height="24" rx="2" fill="#1e293b" stroke="#475569" />
              <circle cx="548" cy="162" r="4" fill={p2 ? '#10b981' : '#334155'} />
              <text x="560" y="166" fill={p2 ? '#34d399' : '#64748b'} fontSize="10" fontFamily="monospace">
                S2-EXT
              </text>
            </g>
          </g>

          {/* ================= PISTÓN 3 (VERTICAL - DERECHA + INDUCTIVO) ================= */}
          <g>
            <text x="705" y="42" textAnchor="middle" fill="#e2e8f0" fontSize="13" fontWeight="bold" fontFamily="monospace">
              PISTÓN 3 (VERTICAL)
            </text>

            {/* Manguera de aire */}
            <path
              d="M 645 305 L 645 95 L 680 95"
              fill="none"
              stroke={p3 ? '#38bdf8' : '#334155'}
              strokeWidth="3"
              strokeDasharray={p3 ? '6 3' : 'none'}
              style={transitionStyle}
            />

            {/* Vástago móvil (se extiende +75px hacia abajo) */}
            <g style={{ ...transitionStyle, transform: `translateY(${p3 ? 75 : 0}px)` }}>
              <rect x="698" y="160" width="14" height="90" rx="2" fill="#cbd5e1" stroke="#475569" />
              <rect x="691" y="244" width="28" height="12" rx="3" fill="#38bdf8" />
            </g>

            {/* Cuerpo del cilindro */}
            <rect x="682" y="65" width="46" height="125" rx="4" fill="url(#cylinderMetalV)" stroke="#475569" strokeWidth="2" />
            <rect x="678" y="60" width="54" height="12" rx="2" fill="#1e3a8a" />
            <rect x="678" y="182" width="54" height="12" rx="2" fill="#1e3a8a" />

            {/* Sensor Inductivo */}
            <g>
              <rect x="734" y="236" width="26" height="14" rx="2" fill="#334155" stroke="#94a3b8" />
              {/* Punta del sensor inductivo */}
              <rect x="728" y="238" width="6" height="10" fill={p3 ? '#f59e0b' : '#475569'} />
              {/* Halo de detección inductiva */}
              {p3 && (
                <circle
                  cx="724"
                  cy="243"
                  r="10"
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth="2"
                  strokeDasharray="3 2"
                />
              )}
              <circle cx="747" cy="243" r="3.5" fill={p3 ? '#f59e0b' : '#1e293b'} />
              <text x="747" y="266" textAnchor="middle" fill={p3 ? '#fbbf24' : '#64748b'} fontSize="10" fontFamily="monospace">
                S3-IND
              </text>
            </g>
          </g>
        </svg>
      </div>

      {/* Tarjetas inferiores de estado (y controles si el modo simulación está activo) */}
      <div style={styles.footerGrid}>
        {[
          { key: 'piston1_act', label: 'Pistón 1 (Horizontal)', active: p1, sensor: 'Final de carrera' },
          { key: 'piston2_act', label: 'Pistón 2 (Vertical)', active: p2, sensor: 'Final de carrera' },
          { key: 'piston3_act', label: 'Pistón 3 (Vertical)', active: p3, sensor: 'Inductivo' },
        ].map((item) => (
          <div
            key={item.key}
            onClick={() => simMode && toggleSim(item.key)}
            style={{
              ...styles.pistonCard,
              borderColor: item.active ? '#0ea5e9' : '#1e293b',
              cursor: simMode ? 'pointer' : 'default',
            }}
          >
            <div style={styles.pistonCardTop}>
              <span style={styles.pistonLabel}>{item.label}</span>
              <span
                style={{
                  ...styles.pill,
                  backgroundColor: item.active ? 'rgba(14, 165, 233, 0.2)' : 'rgba(100, 116, 139, 0.2)',
                  color: item.active ? '#38bdf8' : '#94a3b8',
                }}
              >
                {item.active ? 'EXTENDIDO' : 'RETRAÍDO'}
              </span>
            </div>
            <div style={styles.pistonSub}>
              Tag: <code>{item.key}</code> · Sensor: {item.sensor}
            </div>
          </div>
        ))}
      </div>

      <div style={styles.timestampBar}>
        Última lectura: <code>{data.timestamp || '--'}</code>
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
    marginBottom: '14px',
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
  svgContainer: {
    width: '100%',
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
    backgroundColor: '#0f172a',
    border: '1px solid',
    borderRadius: '8px',
    padding: '10px 12px',
    transition: 'border-color 0.2s ease',
  },
  pistonCardTop: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '4px',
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
  },
  pistonSub: {
    fontSize: '11px',
    color: '#64748b',
  },
  timestampBar: {
    marginTop: '12px',
    fontSize: '11px',
    color: '#64748b',
    textAlign: 'right',
  },
};

