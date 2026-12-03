import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EQUIPMENT,
  EVIDENCE,
  LINKS,
  SECTORS,
  STEPS,
  EVIDENCE_LABELS,
  equipmentById,
  linkById,
  linksForEquipment,
  nextStepIndex,
  isLastStep,
  routeStatusForView,
} from '../src/twin/route.js';

const equipmentIds = new Set(EQUIPMENT.map((item) => item.id));

test('el inventario cubre los cuatro sectores y los equipos exigidos', () => {
  assert.deepEqual(SECTORS.map((sector) => sector.id), ['ot', 'idmz', 'it', 'cloud']);
  for (const id of [
    'plc',
    'actuator-1',
    'actuator-2',
    'actuator-3',
    'router-ot',
    'router-enlace',
    'switch',
    'ftd-ot',
    'broker',
    'ftd-it',
    'host',
    'historian',
    'sidecar',
    'cloud-firewall',
    'iot-core',
    'iot-rule',
    'lambda',
    'dynamodb',
    'cloud-api',
    'dashboard',
  ]) {
    assert.ok(equipmentIds.has(id), `falta ${id}`);
  }
  assert.equal(equipmentById('s7-1200'), null, 'el S7-1200 no debe dibujarse sin confirmar');
});

test('cada enlace apunta a equipos y puertos representados', () => {
  for (const link of LINKS) {
    assert.ok(equipmentIds.has(link.from.equipmentId), `${link.id}: origen inexistente`);
    assert.ok(equipmentIds.has(link.to.equipmentId), `${link.id}: destino inexistente`);
    for (const endpoint of [link.from, link.to]) {
      if (!endpoint.portId) continue;
      const equipment = equipmentById(endpoint.equipmentId);
      assert.ok(
        equipment.ports.some((port) => port.id === endpoint.portId),
        `${link.id}: puerto ${endpoint.portId} no representado en ${endpoint.equipmentId}`,
      );
    }
    assert.ok(link.evidence in EVIDENCE_LABELS, `${link.id}: evidencia inválida`);
    assert.ok(['physical', 'logical'].includes(link.type), `${link.id}: tipo inválido`);
  }
});

test('cada paso usa un equipo y un enlace existentes, sin inventar saltos', () => {
  assert.equal(STEPS.length, 19);
  for (const step of STEPS) {
    assert.ok(equipmentIds.has(step.equipmentId), `${step.id}: equipo inválido`);
    if (step.linkId) assert.ok(linkById(step.linkId), `${step.id}: enlace inválido`);
    assert.ok(step.evidence in EVIDENCE_LABELS, `${step.id}: evidencia inválida`);
  }
  assert.equal(STEPS[0].equipmentId, 'plc');
  assert.equal(STEPS.at(-1).equipmentId, 'dashboard');
  assert.equal(STEPS.at(-1).title, 'Visualizar');
});

test('el puerto de la Pi queda explícitamente por confirmar', () => {
  const piLink = linkById('switch-pi');
  assert.ok(piLink);
  assert.equal(piLink.evidence, EVIDENCE.PENDING);
  assert.equal(piLink.portPending, true);
  assert.equal(equipmentById('broker').ports[0].evidence, EVIDENCE.PENDING);
  assert.match(piLink.detail, /Por confirmar/i);
});

test('la capa lógica mantiene VLAN, túnel, MQTT y llamadas cloud separadas', () => {
  const overlayIds = LINKS.filter((link) => link.overlay).map((link) => link.id);
  assert.deepEqual(
    overlayIds,
    ['vlan30-overlay', 'vlan10-overlay', 'vlan20-overlay', 'mqtt-overlay'],
  );
  assert.ok(linkById('tunnel').type === 'logical');
  assert.ok(linkById('cloud-firewall-iot').type === 'logical');
  assert.ok(linkById('host-historian').type === 'logical');
});

test('los enlaces se pueden enumerar por equipo y el rail de pasos avanza', () => {
  assert.ok(linksForEquipment('switch').length >= 6);
  assert.equal(nextStepIndex(0), 1);
  assert.equal(nextStepIndex(STEPS.length - 1), STEPS.length - 1);
  assert.equal(isLastStep(STEPS.length - 1), true);
  assert.equal(isLastStep(0), false);
});

test('la procedencia se deriva del modo de la vista, sin inventar una lectura', () => {
  assert.equal(routeStatusForView(null).label, 'Sin lectura');
  assert.equal(routeStatusForView({ mode: 'simulation' }).label, 'Lectura simulada');
  assert.equal(routeStatusForView({ mode: 'manual' }).label, 'Prueba manual');
  assert.equal(routeStatusForView({ mode: 'offline' }).label, 'Consulta interrumpida');
});

test('el modelo público no contiene direcciones internas, MAC ni seriales', () => {
  const text = JSON.stringify({ EQUIPMENT, LINKS, STEPS });
  assert.doesNotMatch(text, /\b(?:\d{1,3}\.){3}\d{1,3}\b/, 'IPv4 interna');
  assert.doesNotMatch(text, /\b(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\b/i, 'MAC');
  assert.doesNotMatch(text, /serial\s*[:=]/i, 'serial');
});
