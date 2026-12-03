import React from 'react';
import {
  EQUIPMENT as ALL_EQUIPMENT,
  EVIDENCE,
  EVIDENCE_LABELS,
  LINKS,
  SECTORS,
  STEPS,
  linkById,
} from './route.js';

const NODE_LAYOUT = {
  plc: { x: 62, y: 92, w: 150, h: 66 },
  'actuator-1': { x: 62, y: 174, w: 44, h: 52 },
  'actuator-2': { x: 114, y: 174, w: 44, h: 52 },
  'actuator-3': { x: 166, y: 174, w: 44, h: 52 },
  'router-ot': { x: 226, y: 92, w: 104, h: 66 },
  'router-enlace': { x: 226, y: 174, w: 104, h: 66 },
  switch: { x: 400, y: 88, w: 130, h: 66 },
  'ftd-ot': { x: 362, y: 180, w: 100, h: 66 },
  broker: { x: 478, y: 180, w: 100, h: 66 },
  'ftd-it': { x: 594, y: 136, w: 100, h: 66 },
  host: { x: 754, y: 88, w: 110, h: 66 },
  historian: { x: 754, y: 180, w: 110, h: 76 },
  sidecar: { x: 880, y: 136, w: 84, h: 66 },
  'cloud-firewall': { x: 988, y: 88, w: 100, h: 66 },
  'iot-core': { x: 988, y: 180, w: 100, h: 54 },
  'iot-rule': { x: 1098, y: 180, w: 100, h: 54 },
  lambda: { x: 988, y: 256, w: 100, h: 54 },
  dynamodb: { x: 1098, y: 256, w: 100, h: 54 },
  'cloud-api': { x: 1043, y: 332, w: 155, h: 54 },
  dashboard: { x: 1043, y: 408, w: 155, h: 58 },
};

const SECTOR_BOXES = {
  ot: { x: 28, y: 66, w: 324, h: 220 },
  idmz: { x: 366, y: 66, w: 342, h: 220 },
  it: { x: 724, y: 66, w: 252, h: 220 },
  cloud: { x: 974, y: 66, w: 300, h: 416 },
};

const center = (node) => ({ x: node.x + node.w / 2, y: node.y + node.h / 2 });

function linkPath(link) {
  const from = NODE_LAYOUT[link.from.equipmentId];
  const to = NODE_LAYOUT[link.to.equipmentId];
  if (!from || !to) return null;
  const a = center(from);
  const b = center(to);
  const midX = (a.x + b.x) / 2;
  const midY = (a.y + b.y) / 2;
  if (link.type === 'logical') {
    return `M ${a.x} ${a.y} Q ${midX} ${Math.min(a.y, b.y) - 30} ${b.x} ${b.y}`;
  }
  return `M ${a.x} ${a.y} L ${midX} ${a.y} L ${midX} ${b.y} L ${b.x} ${b.y}`;
}

function nodeTone(equipment) {
  if (equipment.kind === 'aws') return '#fbbf24';
  if (equipment.sector === 'ot') return '#38bdf8';
  if (equipment.sector === 'idmz') return '#a78bfa';
  if (equipment.sector === 'it') return '#34d399';
  return '#fbbf24';
}

function shortPorts(equipment) {
  return equipment.ports
    .slice(0, 3)
    .map((port) => port.label.split(' · ')[0])
    .join(' · ');
}

export default function Route2D({ view, stepIndex = 0, selectedId = null, focus = 'all', onSelect, onBack }) {
  const current = STEPS[Math.max(0, Math.min(stepIndex, STEPS.length - 1))];
  const activeLink = current?.linkId ? linkById(current.linkId) : null;
  const activeEquipment = current?.equipmentId || null;

  return (
    <div className="route-2d" data-testid="twin-route-2d">
      <div className="route-2d-banner">
        <strong>MAPA 2D DE RESPALDO</strong>
        <span>
          {view?.labels?.status || 'Sin lectura'} · La escena 3D no está disponible; el recorrido funcional sigue siendo legible.
        </span>
      </div>
      <svg viewBox="0 0 1300 500" role="img" aria-label="Mapa 2D del recorrido de la telemetría desde la celda OT hasta el dashboard">
        <defs>
          <pattern id="routeGrid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#17233a" strokeWidth="1" />
          </pattern>
          <marker id="routeArrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
            <path d="M 0 0 L 8 4 L 0 8 z" fill="#38bdf8" />
          </marker>
        </defs>
        <rect x="0" y="0" width="1300" height="500" rx="12" fill="#08111f" />
        <rect x="0" y="0" width="1300" height="500" rx="12" fill="url(#routeGrid)" />

        {SECTORS.map((sector) => {
          const box = SECTOR_BOXES[sector.id];
          return (
            <g key={sector.id}>
              <rect x={box.x} y={box.y} width={box.w} height={box.h} rx="10" fill={sector.color} opacity={focus === 'all' || focus === sector.id ? '0.065' : '0.025'} stroke={sector.color} strokeOpacity={focus === 'all' || focus === sector.id ? '0.35' : '0.16'} />
              <text x={box.x + 12} y={box.y + 20} fill={sector.color} fontSize="12" fontWeight="700" fontFamily="monospace">
                {sector.label} · {sector.title.toUpperCase()}
              </text>
              <text x={box.x + 12} y={box.y + 35} fill="#64748b" fontSize="9" fontFamily="monospace">
                {sector.detail}
              </text>
            </g>
          );
        })}

        {LINKS.map((link) => {
          const path = linkPath(link);
          if (!path) return null;
          const active = activeLink?.id === link.id;
          const pending = link.evidence === EVIDENCE.PENDING || link.portPending;
          return (
            <path
              key={link.id}
              d={path}
              fill="none"
              stroke={active ? '#38bdf8' : pending ? '#f59e0b' : link.type === 'logical' ? '#a78bfa' : '#64748b'}
              strokeWidth={active ? 3.2 : link.type === 'logical' ? 1.4 : 1.8}
              strokeDasharray={link.type === 'logical' || pending ? '5 4' : 'none'}
              opacity={active ? 1 : 0.62}
              markerEnd={active ? 'url(#routeArrow)' : undefined}
            />
          );
        })}

        {ALL_EQUIPMENT.map((equipment) => {
          const node = NODE_LAYOUT[equipment.id];
          if (!node) return null;
          const selected = selectedId === equipment.id;
          const active = activeEquipment === equipment.id;
          const tone = nodeTone(equipment);
          return (
            <g
              key={equipment.id}
              role="button"
              tabIndex="0"
              aria-label={`Inspeccionar ${equipment.label}`}
              onClick={() => onSelect?.(equipment.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSelect?.(equipment.id);
                }
              }}
              style={{ cursor: 'pointer' }}
              data-testid={`route-node-${equipment.id}`}
            >
              <rect
                x={node.x}
                y={node.y}
                width={node.w}
                height={node.h}
                rx="7"
                fill={active ? '#0b2d4a' : selected ? '#17233a' : '#0f172a'}
                stroke={active ? '#38bdf8' : selected ? '#fbbf24' : tone}
                strokeWidth={active || selected ? 2.2 : 1}
              />
              <text x={node.x + 8} y={node.y + 17} fill="#e2e8f0" fontSize="10.5" fontWeight="700" fontFamily="monospace">
                {equipment.label.length > 22 ? `${equipment.label.slice(0, 21)}…` : equipment.label}
              </text>
              <text x={node.x + 8} y={node.y + 31} fill="#94a3b8" fontSize="8.8" fontFamily="monospace">
                {equipment.role.length > 30 ? `${equipment.role.slice(0, 29)}…` : equipment.role}
              </text>
              {equipment.kind !== 'actuator' && (
                <text x={node.x + 8} y={node.y + 45} fill="#64748b" fontSize="8" fontFamily="monospace">
                  {shortPorts(equipment) || 'Servicio lógico'}
                </text>
              )}
              <circle cx={node.x + node.w - 9} cy={node.y + 10} r="3.2" fill={EVIDENCE_LABELS[equipment.evidence] ? tone : '#64748b'} />
              {(active || selected) && (
                <text x={node.x + 8} y={node.y + node.h - 7} fill={active ? '#7dd3fc' : '#fbbf24'} fontSize="7.6" fontFamily="monospace">
                  {active ? 'SALTO ACTIVO' : 'SELECCIONADO'}
                </text>
              )}
            </g>
          );
        })}

        <g transform="translate(34 448)">
          <text x="0" y="0" fill="#64748b" fontSize="9" fontFamily="monospace">
            LÍNEA SÓLIDA: CABLE / ENLACE FÍSICO
          </text>
          <line x1="0" y1="14" x2="210" y2="14" stroke="#64748b" strokeWidth="2" />
          <text x="232" y="0" fill="#64748b" fontSize="9" fontFamily="monospace">
            LÍNEA DISCONTINUA: TÚNEL, VLAN, BRIDGE O LLAMADA CLOUD
          </text>
          <line x1="232" y1="14" x2="560" y2="14" stroke="#a78bfa" strokeWidth="2" strokeDasharray="5 4" />
          <text x="582" y="0" fill="#fbbf24" fontSize="9" fontFamily="monospace">
            ÁMBAR: PUERTO POR CONFIRMAR
          </text>
          <line x1="582" y1="14" x2="750" y2="14" stroke="#f59e0b" strokeWidth="2" strokeDasharray="5 4" />
          <text x="772" y="0" fill="#94a3b8" fontSize="9" fontFamily="monospace">
            Trazado funcional · Los saltos intermedios no son observación directa.
          </text>
        </g>
      </svg>

      <div className="route-2d-footer">
        <span>
          Paso {Math.min(stepIndex + 1, STEPS.length)}/{STEPS.length}: <strong>{current?.title}</strong> · {current?.action}
        </span>
        {onBack && (
          <button type="button" onClick={onBack} className="route-button">
            Volver a la vista general
          </button>
        )}
      </div>
    </div>
  );
}
