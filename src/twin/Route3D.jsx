import React, { useEffect, useRef, useState } from 'react';
import {
  AmbientLight,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Clock,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Fog,
  GridHelper,
  Group,
  HemisphereLight,
  Line,
  LineDashedMaterial,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OrthographicCamera,
  PlaneGeometry,
  PointLight,
  Raycaster,
  RingGeometry,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EQUIPMENT, LINKS, equipmentById, stepAt } from './route.js';
import {
  CAMERA_DIRECTION,
  CAMERA_DISTANCE,
  LAYOUT_BOUNDS,
  TERRACES,
  equipmentPose,
  fitIsometricCamera,
  layoutCenter,
} from './routeLayout.js';
import {
  equipmentLabelLines,
  equipmentLabelTone,
  labelMetrics,
} from './routeLabels.js';
import { buildCisco1841 } from './hardware/cisco1841.js';
import { buildCatalyst2960 } from './hardware/catalyst2960.js';
import { buildFirepower1010 } from './hardware/firepower1010.js';

const ANCHOR_HEIGHT = {
  plc: 1.5,
  actuator: 1.4,
  host: 1.6,
  historian: 1.5,
  sidecar: 0.6,
  aws: 0.6,
  dashboard: 1.5,
};

const LINK_LABEL_IDS = new Set([
  'tunnel',
  'host-historian',
  'historian-sidecar',
  'cloud-firewall-iot',
  'api-dashboard',
  'vlan10-overlay',
  'vlan20-overlay',
  'mqtt-overlay',
]);

const LABEL_MARGIN = 8;

const clampValue = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

const boxesOverlap = (a, b) =>
  a.left < b.left + b.width &&
  a.left + a.width > b.left &&
  a.top < b.top + b.height &&
  a.top + a.height > b.top;

function makeLabel(text, color = '#cbd5e1', options = {}) {
  const width = options.width || 512;
  const height = options.height || 112;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = options.background || 'rgba(8, 16, 31, 0.78)';
  const radius = 14;
  ctx.beginPath();
  ctx.moveTo(radius, 0);
  ctx.arcTo(width, 0, width, height, radius);
  ctx.arcTo(width, height, 0, height, radius);
  ctx.arcTo(0, height, 0, 0, radius);
  ctx.arcTo(0, 0, width, 0, radius);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.font = `600 ${options.fontSize || 42}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, width / 2, height / 2 + 1, width - 30);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  const material = new SpriteMaterial({ map: texture, transparent: true, depthTest: options.depthTest ?? false, depthWrite: false });
  const sprite = new Sprite(material);
  sprite.renderOrder = 10;
  const aspect = width / height;
  const scale = options.scale || 2.3;
  sprite.scale.set(scale, scale / aspect, 1);
  return sprite;
}

function box(group, size, position, material) {
  const mesh = new Mesh(new BoxGeometry(...size), material);
  mesh.position.set(...position);
  group.add(mesh);
  return mesh;
}

function cylinder(group, radiusTop, radiusBottom, height, position, material, segments = 18) {
  const mesh = new Mesh(new CylinderGeometry(radiusTop, radiusBottom, height, segments), material);
  mesh.position.set(...position);
  group.add(mesh);
  return mesh;
}

function baseMaterials() {
  return {
    metal: new MeshStandardMaterial({ color: 0x475569, metalness: 0.72, roughness: 0.32 }),
    lightMetal: new MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.8, roughness: 0.24 }),
    dark: new MeshStandardMaterial({ color: 0x111c31, metalness: 0.35, roughness: 0.65 }),
    black: new MeshStandardMaterial({ color: 0x020617, metalness: 0.2, roughness: 0.8 }),
    cyan: new MeshStandardMaterial({ color: 0x0ea5e9, emissive: 0x075985, emissiveIntensity: 0.45, metalness: 0.4, roughness: 0.35 }),
    green: new MeshStandardMaterial({ color: 0x10b981, emissive: 0x064e3b, emissiveIntensity: 0.4, metalness: 0.3, roughness: 0.4 }),
    amber: new MeshStandardMaterial({ color: 0xf59e0b, emissive: 0x78350f, emissiveIntensity: 0.35, metalness: 0.3, roughness: 0.45 }),
    violet: new MeshStandardMaterial({ color: 0xa78bfa, emissive: 0x4c1d95, emissiveIntensity: 0.35, metalness: 0.3, roughness: 0.45 }),
    pcb: new MeshStandardMaterial({ color: 0x0f5132, metalness: 0.15, roughness: 0.7 }),
    glass: new MeshStandardMaterial({ color: 0x0f172a, emissive: 0x0284c7, emissiveIntensity: 0.1, transparent: true, opacity: 0.55, metalness: 0.1, roughness: 0.2 }),
  };
}

/**
 * PLC CPU 1516-3 PN/DP (6ES7516-3AN00-0AB0 · 70×129×147 mm).
 * Escala 0.009 (≈1.6× la de los Cisco) para que el módulo siga legible en la
 * vista general; una sola escala para todo el chasis. Perfil DIN trasero,
 * frontal abatible y pantalla de ~61 mm de diagonal. Sin módulos de E/S
 * inventados.
 */
function plcModel(materials, group) {
  const S = 0.009;
  const W = 70 * S;
  const D = 129 * S;
  const H = 147 * S;
  const front = D / 2;

  box(group, [W + 0.24, 0.07, 0.05], [0, 0.075, -front - 0.012], materials.lightMetal);
  box(group, [W, H, D - 0.03], [0, H / 2, 0], materials.dark);
  // Frontal abatible, ligeramente separado del cuerpo.
  box(group, [W - 0.02, H - 0.10, 0.02], [0, H / 2 - 0.02, front - 0.004], materials.metal);
  box(group, [W - 0.06, 0.012, 0.012], [0, H - 0.05, front + 0.006], materials.black);
  // Pantalla.
  box(group, [W * 0.76, 0.30, 0.012], [0, H - 0.27, front + 0.008], materials.black);
  box(group, [W * 0.60, 0.17, 0.006], [0, H - 0.27, front + 0.016], materials.cyan);
  // Uniones verticales del frontal y rejilla superior.
  for (let i = 0; i < 2; i += 1) {
    box(group, [0.008, H - 0.34, 0.006], [-W * 0.22 + i * W * 0.44, H / 2 - 0.06, front + 0.012], materials.black);
  }
  for (let i = 0; i < 4; i += 1) {
    box(group, [W * 0.06, 0.006, 0.05], [-W * 0.24 + i * W * 0.16, H + 0.002, -D * 0.2], materials.black);
  }
  // X1 P1 en el frontal inferior.
  box(group, [0.085, 0.055, 0.012], [0, 0.22, front + 0.012], materials.dark);
  box(group, [0.062, 0.032, 0.006], [0, 0.22, front + 0.02], materials.black);

  return {
    height: H,
    labelAnchor: [0, H + 0.24, 0],
    ports: { x1p1: [0, 0.22, front + 0.03] },
  };
}

/**
 * Actuador neumático representativo. El grupo interno `drive` se orienta para
 * el actuador horizontal (eje local +Y → +X) sin tocar la animación del
 * vástago, que sigue trabajando en coordenadas locales. Soporte y collar se
 * conservan.
 */
function actuatorModel(materials, group, equipment, pose) {
  const horizontal = equipment.id === 'actuator-1';
  const accent = equipment.id === 'actuator-3' ? materials.amber : materials.cyan;

  box(group, horizontal ? [1.9, 0.08, 0.66] : [0.72, 0.08, 0.72], [horizontal ? 0.35 : 0, 0.04, 0], materials.dark);
  if (horizontal) {
    box(group, [0.18, 0.30, 0.34], [0.12, 0.23, 0], materials.metal);
  }

  const drive = new Group();
  group.add(drive);
  if (horizontal) {
    drive.position.set(-0.55, 0.52, 0);
    drive.rotation.z = -Math.PI / 2;
  }

  const body = cylinder(drive, 0.28, 0.28, 1.25, [0, 0.75, 0], materials.metal, 18);
  const capTop = cylinder(drive, 0.3, 0.3, 0.08, [0, 1.4, 0], accent, 18);
  const capBottom = cylinder(drive, 0.3, 0.3, 0.08, [0, 0.08, 0], accent, 18);
  const rod = cylinder(drive, 0.1, 0.1, 0.95, [0, 1.9, 0], materials.lightMetal, 12);
  const rodTip = cylinder(drive, 0.16, 0.16, 0.1, [0, 2.3, 0], materials.lightMetal, 14);
  const collar = cylinder(drive, 0.16, 0.16, 0.08, [0, 1.55, 0], materials.dark, 14);

  const extended = pose === 'extended';
  const unknown = pose === 'unknown';
  const initialScale = extended ? 1.58 : 0.65;
  rod.visible = !unknown;
  rodTip.visible = !unknown;
  rod.material.transparent = unknown;
  rod.material.opacity = unknown ? 0.25 : 1;
  rod.userData.motion = extended ? 1 : 0;
  rod.scale.y = initialScale;
  rod.position.y = 1.05 + 0.475 * initialScale;
  rodTip.position.y = 1.05 + 0.95 * initialScale;
  body.scale.y = 1;
  capTop.position.y = 1.4;
  capBottom.position.y = 0.08;
  collar.position.y = 1.55;

  return {
    height: horizontal ? 0.95 : 2.4,
    labelAnchor: [0, horizontal ? 1.15 : 2.55, 0],
    ports: {},
    rod,
    rodTip,
    body,
    capTop,
    capBottom,
    collar,
  };
}

/** Raspberry Pi 3: PCB verde pequeña con conectores metálicos, sin caja. */
function piModel(materials, group) {
  box(group, [0.86, 0.022, 0.62], [0, 0.05, 0], materials.pcb);
  box(group, [0.30, 0.05, 0.26], [0.12, 0.086, -0.02], materials.dark);
  box(group, [0.34, 0.06, 0.10], [-0.22, 0.09, 0.22], materials.lightMetal);
  box(group, [0.20, 0.06, 0.14], [0.22, 0.09, 0.20], materials.lightMetal);
  box(group, [0.12, 0.07, 0.10], [-0.34, 0.095, -0.18], materials.lightMetal);
  box(group, [0.30, 0.014, 0.05], [0.02, 0.072, -0.27], materials.black);
  for (let i = 0; i < 4; i += 1) {
    box(group, [0.026, 0.08, 0.026], [-0.36 + i * 0.13, 0.11, -0.10], materials.lightMetal);
  }
  box(group, [0.03, 0.02, 0.03], [-0.34, 0.076, 0.24], materials.green);
  return {
    height: 0.16,
    labelAnchor: [0, 0.42, 0],
    ports: { eth0: [0.30, 0.09, 0.22] },
  };
}

/** Host físico: una sola carcasa de hipervisor. */
function hostModel(materials, group) {
  box(group, [0.9, 2.7, 0.9], [0, 1.35, 0], materials.dark);
  box(group, [0.72, 0.7, 0.04], [0, 1.78, 0.47], materials.black);
  box(group, [0.55, 0.03, 0.02], [0, 1.78, 0.5], materials.cyan);
  box(group, [0.56, 0.16, 0.03], [0, 1.18, 0.47], materials.metal);
  for (let i = 0; i < 4; i += 1) {
    box(group, [0.08, 0.08, 0.02], [-0.24 + i * 0.16, 0.62, 0.47], i === 0 ? materials.green : materials.metal);
  }
  return {
    height: 2.7,
    labelAnchor: [0, 3.0, 0],
    ports: { nic20: [0, 1.2, 0.49] },
  };
}

/**
 * VM historian: tarjeta lógica anidada en el borde del host. Sin patas, sin
 * chasis propio y sin puertos físicos; SQLite y API son piezas planas dentro
 * de la tarjeta y conservan el ID `historian`.
 */
function historianModel(materials, group) {
  box(group, [0.72, 0.46, 0.05], [0.34, 1.32, 0], materials.glass);
  box(group, [0.60, 0.36, 0.012], [0.34, 1.32, 0.032], materials.black);
  box(group, [0.22, 0.10, 0.01], [0.22, 1.24, 0.042], materials.violet);
  box(group, [0.22, 0.10, 0.01], [0.46, 1.42, 0.042], materials.green);
  box(group, [0.06, 0.02, 0.01], [0.34, 1.10, 0.042], materials.cyan);
  return {
    height: 1.6,
    labelAnchor: [0.34, 1.72, 0],
    ports: {
      virtio: [0.34, 1.32, 0.05],
      api: [0.46, 1.42, 0.06],
      sqlite: [0.22, 1.24, 0.06],
    },
  };
}

/** Salida de diseño del exportador: hoja baja, distinta de las fichas AWS. */
function sidecarModel(materials, group) {
  box(group, [0.78, 0.05, 0.52], [0, 0.30, 0], materials.dark);
  box(group, [0.64, 0.018, 0.40], [0.02, 0.345, 0.02], materials.lightMetal);
  box(group, [0.06, 0.30, 0.06], [-0.30, 0.15, 0], materials.amber);
  box(group, [0.30, 0.014, 0.04], [0.08, 0.36, 0.22], materials.amber);
  return {
    height: 0.4,
    labelAnchor: [0, 0.62, 0],
    ports: { out: [0.28, 0.36, 0.16] },
  };
}

/** Firewall IT–Cloud de diseño: compuerta lógica, no un Firepower. */
function cloudFirewallModel(materials, group) {
  box(group, [0.06, 1.1, 0.06], [-0.42, 0.55, 0], materials.amber);
  box(group, [0.06, 1.1, 0.06], [0.42, 0.55, 0], materials.amber);
  box(group, [0.90, 0.02, 0.06], [0, 1.08, 0], materials.amber);
  box(group, [0.78, 0.80, 0.01], [0, 0.60, 0], materials.glass);
  box(group, [0.02, 0.76, 0.02], [0, 0.60, 0.02], materials.amber);
  return {
    height: 1.1,
    labelAnchor: [0, 1.32, 0],
    ports: { in: [0, 0.60, 0.08] },
  };
}

/**
 * Servicio AWS: ficha plana, sin chasis, LEDs ni conectores. El perfil del
 * icono distingue ingesta, regla, función, almacenamiento y API.
 */
function awsModel(materials, group, equipment) {
  const accent =
    equipment.id === 'dynamodb' ? materials.amber : equipment.id === 'lambda' ? materials.violet : materials.cyan;
  const id = equipment.id;

  box(group, [1.12, 0.05, 0.66], [0, 0.06, 0], materials.dark);
  box(group, [1.02, 0.012, 0.56], [0, 0.094, 0], materials.black);

  if (id === 'iot-core') {
    for (let i = 0; i < 3; i += 1) {
      box(group, [0.36 - i * 0.10, 0.02, 0.30 - i * 0.07], [0, 0.105 + i * 0.004, 0.10], accent);
    }
  } else if (id === 'iot-rule') {
    box(group, [0.30, 0.02, 0.05], [0.02, 0.105, 0.10], accent);
    box(group, [0.16, 0.02, 0.05], [0.14, 0.105, -0.06], accent);
    box(group, [0.16, 0.02, 0.05], [-0.10, 0.105, -0.06], accent);
  } else if (id === 'lambda') {
    box(group, [0.05, 0.02, 0.34], [0, 0.105, 0.02], accent);
    box(group, [0.22, 0.02, 0.05], [0.08, 0.105, 0.18], accent);
    box(group, [0.22, 0.02, 0.05], [0.08, 0.105, -0.14], accent);
  } else if (id === 'dynamodb') {
    for (let i = 0; i < 3; i += 1) {
      box(group, [0.46, 0.014, 0.30], [0, 0.108 + i * 0.026, 0.06], i === 2 ? accent : materials.metal);
    }
  } else {
    box(group, [0.04, 0.02, 0.34], [-0.16, 0.105, 0], accent);
    box(group, [0.28, 0.02, 0.04], [-0.03, 0.105, 0.15], accent);
    box(group, [0.28, 0.02, 0.04], [-0.03, 0.105, -0.15], accent);
  }

  return { height: 0.18, labelAnchor: [0, 0.34, 0], ports: {} };
}

/** Monitor de revisión local: pantalla, no un equipo de la celda. */
function dashboardModel(materials, group) {
  box(group, [0.2, 0.9, 0.2], [0, 0.45, 0], materials.metal);
  box(group, [1.45, 0.9, 0.12], [0, 1.4, 0], materials.dark);
  box(group, [1.28, 0.72, 0.02], [0, 1.4, 0.08], materials.black);
  box(group, [0.3, 0.05, 0.02], [0, 1.62, 0.1], materials.cyan);
  box(group, [0.55, 0.04, 0.02], [0, 1.48, 0.1], materials.green);
  box(group, [0.7, 0.04, 0.02], [0, 1.35, 0.1], materials.violet);
  box(group, [0.4, 0.04, 0.02], [0, 1.22, 0.1], materials.amber);
  return { height: 1.9, labelAnchor: [0, 2.1, 0], ports: {} };
}

function buildEquipment(equipment, materials, view) {
  const pose = equipmentPose(equipment);
  const group = new Group();
  group.position.set(pose.x, pose.y, pose.z);
  group.name = equipment.id;
  group.userData.equipmentId = equipment.id;
  group.userData.terraceId = pose.terraceId;

  let model;
  if (equipment.kind === 'router') {
    model = buildCisco1841(group, box, materials);
    // El 1841 tiene el I/O en la trasera (-Z): giro 180° para que la cámara
    // isométrica lo vea de frente. Sin espejo: solo rotación.
    group.rotation.y = Math.PI;
  } else if (equipment.kind === 'switch') {
    // El Catalyst ya expone su frente de 24+2 RJ45 hacia +Z (cámara).
    model = buildCatalyst2960(group, box, materials);
  } else if (equipment.kind === 'firewall' && equipment.id !== 'cloud-firewall') {
    model = buildFirepower1010(group, box, materials);
    group.rotation.y = Math.PI;
  } else {
    switch (equipment.kind) {
      case 'plc':
        model = plcModel(materials, group);
        break;
      case 'actuator':
        model = actuatorModel(
          materials,
          group,
          equipment,
          view?.pistons?.[`piston${equipment.id.slice(-1)}_act`] || 'unknown',
        );
        break;
      case 'firewall':
        model = cloudFirewallModel(materials, group);
        break;
      case 'pi':
        model = piModel(materials, group);
        break;
      case 'host':
        model = hostModel(materials, group);
        break;
      case 'historian':
        model = historianModel(materials, group);
        break;
      case 'sidecar':
        model = sidecarModel(materials, group);
        break;
      case 'aws':
        model = awsModel(materials, group, equipment);
        break;
      case 'dashboard':
        model = dashboardModel(materials, group);
        break;
      default:
        model = { height: 1, labelAnchor: [0, 1.3, 0], ports: {} };
    }
  }

  const height = model?.height || 1;
  const anchor = model?.labelAnchor || [0, height + (ANCHOR_HEIGHT[equipment.kind] || 0.4), 0];
  group.userData.labelAnchor = new Vector3(...anchor);
  group.userData.height = height;
  group.userData.ports = model?.ports || null;

  group.traverse((object) => {
    object.userData.equipmentId = equipment.id;
    if (object.isMesh) {
      object.castShadow = false;
      object.receiveShadow = false;
    }
  });
  return { group, model };
}

/** Punto de puerto en coordenadas mundo, ya rotado con su chasis. */
function portPoint(equipment, portId, portWorld) {
  const world = portWorld?.get(`${equipment.id}|${portId}`);
  if (world) return world.clone();
  const base = equipmentPose(equipment);
  return new Vector3(base.x, base.y + (ANCHOR_HEIGHT[equipment.kind] || 1.2), base.z);
}

function linkCurve(link, portWorld) {
  const from = equipmentById(link.from.equipmentId);
  const to = equipmentById(link.to.equipmentId);
  if (!from || !to) return null;
  const start = portPoint(from, link.from.portId, portWorld);
  const end = portPoint(to, link.to.portId, portWorld);
  const logical = link.type === 'logical';
  const mid = start.clone().add(end).multiplyScalar(0.5);
  mid.y += logical ? 1.25 : 0.22;
  mid.z += logical ? -0.55 : 0;
  return new CatmullRomCurve3([start, mid, end], false, 'centripetal', 0.35);
}

function addLink(scene, link, materials, portWorld) {
  const curve = linkCurve(link, portWorld);
  if (!curve) return null;
  if (link.type === 'physical' && !link.portPending) {
    const geometry = new TubeGeometry(curve, 32, 0.035, 6, false);
    const material = new MeshStandardMaterial({
      color: 0x64748b,
      metalness: 0.35,
      roughness: 0.45,
      emissive: 0x000000,
      transparent: true,
      opacity: 0.9,
    });
    const mesh = new Mesh(geometry, material);
    scene.add(mesh);
    return { link, curve, mesh, material, type: 'tube', baseColor: 0x64748b, baseOpacity: 0.9 };
  }

  const points = curve.getPoints(72);
  const geometry = new BufferGeometry().setFromPoints(points);
  const color = link.portPending ? 0xf59e0b : link.overlay ? 0x38bdf8 : 0xa78bfa;
  const material = new LineDashedMaterial({
    color,
    dashSize: link.overlay ? 0.1 : 0.16,
    gapSize: link.overlay ? 0.12 : 0.12,
    transparent: true,
    opacity: link.overlay ? 0.48 : 0.82,
    linewidth: 1,
  });
  const line = new Line(geometry, material);
  if (typeof line.computeLineDistances === 'function') line.computeLineDistances();
  scene.add(line);
  return { link, curve, mesh: line, material, type: 'line', baseColor: color, baseOpacity: link.overlay ? 0.48 : 0.82 };
}

export default function Route3D({ view, stepIndex = 0, selectedId = null, focus = 'all', onSelect, onError }) {
  const hostRef = useRef(null);
  const viewRef = useRef(view);
  const stepRef = useRef(stepIndex);
  const selectedRef = useRef(selectedId);
  const focusRef = useRef(focus);
  const apiRef = useRef(null);
  const onSelectRef = useRef(onSelect);
  const onErrorRef = useRef(onError);
  const labelNodes = useRef({});
  const guideNodes = useRef({});
  // null = comportamiento automático por foco; true/false = elección del usuario.
  const [namesOverride, setNamesOverride] = useState(null);
  const namesRef = useRef(null);

  useEffect(() => { viewRef.current = view; }, [view]);
  useEffect(() => { stepRef.current = stepIndex; }, [stepIndex]);
  useEffect(() => { selectedRef.current = selectedId; }, [selectedId]);
  useEffect(() => {
    focusRef.current = focus;
    apiRef.current?.applyFocus(focus);
    // La preferencia de nombres no cruza de una bahía a otra: al cambiar de
    // foco se vuelve al comportamiento automático (visibles en foco, ocultos
    // en la vista general).
    setNamesOverride(null);
  }, [focus]);
  useEffect(() => { namesRef.current = namesOverride; }, [namesOverride]);
  useEffect(() => { onSelectRef.current = onSelect; }, [onSelect]);
  useEffect(() => { onErrorRef.current = onError; }, [onError]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    let renderer;
    let scene;
    let camera;
    let controls;
    let raf = 0;
    let resizeObserver;
    let resizeHandler;
    let lostHandler;
    let pointerDown = null;
    let pointerDownHandler = null;
    let pointerUpHandler = null;
    let disposed = false;
    let marker = null;
    let markerMaterial = null;
    let viewWidth = 800;
    let viewHeight = 520;
    const clock = new Clock();
    const raycaster = new Raycaster();
    const pointer = new Vector2();
    const equipmentGroups = new Map();
    const linkVisuals = new Map();
    const actuatorRods = new Map();
    const portWorld = new Map();
    const terraceLabels = [];
    const rings = [];
    let lastHighlightKey = '';
    let animationTime = 0;
    const lastPlacement = {
      x: Number.NaN,
      y: Number.NaN,
      z: Number.NaN,
      zoom: Number.NaN,
      width: 0,
      height: 0,
      modeKey: '',
    };

    const disposeMaterial = (material) => {
      if (!material) return;
      for (const value of Object.values(material)) {
        if (value && value.isTexture) value.dispose();
      }
      material.dispose();
    };

    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      apiRef.current = null;
      cancelAnimationFrame(raf);
      if (controls) controls.dispose();
      if (resizeObserver) resizeObserver.disconnect();
      if (resizeHandler) window.removeEventListener('resize', resizeHandler);
      if (renderer?.domElement && lostHandler) renderer.domElement.removeEventListener('webglcontextlost', lostHandler);
      if (renderer?.domElement && pointerDownHandler) renderer.domElement.removeEventListener('pointerdown', pointerDownHandler);
      if (renderer?.domElement && pointerUpHandler) renderer.domElement.removeEventListener('pointerup', pointerUpHandler);
      if (scene) {
        scene.traverse((object) => {
          if (object.geometry) object.geometry.dispose();
          if (Array.isArray(object.material)) object.material.forEach(disposeMaterial);
          else if (object.material) disposeMaterial(object.material);
        });
      }
      if (renderer) {
        renderer.dispose();
        if (typeof renderer.forceContextLoss === 'function') renderer.forceContextLoss();
        if (renderer.domElement?.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
      }
    };

    const hideLabel = (equipmentId) => {
      const node = labelNodes.current?.[equipmentId];
      if (node) {
        node.style.opacity = '0';
        node.style.visibility = 'hidden';
      }
      const guide = guideNodes.current?.[equipmentId];
      if (guide) guide.setAttribute('opacity', '0');
    };

    /**
     * Coloca las etiquetas DOM proyectando su anclaje 3D. Solo se llama
     * cuando cambia la cámara, el tamaño del lienzo, el foco o el estado de
     * nombres: no hay lecturas de layout ni setState por frame.
     */
    const placeLabels = (width, height) => {
      if (!width || !height) return;
      const mode = focusRef.current || 'all';
      // En foco de bahía el rótulo de cada equipo está visible por defecto; el
      // botón permite ocultarlo. En la vista general los nombres están ocultos
      // por defecto para no tapar el recorrido activo.
      const namesOn = mode === 'all' ? namesRef.current === true : namesRef.current !== false;
      camera.updateMatrixWorld();
      scene.updateMatrixWorld(true);
      const perTerrace = new Map();

      for (const [equipmentId, group] of equipmentGroups.entries()) {
        const node = labelNodes.current?.[equipmentId];
        if (!node) continue;
        const inFocus = mode !== 'all' && group.userData.terraceId === mode;
        const visible = namesOn && (mode === 'all' || inFocus);
        if (!visible) {
          hideLabel(equipmentId);
          continue;
        }
        const anchor = (group.userData.labelAnchor || new Vector3(0, 1.3, 0)).clone();
        group.localToWorld(anchor);
        const projected = anchor.project(camera);
        if (projected.z < -1 || projected.z > 1) {
          hideLabel(equipmentId);
          continue;
        }
        const px = (projected.x * 0.5 + 0.5) * width;
        const py = (-projected.y * 0.5 + 0.5) * height;
        const lines = equipmentLabelLines(equipmentId);
        const metrics = labelMetrics(lines);
        const terraceId = group.userData.terraceId;
        if (!perTerrace.has(terraceId)) perTerrace.set(terraceId, []);
        perTerrace.get(terraceId).push({
          equipmentId,
          node,
          guide: guideNodes.current?.[equipmentId] || null,
          px,
          py,
          width: metrics.width,
          height: metrics.height,
        });
      }

      // En vista general todas las etiquetas compiten por la misma pantalla:
      // se resuelven juntas. En foco, cada bahía se ordena por separado.
      const resolveGroups =
        mode === 'all'
          ? [['__all', Array.from(perTerrace.values()).flat(), terraceLabels]]
          : Array.from(perTerrace.entries()).map(([terraceId, items]) => [
              terraceId,
              items,
              terraceLabels.filter((entry) => entry.terraceId === terraceId),
            ]);

      for (const [, items, titles] of resolveGroups) {
        const obstacles = [];
        for (const title of titles) {
          const projectedTitle = title.sprite.position.clone().project(camera);
          if (projectedTitle.z > -1 && projectedTitle.z < 1) {
            const tx = (projectedTitle.x * 0.5 + 0.5) * width;
            const ty = (-projectedTitle.y * 0.5 + 0.5) * height;
            obstacles.push({ left: tx - 100, top: ty - 16, width: 200, height: 32 });
          }
        }

        const placed = obstacles.slice();
        items.sort((a, b) => a.py - b.py);
        for (const item of items) {
          let left = clampValue(item.px - item.width / 2, LABEL_MARGIN, width - LABEL_MARGIN - item.width);
          let top = clampValue(item.py - item.height - 10, LABEL_MARGIN, height - LABEL_MARGIN - item.height);

          for (let pass = 0; pass < 24; pass += 1) {
            const collision = placed.find((box2) =>
              boxesOverlap({ left, top, width: item.width, height: item.height }, box2),
            );
            if (!collision) break;
            top = collision.top + collision.height + 4;
            if (top + item.height > height - LABEL_MARGIN) {
              top = height - LABEL_MARGIN - item.height;
              for (let back = 0; back < 16; back += 1) {
                const below = placed.find((box2) =>
                  boxesOverlap({ left, top, width: item.width, height: item.height }, box2),
                );
                if (!below) break;
                top = below.top - item.height - 4;
              }
              break;
            }
          }

          item.left = Math.round(left);
          item.top = Math.round(clampValue(top, LABEL_MARGIN, height - LABEL_MARGIN - item.height));
          placed.push({ left: item.left, top: item.top, width: item.width, height: item.height });
        }

        for (const item of items) {
          item.node.style.transform = `translate3d(${item.left}px, ${item.top}px, 0)`;
          item.node.style.opacity = '1';
          item.node.style.visibility = 'visible';
          if (item.guide) {
            const cx = item.left + item.width / 2;
            const cy = item.top + item.height + 2;
            const distance = Math.hypot(item.px - cx, item.py - cy);
            if (distance > 14) {
              item.guide.setAttribute('x1', cx.toFixed(1));
              item.guide.setAttribute('y1', cy.toFixed(1));
              item.guide.setAttribute('x2', item.px.toFixed(1));
              item.guide.setAttribute('y2', item.py.toFixed(1));
              item.guide.setAttribute('opacity', '0.5');
            } else {
              item.guide.setAttribute('opacity', '0');
            }
          }
        }
      }
    };

    const applyHighlights = () => {
      const currentStep = stepAt(stepRef.current);
      const activeEquipment = currentStep?.equipmentId || null;
      const activeLink = currentStep?.linkId || null;
      const selected = selectedRef.current;
      const key = `${stepRef.current}|${selected || ''}|${focusRef.current}`;
      if (key === lastHighlightKey) return;
      lastHighlightKey = key;

      for (const item of linkVisuals.values()) {
        const active = item.link.id === activeLink;
        if (item.label) item.label.visible = active;
        const dim = activeLink && !active ? 0.22 : 0.65;
        if (item.type === 'tube') {
          item.material.color.setHex(active ? 0x38bdf8 : item.baseColor);
          item.material.emissive.setHex(active ? 0x0284c7 : 0x000000);
          item.material.emissiveIntensity = active ? 0.8 : 0;
          item.material.opacity = active ? 1 : item.baseOpacity * dim;
        } else {
          item.material.color.setHex(active ? 0xfbbf24 : item.baseColor);
          item.material.opacity = active ? 1 : item.baseOpacity * dim;
        }
      }

      for (const ring of rings) {
        const isSelected = ring.userData.ringType === 'selected' && selected === ring.userData.equipmentId;
        const isActive = ring.userData.ringType === 'active' && activeEquipment === ring.userData.equipmentId;
        ring.visible = isSelected || isActive;
        ring.material.color.setHex(isActive ? 0x38bdf8 : 0xfbbf24);
        ring.material.opacity = isSelected ? 0.95 : 0.7;
      }

      if (marker) {
        const active = linkVisuals.get(activeLink);
        marker.visible = Boolean(active);
        if (active) {
          markerMaterial.color.setHex(active.link.type === 'logical' ? 0xfbbf24 : 0x38bdf8);
          markerMaterial.emissive.setHex(active.link.type === 'logical' ? 0x92400e : 0x075985);
          markerMaterial.emissiveIntensity = 1.2;
        }
      }
    };

    try {
      renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.outputColorSpace = SRGBColorSpace;
      renderer.setClearColor(0x08101f, 0);
      renderer.domElement.style.cssText = 'width:100%;height:100%;display:block;outline:none;';
      renderer.domElement.setAttribute('aria-label', 'Vista 3D del recorrido físico y lógico de la telemetría IT/OT');
      host.appendChild(renderer.domElement);

      scene = new Scene();
      scene.fog = new Fog(0x08101f, 58, 120);
      camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 150);
      camera.up.set(0, 1, 0);
      const isoDirection = new Vector3(...CAMERA_DIRECTION);
      const layoutCenterPoint = layoutCenter();
      const boundsWidth = LAYOUT_BOUNDS.maxX - LAYOUT_BOUNDS.minX;
      const boundsDepth = LAYOUT_BOUNDS.maxZ - LAYOUT_BOUNDS.minZ;

      scene.add(new HemisphereLight(0xbfd7ff, 0x0f172a, 0.46));
      const key = new DirectionalLight(0xf8fafc, 1.05);
      key.position.set(9, 16, 12);
      scene.add(key);
      const rim = new DirectionalLight(0x38bdf8, 0.34);
      rim.position.set(-9, 7, -9);
      scene.add(rim);
      // Relleno lateral para las caras de I/O de los Cisco.
      const sideFill = new DirectionalLight(0xc7ddff, 0.32);
      sideFill.position.set(14, 5, 3);
      scene.add(sideFill);
      scene.add(new AmbientLight(0x1e293b, 0.32));
      // Relleno moderado: una sola luz suave en vez de cuatro PointLight por
      // terraza, que saturaban la carga y lavaban el contraste de superficies.
      const fill = new PointLight(0xcfe0ff, 18, 36, 1.6);
      fill.position.set(4.6, 8.5, 10.5);
      scene.add(fill);

      const materials = baseMaterials();

      const grid = new GridHelper(Math.max(boundsWidth, boundsDepth) + 2, 32, 0x1e293b, 0x152033);
      grid.position.set(layoutCenterPoint.x, -0.02, layoutCenterPoint.z);
      grid.material.transparent = true;
      grid.material.opacity = 0.18;
      scene.add(grid);

      for (const terrace of TERRACES) {
        const slab = new Mesh(
          new BoxGeometry(terrace.width, terrace.thickness, terrace.depth),
          new MeshStandardMaterial({
            color: terrace.accent,
            emissive: terrace.accent,
            emissiveIntensity: terrace.id === 'ot' ? 0.2 : 0.12,
            metalness: 0.3,
            roughness: 0.55,
          }),
        );
        slab.position.set(terrace.centerX, terrace.height - terrace.thickness / 2, terrace.centerZ);
        scene.add(slab);

        const deck = new Mesh(
          new PlaneGeometry(terrace.width * 0.94, terrace.depth * 0.94),
          new MeshStandardMaterial({
            color: terrace.accent,
            emissive: terrace.accent,
            emissiveIntensity: 0.08,
            transparent: true,
            opacity: terrace.id === 'ot' ? 0.2 : 0.12,
            side: DoubleSide,
          }),
        );
        deck.rotation.x = -Math.PI / 2;
        deck.position.set(terrace.centerX, terrace.height + 0.004, terrace.centerZ);
        scene.add(deck);

        const longLabel = terrace.label.length > 12;
        const terraceLabel = makeLabel(terrace.label, terrace.color, {
          width: longLabel ? 640 : 288,
          height: 80,
          scale: longLabel ? 4.0 : 2.0,
          fontSize: longLabel ? 48 : 54,
          background: 'rgba(8, 16, 31, 0.92)',
        });
        terraceLabel.position.set(terrace.centerX, terrace.height + 3.55, terrace.centerZ);
        scene.add(terraceLabel);
        terraceLabels.push({ terraceId: terrace.id, sprite: terraceLabel });

        // Cloud: separa la banda de salida IT–Cloud de la isla lógica AWS.
        if (terrace.id === 'cloud') {
          const divider = new Mesh(
            new BoxGeometry(terrace.width * 0.86, 0.012, 0.02),
            new MeshStandardMaterial({
              color: 0xf59e0b,
              emissive: 0xf59e0b,
              emissiveIntensity: 0.25,
              transparent: true,
              opacity: 0.5,
            }),
          );
          divider.position.set(terrace.centerX, terrace.height + 0.012, terrace.z + terrace.depth * 0.65);
          divider.raycast = () => {};
          scene.add(divider);
        }
      }

      // Bastidor ligero que abarca los tres actuadores de OT: solo marco, sin
      // paneles, y sin raycast para no interferir con el picking de equipos.
      const rackMaterial = new MeshStandardMaterial({
        color: 0x7c8ca3,
        metalness: 0.45,
        roughness: 0.5,
        transparent: true,
        opacity: 0.85,
      });
      const rack = new Group();
      const rackMinX = -0.9;
      const rackMaxX = 2.9;
      const rackMinZ = 3.75;
      const rackMaxZ = 5.85;
      const rackHeight = 2.02;
      const post = 0.055;
      for (const [px, pz] of [
        [rackMinX, rackMinZ],
        [rackMinX, rackMaxZ],
        [rackMaxX, rackMinZ],
        [rackMaxX, rackMaxZ],
      ]) {
        box(rack, [post, rackHeight, post], [px, rackHeight / 2, pz], rackMaterial);
      }
      for (const py of [rackHeight, 1.1]) {
        box(rack, [rackMaxX - rackMinX, post, post], [(rackMinX + rackMaxX) / 2, py, rackMinZ], rackMaterial);
        box(rack, [rackMaxX - rackMinX, post, post], [(rackMinX + rackMaxX) / 2, py, rackMaxZ], rackMaterial);
        box(rack, [post, post, rackMaxZ - rackMinZ], [rackMinX, py, (rackMinZ + rackMaxZ) / 2], rackMaterial);
        box(rack, [post, post, rackMaxZ - rackMinZ], [rackMaxX, py, (rackMinZ + rackMaxZ) / 2], rackMaterial);
      }
      rack.traverse((object) => {
        object.raycast = () => {};
      });
      rack.userData = { rackKind: 'actuator-bay' };
      scene.add(rack);

      for (const equipment of EQUIPMENT) {
        const pose = equipmentPose(equipment);
        const built = buildEquipment(equipment, materials, viewRef.current);
        equipmentGroups.set(equipment.id, built.group);
        if (equipment.kind === 'actuator' && built.model?.rod) {
          actuatorRods.set(equipment.id, { rod: built.model.rod, tip: built.model.rodTip });
        }
        scene.add(built.group);

        // Puertos del modelo local → mundo, con la misma matriz (y giro) del
        // chasis. Así el cable cae en la boca real.
        const ports = built.group.userData.ports;
        if (ports) {
          built.group.updateMatrixWorld(true);
          for (const [portId, local] of Object.entries(ports)) {
            portWorld.set(
              `${equipment.id}|${portId}`,
              new Vector3(local[0], local[1], local[2]).applyMatrix4(built.group.matrixWorld),
            );
          }
        }

        const ring = new Mesh(
          new RingGeometry(0.64, 0.78, 48),
          new MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.8, side: DoubleSide, depthTest: false }),
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(pose.x, pose.y + 0.03, pose.z);
        ring.visible = false;
        ring.userData = { ringType: 'active', equipmentId: equipment.id };
        scene.add(ring);
        rings.push(ring);

        const selectedRing = new Mesh(
          new RingGeometry(0.9, 1.02, 48),
          new MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.9, side: DoubleSide, depthTest: false }),
        );
        selectedRing.rotation.x = -Math.PI / 2;
        selectedRing.position.set(pose.x, pose.y + 0.045, pose.z);
        selectedRing.visible = false;
        selectedRing.userData = { ringType: 'selected', equipmentId: equipment.id };
        scene.add(selectedRing);
        rings.push(selectedRing);
      }

      for (const link of LINKS) {
        const visual = addLink(scene, link, materials, portWorld);
        if (visual) linkVisuals.set(link.id, visual);
        if (visual && LINK_LABEL_IDS.has(link.id)) {
          const label = makeLabel(link.label, link.type === 'logical' ? '#fbbf24' : '#94a3b8', {
            scale: 2.1,
            fontSize: 30,
            background: 'rgba(8, 16, 31, 0.72)',
          });
          visual.label = label;
          label.visible = false;
          const midpoint = visual.curve.getPoint(0.5);
          label.position.set(midpoint.x, midpoint.y + 0.32, midpoint.z);
          scene.add(label);
        }
      }

      markerMaterial = new MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x075985,
        emissiveIntensity: 1.2,
        transparent: true,
        opacity: 0.95,
      });
      marker = new Mesh(new SphereGeometry(0.12, 16, 12), markerMaterial);
      marker.visible = false;
      scene.add(marker);

      controls = new OrbitControls(camera, renderer.domElement);
      controls.target.copy(layoutCenterPoint);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.minZoom = 0.7;
      controls.maxZoom = 2.8;
      controls.maxPolarAngle = Math.PI / 2.12;
      controls.update();

      let currentZoom = 1.11;
      const focusConfig = {
        all: { target: [layoutCenterPoint.x, layoutCenterPoint.y, layoutCenterPoint.z], zoom: 1.11 },
      };
      for (const terrace of TERRACES) {
        focusConfig[terrace.id] = {
          target: [terrace.centerX, terrace.height + 0.8, terrace.centerZ],
          zoom: terrace.focusZoom,
        };
      }
      const applyFocus = (mode) => {
        const config = focusConfig[mode] || focusConfig.all;
        controls.target.set(...config.target);
        camera.position.set(
          config.target[0] + isoDirection.x * CAMERA_DISTANCE,
          config.target[1] + isoDirection.y * CAMERA_DISTANCE,
          config.target[2] + isoDirection.z * CAMERA_DISTANCE,
        );
        currentZoom = config.zoom;
        camera.zoom = currentZoom;
        camera.updateProjectionMatrix();
        controls.update();
        if (host) {
          host.dataset.focus = mode;
          host.dataset.zoom = String(camera.zoom);
        }
        lastHighlightKey = '';
        placeLabels(viewWidth, viewHeight);
      };

      // F1: encuadra midiendo en una copia de la cámara, sin tocar pose ni zoom vivos.
      const measureFrustum = (width, height) => {
        if (!camera.isOrthographicCamera) {
          fitIsometricCamera(camera, width, height);
          return;
        }
        const probe = camera.clone();
        fitIsometricCamera(probe, width, height);
        camera.left = probe.left;
        camera.right = probe.right;
        camera.top = probe.top;
        camera.bottom = probe.bottom;
        camera.updateProjectionMatrix();
      };

      const resize = () => {
        viewWidth = host.clientWidth || 800;
        viewHeight = host.clientHeight || 520;
        renderer.setSize(viewWidth, viewHeight, false);
        measureFrustum(viewWidth, viewHeight);
        placeLabels(viewWidth, viewHeight);
      };
      resizeHandler = resize;
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(resize);
        resizeObserver.observe(host);
      } else {
        window.addEventListener('resize', resize);
      }
      resize();

      apiRef.current = { applyFocus };
      applyFocus(focusRef.current || 'all');

      lostHandler = (event) => {
        event.preventDefault();
        onErrorRef.current?.('se perdió el contexto WebGL');
      };
      renderer.domElement.addEventListener('webglcontextlost', lostHandler, false);

      const handlePointerDown = (event) => {
        pointerDown = { x: event.clientX, y: event.clientY };
      };
      const isPickable = (object) => {
        if (!object.visible || object.isSprite) return false;
        for (let node = object; node; node = node.parent) {
          if (node.visible === false || node.userData?.sprite) return false;
        }
        return Boolean(object.userData?.equipmentId);
      };
      const handlePointerUp = (event) => {
        if (!pointerDown) return;
        const moved = Math.hypot(event.clientX - pointerDown.x, event.clientY - pointerDown.y);
        pointerDown = null;
        if (moved > 6) return;
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const hits = raycaster.intersectObjects(scene.children, true);
        const hit = hits.find((entry) => isPickable(entry.object));
        if (hit) onSelectRef.current?.(hit.object.userData.equipmentId);
      };
      pointerDownHandler = handlePointerDown;
      pointerUpHandler = handlePointerUp;
      renderer.domElement.addEventListener('pointerdown', handlePointerDown);
      renderer.domElement.addEventListener('pointerup', handlePointerUp);

      const render = () => {
        if (disposed) return;
        raf = requestAnimationFrame(render);
        const delta = Math.min(Math.max(clock.getDelta(), 0), 0.05);
        animationTime += delta;
        controls.update();
        applyHighlights();

        const activeLink = linkVisuals.get(stepAt(stepRef.current).linkId);
        if (marker && activeLink) {
          const t = (animationTime * 0.42) % 1;
          const point = activeLink.curve.getPoint(t);
          marker.position.set(point.x, point.y + 0.15, point.z);
        } else if (marker) {
          const equipment = equipmentById(stepAt(stepRef.current).equipmentId);
          const group = equipment ? equipmentGroups.get(equipment.id) : null;
          if (group) {
            const anchor = (group.userData.labelAnchor || new Vector3(0, 1.3, 0)).clone();
            group.localToWorld(anchor);
            marker.position.set(anchor.x, anchor.y + 0.2, anchor.z);
          }
        }

        for (const [equipmentId, actuator] of actuatorRods.entries()) {
          const pose = viewRef.current?.pistons?.[`piston${equipmentId.slice(-1)}_act`] || 'unknown';
          const unknown = pose === 'unknown';
          const target = pose === 'extended' ? 1 : 0;
          const current = actuator.rod.userData.motion ?? target;
          actuator.rod.userData.motion = current + (target - current) * (1 - Math.exp(-5.5 * delta));
          const rodScale = 0.65 + actuator.rod.userData.motion * 0.93;
          actuator.rod.visible = !unknown;
          actuator.tip.visible = !unknown;
          actuator.rod.material.transparent = unknown;
          actuator.rod.material.opacity = unknown ? 0.25 : 1;
          actuator.rod.scale.y = rodScale;
          actuator.rod.position.y = 1.05 + 0.475 * rodScale;
          actuator.tip.position.y = 1.05 + 0.95 * rodScale;
        }

        // Las etiquetas solo se reproyectan si cambió cámara, tamaño, foco o
        // el estado de nombres; sin lecturas de layout por frame.
        const modeKey = `${focusRef.current || 'all'}|${namesRef.current === null ? 'auto' : namesRef.current}`;
        const moved =
          Math.abs(camera.position.x - lastPlacement.x) > 1e-3 ||
          Math.abs(camera.position.y - lastPlacement.y) > 1e-3 ||
          Math.abs(camera.position.z - lastPlacement.z) > 1e-3 ||
          Math.abs(camera.zoom - lastPlacement.zoom) > 1e-4 ||
          viewWidth !== lastPlacement.width ||
          viewHeight !== lastPlacement.height ||
          modeKey !== lastPlacement.modeKey;
        if (moved) {
          lastPlacement.x = camera.position.x;
          lastPlacement.y = camera.position.y;
          lastPlacement.z = camera.position.z;
          lastPlacement.zoom = camera.zoom;
          lastPlacement.width = viewWidth;
          lastPlacement.height = viewHeight;
          lastPlacement.modeKey = modeKey;
          placeLabels(viewWidth, viewHeight);
        }

        renderer.render(scene, camera);
      };
      render();
    } catch {
      cleanup();
      onErrorRef.current?.('WebGL no está disponible en este navegador');
    }

    return cleanup;
  }, []);

  // En foco los nombres de la bahía están visibles salvo que el usuario los
  // oculte; en la vista general están ocultos salvo que los pida.
  const namesActive = focus === 'all' ? namesOverride === true : namesOverride !== false;

  return (
    <div style={{ position: 'absolute', inset: 0 }} data-twin-route-3d="1">
      <div
        role="img"
        aria-label={`Vista 3D del recorrido físico y lógico de la telemetría. ${view?.labels?.status || 'Sin lectura'}. ${view?.labels?.freshness || ''}. Modelo representativo.`}
        style={{ position: 'absolute', inset: 0 }}
      >
      <div ref={hostRef} style={{ position: 'absolute', inset: 0 }} aria-hidden="true" />
      <div style={badgeStyle}>3D · RECORRIDO · MODELO REPRESENTATIVO</div>
      <div style={readingBadgeStyle} data-testid="route-active-label">
        ◆ Activo: {equipmentById(stepAt(stepIndex).equipmentId)?.label}
        {selectedId && selectedId !== stepAt(stepIndex).equipmentId && (
          <div>Inspección: {equipmentById(selectedId)?.label}</div>
        )}
      </div>
      <div style={labelLayerStyle} aria-hidden="true">
        <svg style={guideLayerStyle} aria-hidden="true">
          {EQUIPMENT.map((equipment) => (
            <line
              key={equipment.id}
              ref={(node) => {
                if (node) guideNodes.current[equipment.id] = node;
              }}
              x1="0"
              y1="0"
              x2="0"
              y2="0"
              stroke="#64748b"
              strokeWidth="1"
              strokeDasharray="2 3"
              opacity="0"
            />
          ))}
        </svg>
        {EQUIPMENT.map((equipment) => {
          const lines = equipmentLabelLines(equipment.id);
          const metrics = labelMetrics(lines);
          return (
            <div
              key={equipment.id}
              ref={(node) => {
                if (node) labelNodes.current[equipment.id] = node;
              }}
              data-testid="route-equipment-label"
              data-equipment-id={equipment.id}
              style={{
                ...labelBoxStyle,
                width: metrics.width,
                height: metrics.height,
                borderColor: equipmentLabelTone(equipment.id),
              }}
            >
              <span style={labelTitleStyle}>{lines[0]}</span>
              {lines.length > 1 ? <span style={labelSubStyle}>{lines[1]}</span> : null}
            </div>
          );
        })}
      </div>
      <div style={hintStyle}>Arrastra para orbitar · clic en un equipo para inspeccionar</div>
      </div>
      <button
        type="button"
        data-testid="route-toggle-names"
        aria-pressed={namesActive}
        title={
          focus === 'all'
            ? 'Mostrar u ocultar los nombres de los 20 equipos'
            : 'Mostrar u ocultar los nombres de esta bahía'
        }
        onClick={() =>
          focus === 'all' ? setNamesOverride(namesActive ? null : true) : setNamesOverride(!namesActive)
        }
        style={toggleStyle}
      >
        Nombres de equipos
      </button>
    </div>
  );
}

const badgeStyle = {
  position: 'absolute',
  top: 10,
  left: 10,
  zIndex: 3,
  padding: '3px 7px',
  borderRadius: 4,
  background: 'rgba(8, 16, 31, 0.86)',
  border: '1px solid #334155',
  color: '#7dd3fc',
  fontSize: 10,
  fontFamily: 'monospace',
  letterSpacing: '0.04em',
  pointerEvents: 'none',
};

const readingBadgeStyle = {
  ...badgeStyle,
  top: 42,
  maxWidth: 'calc(100% - 20px)',
  fontFamily: 'inherit',
  fontSize: 13,
  color: '#e2f4ff',
  overflowWrap: 'anywhere',
};

const toggleStyle = {
  position: 'absolute',
  top: 10,
  right: 10,
  zIndex: 4,
  padding: '4px 9px',
  borderRadius: 4,
  background: 'rgba(8, 16, 31, 0.88)',
  border: '1px solid #334155',
  color: '#c7d2fe',
  fontSize: 12,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  lineHeight: '16px',
  cursor: 'pointer',
};

const labelLayerStyle = {
  position: 'absolute',
  inset: 0,
  overflow: 'hidden',
  pointerEvents: 'none',
  zIndex: 2,
};

const guideLayerStyle = {
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  pointerEvents: 'none',
  overflow: 'visible',
};

const labelBoxStyle = {
  position: 'absolute',
  top: 0,
  left: 0,
  boxSizing: 'border-box',
  padding: '3px 7px',
  borderRadius: 4,
  border: '1px solid #334155',
  background: 'rgba(8, 16, 31, 0.88)',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  fontSize: 12,
  lineHeight: '14px',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  pointerEvents: 'none',
  opacity: 0,
  visibility: 'hidden',
  transition: 'opacity 120ms linear',
};

const labelTitleStyle = {
  display: 'block',
  fontSize: 12,
  fontWeight: 600,
  color: '#e2f4ff',
};

const labelSubStyle = {
  display: 'block',
  fontSize: 12,
  color: '#a5b4c8',
};

const hintStyle = {
  position: 'absolute',
  right: 10,
  bottom: 10,
  zIndex: 3,
  padding: '3px 7px',
  borderRadius: 4,
  background: 'rgba(8, 16, 31, 0.78)',
  border: '1px solid #334155',
  color: '#94a3b8',
  fontSize: 10,
  fontFamily: 'monospace',
  pointerEvents: 'none',
};
