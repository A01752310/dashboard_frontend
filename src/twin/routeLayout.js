/**
 * TWIN-03.3 · layout de terrazas (solo presentación).
 *
 * No cambia IDs, puertos, pasos, enlaces ni inventario: es un mapa visual
 * distinto del sector funcional de `route.js`. Y es altura (Three.js); x/z
 * son planta. Las cuatro terrazas se separan con hueco y suben de cota en
 * diagonal: OT abajo-izquierda, IDMZ intermedia, IT arriba-derecha y Cloud
 * compacto al costado derecho.
 */
import { Vector3 } from 'three';

/** Dirección de vista isométrica verdadera: componentes absolutas iguales. */
export const CAMERA_DIRECTION = Object.freeze([
  0.5773502691896258,
  0.5773502691896258,
  0.5773502691896258,
]);
export const CAMERA_DISTANCE = 42;

export const TERRACES = Object.freeze([
  {
    id: 'ot',
    index: 1,
    sector: 'ot',
    label: 'T1 · CELDA OT',
    color: '#38bdf8',
    accent: 0x0ea5e9,
    x: -1.4,
    z: 3.4,
    width: 3.6,
    depth: 2.4,
    height: 0,
    thickness: 0.18,
    weight: 1.35,
    focusZoom: 1.9,
    light: 0xffd9b0,
    lightIntensity: 95,
  },
  {
    id: 'idmz',
    index: 2,
    sector: 'idmz',
    label: 'T2 · TRANSPORTE · IDMZ',
    color: '#a78bfa',
    accent: 0x7c3aed,
    x: -2.0,
    z: 0.4,
    width: 6.8,
    depth: 2.6,
    height: 0.24,
    thickness: 0.18,
    weight: 1.15,
    focusZoom: 1.5,
    light: 0xdbe4ff,
    lightIntensity: 72,
  },
  {
    id: 'it',
    index: 3,
    sector: 'it',
    label: 'T3 · IT',
    color: '#34d399',
    accent: 0x10b981,
    x: 0.7,
    z: -3.0,
    width: 3.6,
    depth: 2.4,
    height: 0.48,
    thickness: 0.18,
    weight: 1.0,
    focusZoom: 1.95,
    light: 0xc7f9ea,
    lightIntensity: 82,
  },
  {
    id: 'cloud',
    index: 4,
    sector: 'cloud',
    label: 'T4 · CLOUD',
    color: '#fbbf24',
    accent: 0xf59e0b,
    x: 4.8,
    z: -3.9,
    width: 5.0,
    depth: 3.0,
    height: 0.72,
    thickness: 0.18,
    weight: 0.85,
    focusZoom: 1.6,
    light: 0xe0f2fe,
    lightIntensity: 70,
  },
].map((terrace) => ({
  ...terrace,
  centerX: terrace.x + terrace.width / 2,
  centerZ: terrace.z + terrace.depth / 2,
})));

export const TERRACES_BY_ID = Object.freeze(
  TERRACES.reduce((acc, terrace) => {
    acc[terrace.id] = terrace;
    return acc;
  }, {}),
);

/**
 * Posición de presentación por ID de equipo. `y` es la cota superior de su
 * terraza: todo el chasis (y sus anclajes) sube con la tarima.
 */
export const LAYOUT = Object.freeze({
  plc: { terrace: 'ot', x: -0.45, z: 4.6 },

  'actuator-1': { terrace: 'ot', x: 1.35, z: 3.95 },
  'actuator-2': { terrace: 'ot', x: 1.35, z: 4.6 },
  'actuator-3': { terrace: 'ot', x: 1.35, z: 5.25 },

  'router-ot': { terrace: 'idmz', x: -0.85, z: 1.05 },
  'router-enlace': { terrace: 'idmz', x: 1.4, z: 1.05 },
  switch: { terrace: 'idmz', x: 3.65, z: 1.05 },
  'ftd-ot': { terrace: 'idmz', x: -0.85, z: 2.2 },
  'ftd-it': { terrace: 'idmz', x: 1.4, z: 2.2 },
  broker: { terrace: 'idmz', x: 3.65, z: 2.2 },

  host: { terrace: 'it', x: 1.6, z: -1.8 },
  historian: { terrace: 'it', x: 3.25, z: -1.8 },

  // Banda de salida (delante) separada de la banda de servicios (detrás).
  sidecar: { terrace: 'cloud', x: 5.5, z: -1.45 },
  'cloud-firewall': { terrace: 'cloud', x: 7.1, z: -1.45 },

  'iot-core': { terrace: 'cloud', x: 5.8, z: -3.35 },
  'iot-rule': { terrace: 'cloud', x: 7.3, z: -3.35 },
  lambda: { terrace: 'cloud', x: 8.8, z: -3.35 },
  dynamodb: { terrace: 'cloud', x: 5.8, z: -2.45 },
  'cloud-api': { terrace: 'cloud', x: 7.3, z: -2.45 },
  dashboard: { terrace: 'cloud', x: 8.8, z: -2.45 },
});

/** Caja envolvente del layout, con margen para rótulos de terraza. */
export const LAYOUT_BOUNDS = Object.freeze({
  minX: -2.3,
  maxX: 10.1,
  minY: -0.2,
  maxY: 4.1,
  minZ: -4.2,
  maxZ: 6.1,
});

export function equipmentPose(equipment) {
  const entry = LAYOUT[equipment?.id];
  const terrace = TERRACES_BY_ID[entry?.terrace] || TERRACES[0];
  return {
    x: entry ? entry.x : terrace.centerX,
    y: terrace.height,
    z: entry ? entry.z : terrace.centerZ,
    terraceId: terrace.id,
  };
}

function boundsCenter() {
  return new Vector3(
    (LAYOUT_BOUNDS.minX + LAYOUT_BOUNDS.maxX) / 2,
    (LAYOUT_BOUNDS.minY + LAYOUT_BOUNDS.maxY) / 2,
    (LAYOUT_BOUNDS.minZ + LAYOUT_BOUNDS.maxZ) / 2,
  );
}

const FIT_CORNERS = [];
for (const x of [LAYOUT_BOUNDS.minX, LAYOUT_BOUNDS.maxX]) {
  for (const y of [LAYOUT_BOUNDS.minY, LAYOUT_BOUNDS.maxY]) {
    for (const z of [LAYOUT_BOUNDS.minZ, LAYOUT_BOUNDS.maxZ]) {
      FIT_CORNERS.push([x, y, z]);
    }
  }
}

/**
 * Encuadre isométrico por límites del layout: proyecta las esquinas de la
 * caja envolvente en espacio de cámara y ajusta left/right/top/bottom con el
 * aspect real del canvas. Sin perspectiva y sin zoom previo.
 */
export function fitIsometricCamera(camera, width, height) {
  const aspect = Math.max(width, 1) / Math.max(height, 1);
  const center = boundsCenter();
  const direction = new Vector3(...CAMERA_DIRECTION);

  camera.position.copy(center).addScaledVector(direction, CAMERA_DISTANCE);
  camera.up.set(0, 1, 0);
  camera.lookAt(center);
  camera.updateMatrixWorld(true);

  const inverse = camera.matrixWorldInverse;
  const point = new Vector3();
  let halfWidth = 0.001;
  let halfHeight = 0.001;
  for (const [x, y, z] of FIT_CORNERS) {
    point.set(x, y, z).applyMatrix4(inverse);
    halfWidth = Math.max(halfWidth, Math.abs(point.x));
    halfHeight = Math.max(halfHeight, Math.abs(point.y));
  }
  halfWidth *= 1.08;
  halfHeight *= 1.08;

  if (halfWidth / halfHeight > aspect) {
    halfHeight = halfWidth / aspect;
  } else {
    halfWidth = halfHeight * aspect;
  }

  camera.left = -halfWidth;
  camera.right = halfWidth;
  camera.top = halfHeight;
  camera.bottom = -halfHeight;
  camera.near = 0.1;
  camera.far = CAMERA_DISTANCE * 2 + 24;
  camera.zoom = 1;
  camera.updateProjectionMatrix();
  return { halfWidth, halfHeight, aspect };
}

export function layoutCenter() {
  return boundsCenter();
}
