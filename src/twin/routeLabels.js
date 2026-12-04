/**
 * TWIN-04.2 · rótulos primarios de las 20 instancias del recorrido.
 *
 * Solo presentación: una entrada por ID existente de `route.js`. El nombre
 * canónico completo sigue viviendo en el inspector; aquí va un nombre corto
 * inequívoco, en una o dos líneas, sin duplicar «Dashboard» en Cloud.
 * No crea IDs, enlaces ni pasos.
 */

const ENTRY = (lines, tone) => Object.freeze({ lines: Object.freeze(lines), tone });

export const EQUIPMENT_LABELS = Object.freeze({
  plc: ENTRY(['PLC S7-1500', 'CPU 1516-3 PN/DP'], '#7dd3fc'),

  'actuator-1': ENTRY(['Pistón 1', 'Actuador horizontal'], '#7dd3fc'),
  'actuator-2': ENTRY(['Pistón 2', 'Actuador vertical'], '#7dd3fc'),
  'actuator-3': ENTRY(['Pistón 3', 'Actuador vertical'], '#7dd3fc'),

  'router-ot': ENTRY(['Cisco 1841', 'Router OT'], '#c4b5fd'),
  'router-enlace': ENTRY(['Cisco 1841', 'Router Enlace'], '#c4b5fd'),
  switch: ENTRY(['Catalyst 2960', 'WS-C2960-24TT-L'], '#c4b5fd'),
  'ftd-ot': ENTRY(['Firepower 1010', 'FTD OT-IDMZ'], '#c4b5fd'),
  'ftd-it': ENTRY(['Firepower 1010', 'FTD IT-IDMZ'], '#c4b5fd'),
  broker: ENTRY(['Raspberry Pi 3', 'Broker Mosquitto'], '#c4b5fd'),

  host: ENTRY(['Host Omarchy', 'Hipervisor QEMU/KVM'], '#6ee7b7'),
  historian: ENTRY(['Historian · VM', 'SQLite + API local'], '#6ee7b7'),

  sidecar: ENTRY(['Exportador', 'Sidecar · diseño'], '#fcd34d'),
  'cloud-firewall': ENTRY(['Firewall IT–Cloud', 'Conducto · diseño'], '#fcd34d'),
  'iot-core': ENTRY(['AWS IoT Core', 'Ingesta mTLS'], '#fcd34d'),
  'iot-rule': ENTRY(['Regla IoT', 'Enrutamiento'], '#fcd34d'),
  lambda: ENTRY(['Lambda ingesta', 'Validación'], '#fcd34d'),
  dynamodb: ENTRY(['DynamoDB', 'Eventos cloud'], '#fcd34d'),
  'cloud-api': ENTRY(['API de dashboard', 'Servicio cloud'], '#fcd34d'),
  dashboard: ENTRY(['Monitor de revisión', 'Cliente local'], '#fcd34d'),
});

export function equipmentLabelLines(id) {
  return EQUIPMENT_LABELS[id]?.lines || ['Equipo', id || ''];
}

export function equipmentLabelTone(id) {
  return EQUIPMENT_LABELS[id]?.tone || '#cbd5e1';
}

/**
 * Caja aproximada del rótulo en píxeles CSS. La usa tanto el DOM (ancho/alto
 * fijos) como la colocación anticolisión, para que ambos midan lo mismo sin
 * leer `getBoundingClientRect` por frame.
 */
export function labelMetrics(lines) {
  const longest = Math.max(...lines.map((line) => line.length));
  return {
    width: Math.min(200, Math.max(96, Math.round(longest * 7) + 24)),
    height: lines.length > 1 ? 34 : 20,
  };
}
