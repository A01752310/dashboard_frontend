import React, { useEffect, useRef } from 'react';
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
import {
  EQUIPMENT,
  EVIDENCE,
  EVIDENCE_TONE,
  LINKS,
  STEPS,
  equipmentById,
  stepAt,
} from './route.js';
import {
  CAMERA_DIRECTION,
  CAMERA_DISTANCE,
  LAYOUT_BOUNDS,
  TERRACES,
  equipmentPose,
  fitIsometricCamera,
  layoutCenter,
} from './routeLayout.js';

const PORT_OFFSETS = {
  plc: { x1p1: [0.62, 1.15, 0.46] },
  'router-ot': { fa01: [-0.45, 0.6, 0.5], fa00: [0.45, 0.6, 0.5], tunnel0: [0, 1.15, 0] },
  'router-enlace': { fa01: [-0.45, 0.6, 0.5], fa00: [0.45, 0.6, 0.5], tunnel10: [0, 1.15, 0] },
  switch: {
    fa12: [-0.56, 0.48, 0.5],
    fa10: [-0.32, 0.48, 0.5],
    fa01: [-0.08, 0.48, 0.5],
    fa02: [0.16, 0.48, 0.5],
    fa04: [0.4, 0.48, 0.5],
    fa05: [0.56, 0.48, 0.5],
    gi01: [0.72, 0.5, 0],
  },
  'ftd-ot': { e14: [-0.3, 0.62, 0.52], e12: [0.3, 0.62, 0.52] },
  broker: { eth0: [0.35, 0.55, 0.35] },
  'ftd-it': { e12: [-0.3, 0.62, 0.52], e14: [0.3, 0.62, 0.52] },
  host: { nic20: [0, 1.45, 0.46] },
  historian: { virtio: [0, 0.8, 0.5], api: [0.35, 1.45, 0.1], sqlite: [-0.35, 1.45, 0.1] },
  sidecar: { out: [0, 0.8, 0.3] },
  'cloud-firewall': { in: [0, 0.75, 0.38] },
};

const ANCHOR_HEIGHT = {
  plc: 2.55,
  actuator: 1.5,
  router: 1.35,
  switch: 1.1,
  firewall: 1.25,
  pi: 1.1,
  host: 3.0,
  historian: 1.75,
  sidecar: 1.15,
  aws: 1.0,
  dashboard: 1.35,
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
    glass: new MeshStandardMaterial({ color: 0x0f172a, emissive: 0x0284c7, emissiveIntensity: 0.1, transparent: true, opacity: 0.55, metalness: 0.1, roughness: 0.2 }),
  };
}

function plcModel(materials, group) {
  box(group, [1.25, 2.2, 0.82], [0, 1.1, 0], materials.dark);
  box(group, [1.05, 0.42, 0.06], [0, 1.85, 0.44], materials.black);
  box(group, [0.82, 0.12, 0.02], [0, 1.85, 0.48], materials.cyan);
  for (let i = 0; i < 4; i += 1) {
    box(group, [0.19, 0.28, 0.08], [-0.42 + i * 0.28, 0.8, 0.46], i === 0 ? materials.green : materials.metal);
  }
  box(group, [0.5, 0.18, 0.12], [0.15, 0.35, 0.47], materials.dark);
  box(group, [0.06, 0.1, 0.02], [-0.45, 1.48, 0.47], materials.green);
  box(group, [0.06, 0.1, 0.02], [-0.3, 1.48, 0.47], materials.cyan);
  return { height: 2.2 };
}

function actuatorModel(materials, group, equipment, pose) {
  const accent = equipment.id === 'actuator-3' ? materials.amber : materials.cyan;
  const body = cylinder(group, 0.28, 0.28, 1.25, [0, 0.75, 0], materials.metal, 18);
  const capTop = cylinder(group, 0.3, 0.3, 0.08, [0, 1.4, 0], accent, 18);
  const capBottom = cylinder(group, 0.3, 0.3, 0.08, [0, 0.08, 0], accent, 18);
  const rod = cylinder(group, 0.1, 0.1, 0.95, [0, 1.9, 0], materials.lightMetal, 12);
  const rodTip = cylinder(group, 0.16, 0.16, 0.1, [0, 2.3, 0], materials.lightMetal, 14);
  const collar = cylinder(group, 0.16, 0.16, 0.08, [0, 1.55, 0], materials.dark, 14);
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
  return { height: 2.4, rod, rodTip, body, capTop, capBottom, collar };
}

function routerModel(materials, group) {
  box(group, [1.65, 0.48, 0.95], [0, 0.65, 0], materials.dark);
  box(group, [1.5, 0.26, 0.04], [0, 0.7, 0.49], materials.black);
  for (let i = 0; i < 6; i += 1) {
    box(group, [0.07, 0.08, 0.02], [-0.55 + i * 0.19, 0.68, 0.52], i < 2 ? materials.green : materials.metal);
  }
  box(group, [0.34, 0.06, 0.06], [0.52, 0.93, 0.37], materials.cyan);
  box(group, [0.12, 0.1, 0.06], [-0.58, 0.98, 0.37], materials.green);
  box(group, [1.2, 0.03, 0.78], [0, 0.43, 0], materials.black);
  return { height: 1.05 };
}

function switchModel(materials, group) {
  box(group, [1.8, 0.34, 0.95], [0, 0.55, 0], materials.dark);
  box(group, [1.62, 0.12, 0.04], [0, 0.58, 0.49], materials.black);
  for (let i = 0; i < 12; i += 1) {
    const material = i === 3 ? materials.amber : i === 5 ? materials.violet : i < 8 ? materials.cyan : materials.metal;
    box(group, [0.075, 0.075, 0.025], [-0.66 + i * 0.12, 0.58, 0.52], material);
  }
  box(group, [0.12, 0.08, 0.025], [0.76, 0.58, 0.52], materials.green);
  box(group, [0.18, 0.06, 0.1], [-0.7, 0.78, 0.35], materials.green);
  box(group, [0.2, 0.11, 0.08], [0.72, 0.78, 0.35], materials.violet);
  return { height: 0.9 };
}

function firewallModel(materials, group, equipment) {
  const accent = equipment.id === 'ftd-ot' ? materials.violet : materials.green;
  box(group, [1.45, 0.56, 0.86], [0, 0.7, 0], materials.dark);
  box(group, [1.25, 0.12, 0.04], [0, 0.8, 0.46], materials.black);
  box(group, [0.07, 0.07, 0.02], [-0.44, 0.8, 0.49], materials.cyan);
  box(group, [0.07, 0.07, 0.02], [-0.28, 0.8, 0.49], materials.amber);
  box(group, [0.07, 0.07, 0.02], [0.28, 0.8, 0.49], accent);
  box(group, [0.4, 0.16, 0.03], [0, 0.5, 0.47], materials.black);
  box(group, [0.18, 0.04, 0.02], [0.42, 0.5, 0.5], accent);
  return { height: 1.0 };
}

function piModel(materials, group) {
  box(group, [0.86, 0.1, 0.62], [0, 0.72, 0], materials.dark);
  box(group, [0.56, 0.03, 0.38], [0, 0.79, 0.02], materials.violet);
  box(group, [0.16, 0.07, 0.1], [-0.25, 0.82, 0.18], materials.black);
  box(group, [0.14, 0.08, 0.08], [0.22, 0.82, 0.19], materials.black);
  box(group, [0.2, 0.05, 0.12], [0.34, 0.79, -0.2], materials.cyan);
  box(group, [0.05, 0.05, 0.02], [-0.38, 0.77, 0.29], materials.green);
  return { height: 0.9 };
}

function hostModel(materials, group) {
  box(group, [0.9, 2.7, 0.9], [0, 1.35, 0], materials.dark);
  box(group, [0.72, 0.7, 0.04], [0, 1.78, 0.47], materials.black);
  box(group, [0.55, 0.03, 0.02], [0, 1.78, 0.5], materials.cyan);
  box(group, [0.56, 0.16, 0.03], [0, 1.18, 0.47], materials.metal);
  for (let i = 0; i < 4; i += 1) {
    box(group, [0.08, 0.08, 0.02], [-0.24 + i * 0.16, 0.62, 0.47], i === 0 ? materials.green : materials.metal);
  }
  return { height: 2.7 };
}

function historianModel(materials, group) {
  box(group, [1.35, 1.5, 1.0], [0, 0.85, 0], materials.glass);
  box(group, [1.16, 0.12, 0.04], [0, 1.35, 0.52], materials.black);
  box(group, [0.48, 0.2, 0.06], [-0.3, 0.85, 0.53], materials.violet);
  box(group, [0.34, 0.16, 0.06], [0.3, 0.85, 0.53], materials.green);
  box(group, [0.1, 0.1, 0.02], [-0.48, 1.35, 0.55], materials.green);
  cylinder(group, 0.2, 0.2, 0.34, [-0.32, 0.42, 0.28], materials.cyan, 14);
  box(group, [0.3, 0.22, 0.24], [0.32, 0.42, 0.28], materials.violet);
  box(group, [0.08, 0.08, 0.02], [0.56, 0.42, 0.42], materials.green);
  return { height: 1.7 };
}

function sidecarModel(materials, group) {
  box(group, [0.85, 0.65, 0.58], [0, 0.6, 0], materials.dark);
  box(group, [0.65, 0.08, 0.03], [0, 0.72, 0.31], materials.black);
  box(group, [0.08, 0.08, 0.02], [-0.24, 0.72, 0.34], materials.amber);
  box(group, [0.3, 0.04, 0.02], [0.12, 0.55, 0.32], materials.metal);
  box(group, [0.16, 0.16, 0.03], [0, 0.4, 0.31], materials.cyan);
  return { height: 0.85 };
}

function cloudFirewallModel(materials, group) {
  box(group, [1.15, 0.65, 0.72], [0, 0.62, 0], materials.dark);
  box(group, [0.92, 0.1, 0.03], [0, 0.75, 0.38], materials.black);
  box(group, [0.1, 0.1, 0.03], [-0.34, 0.75, 0.41], materials.amber);
  box(group, [0.1, 0.1, 0.03], [0.1, 0.75, 0.41], materials.violet);
  box(group, [0.3, 0.12, 0.03], [0.34, 0.5, 0.37], materials.amber);
  return { height: 0.9 };
}

function awsModel(materials, group, equipment) {
  const accent = equipment.id === 'dynamodb' ? materials.amber : equipment.id === 'lambda' ? materials.violet : materials.cyan;
  box(group, [1.25, 0.62, 0.78], [0, 0.52, 0], materials.dark);
  box(group, [0.98, 0.08, 0.03], [0, 0.6, 0.41], materials.black);
  box(group, [0.18, 0.18, 0.03], [0, 0.78, 0.43], accent);
  box(group, [0.64, 0.04, 0.02], [0, 0.47, 0.42], accent);
  return { height: 0.8 };
}

function dashboardModel(materials, group) {
  box(group, [0.2, 0.9, 0.2], [0, 0.45, 0], materials.metal);
  box(group, [1.45, 0.9, 0.12], [0, 1.4, 0], materials.dark);
  box(group, [1.28, 0.72, 0.02], [0, 1.4, 0.08], materials.black);
  box(group, [0.3, 0.05, 0.02], [0, 1.62, 0.1], materials.cyan);
  box(group, [0.55, 0.04, 0.02], [0, 1.48, 0.1], materials.green);
  box(group, [0.7, 0.04, 0.02], [0, 1.35, 0.1], materials.violet);
  box(group, [0.4, 0.04, 0.02], [0, 1.22, 0.1], materials.amber);
  return { height: 1.9 };
}

function buildEquipment(equipment, materials, view) {
  const pose = equipmentPose(equipment);
  const group = new Group();
  group.position.set(pose.x, pose.y, pose.z);
  group.userData.equipmentId = equipment.id;
  group.userData.terraceId = pose.terraceId;
  let model;
  switch (equipment.kind) {
    case 'plc':
      model = plcModel(materials, group);
      break;
    case 'actuator':
      model = actuatorModel(materials, group, equipment, view?.pistons?.[`piston${equipment.id.slice(-1)}_act`] || 'unknown');
      break;
    case 'router':
      model = routerModel(materials, group);
      break;
    case 'switch':
      model = switchModel(materials, group);
      break;
    case 'firewall':
      model = equipment.id === 'cloud-firewall' ? cloudFirewallModel(materials, group) : firewallModel(materials, group, equipment);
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
      model = { height: 1 };
  }

  const isCloud = equipment.sector === 'cloud';
  const label = makeLabel(
    equipment.label,
    equipment.kind === 'aws' ? '#fbbf24' : equipment.kind === 'dashboard' ? '#c4b5fd' : '#cbd5e1',
    {
      scale: equipment.kind === 'aws' ? 1.75 : equipment.kind === 'actuator' ? 1.55 : isCloud ? 2.05 : 2.35,
      fontSize: equipment.kind === 'aws' ? 34 : 38,
    },
  );
  label.position.set(0, (model.height || 1) + 0.38, 0);
  label.visible = false;
  group.add(label);

  for (const port of equipment.ports) {
    const offset = PORT_OFFSETS[equipment.id]?.[port.id];
    if (!offset) continue;
    const portMaterial = port.evidence === EVIDENCE.PENDING ? materials.amber : port.logical ? materials.violet : materials.cyan;
    const marker = box(group, [0.12, 0.1, 0.04], offset, portMaterial);
    marker.userData.portId = port.id;
  }

  group.traverse((object) => {
    object.userData.equipmentId = equipment.id;
    if (object.isMesh) {
      object.castShadow = false;
      object.receiveShadow = false;
    }
  });
  return { group, model, label };
}

function portPoint(equipment, portId) {
  const base = equipmentPose(equipment);
  const offset = PORT_OFFSETS[equipment.id]?.[portId];
  if (offset) return new Vector3(base.x + offset[0], base.y + offset[1], base.z + offset[2]);
  return new Vector3(base.x, base.y + (ANCHOR_HEIGHT[equipment.kind] || 1.2), base.z);
}

function linkCurve(link) {
  const from = equipmentById(link.from.equipmentId);
  const to = equipmentById(link.to.equipmentId);
  if (!from || !to) return null;
  const start = portPoint(from, link.from.portId);
  const end = portPoint(to, link.to.portId);
  const logical = link.type === 'logical';
  const mid = start.clone().add(end).multiplyScalar(0.5);
  mid.y += logical ? 1.25 : 0.22;
  mid.z += logical ? -0.55 : 0;
  return new CatmullRomCurve3([start, mid, end], false, 'centripetal', 0.35);
}

function addLink(scene, link, materials) {
  const curve = linkCurve(link);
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

  useEffect(() => { viewRef.current = view; }, [view]);
  useEffect(() => { stepRef.current = stepIndex; }, [stepIndex]);
  useEffect(() => { selectedRef.current = selectedId; }, [selectedId]);
  useEffect(() => {
    focusRef.current = focus;
    apiRef.current?.applyFocus(focus);
  }, [focus]);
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
    const clock = new Clock();
    const raycaster = new Raycaster();
    const pointer = new Vector2();
    const equipmentGroups = new Map();
    const linkVisuals = new Map();
    const actuatorRods = new Map();
    const rings = [];
    let lastHighlightKey = '';
    let animationTime = 0;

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

      // Rótulos de equipo: ocultos salvo el activo, el seleccionado o los de
      // la terraza enfocada (lectura secundaria).
      for (const [equipmentId, group] of equipmentGroups.entries()) {
        const sprite = group.children.find((child) => child.isSprite);
        if (!sprite) continue;
        const inFocus = focusRef.current !== 'all' && group.userData.terraceId === focusRef.current;
        // In overview the active and selected names live in a fixed HTML strip,
        // so a sector heading can never cover the name of the highlighted unit.
        sprite.visible = inFocus;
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
      const rackMinX = 0.72;
      const rackMaxX = 1.98;
      const rackMinZ = 3.42;
      const rackMaxZ = 5.72;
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
        const visual = addLink(scene, link, materials);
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
        const width = host.clientWidth || 800;
        const height = host.clientHeight || 520;
        renderer.setSize(width, height, false);
        measureFrustum(width, height);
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
          if (equipment) {
            const pose = equipmentPose(equipment);
            marker.position.set(pose.x, pose.y + (ANCHOR_HEIGHT[equipment.kind] || 1.2) + 0.3, pose.z);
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

        renderer.render(scene, camera);
      };
      render();
    } catch {
      cleanup();
      onErrorRef.current?.('WebGL no está disponible en este navegador');
    }

    return cleanup;
  }, []);

  return (
    <div
      style={{ position: 'absolute', inset: 0 }}
      role="img"
      aria-label={`Vista 3D del recorrido físico y lógico de la telemetría. ${view?.labels?.status || 'Sin lectura'}. ${view?.labels?.freshness || ''}. Modelo representativo.`}
      data-twin-route-3d="1"
    >
      <div ref={hostRef} style={{ position: 'absolute', inset: 0 }} aria-hidden="true" />
      <div style={badgeStyle}>3D · RECORRIDO · MODELO REPRESENTATIVO</div>
      <div style={readingBadgeStyle} data-testid="route-active-label">
        ◆ Activo: {equipmentById(stepAt(stepIndex).equipmentId)?.label}
        {selectedId && selectedId !== stepAt(stepIndex).equipmentId && (
          <div>Inspección: {equipmentById(selectedId)?.label}</div>
        )}
      </div>
      <div style={hintStyle}>Arrastra para orbitar · clic en un equipo para inspeccionar</div>
    </div>
  );
}

const badgeStyle = {
  position: 'absolute',
  top: 10,
  left: 10,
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

const hintStyle = {
  position: 'absolute',
  right: 10,
  bottom: 10,
  padding: '3px 7px',
  borderRadius: 4,
  background: 'rgba(8, 16, 31, 0.78)',
  border: '1px solid #334155',
  color: '#94a3b8',
  fontSize: 10,
  fontFamily: 'monospace',
  pointerEvents: 'none',
};
