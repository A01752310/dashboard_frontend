import React, { useEffect, useRef } from 'react';
import {
  AmbientLight,
  BoxGeometry,
  CylinderGeometry,
  DirectionalLight,
  Fog,
  GridHelper,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  WebGLRenderer,
} from 'three';

const EMPTY_AVAILABILITIES = new Set(['loading', 'waiting', 'unavailable']);

function makeActuator({ axis, position, accent = 0x38bdf8 }) {
  const group = new Group();
  group.position.set(...position);
  // Eje X: el vástago (local +Y) debe apuntar a la derecha de la escena, no a la izquierda.
  if (axis === 'x') group.rotation.z = -Math.PI / 2;

  const bodyMaterial = new MeshStandardMaterial({ color: 0x64748b, metalness: 0.75, roughness: 0.35 });
  const body = new Mesh(new CylinderGeometry(0.36, 0.36, 1.7, 20), bodyMaterial);
  body.position.y = 0.95;
  group.add(body);

  const capMaterial = new MeshStandardMaterial({ color: 0x1e3a8a, metalness: 0.35, roughness: 0.55 });
  for (const y of [0.04, 1.86]) {
    const cap = new Mesh(new CylinderGeometry(0.39, 0.39, 0.12, 20), capMaterial);
    cap.position.y = y;
    group.add(cap);
  }

  const rodMaterial = new MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.9, roughness: 0.2 });
  const rod = new Mesh(new CylinderGeometry(0.14, 0.14, 1.5, 16), rodMaterial);
  rod.position.y = 2.05;
  group.add(rod);

  // Casquillo del extremo: marca visualmente la carrera sin mover el vástago fuera del cilindro.
  const rodTipMaterial = new MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.85, roughness: 0.25 });
  const rodTip = new Mesh(new CylinderGeometry(0.22, 0.22, 0.16, 20), rodTipMaterial);
  rodTip.position.y = 2.8;
  group.add(rodTip);

  const sensorMaterial = new MeshStandardMaterial({
    color: 0x334155,
    emissive: 0x000000,
    emissiveIntensity: 1.2,
    roughness: 0.4,
    metalness: 0.2,
  });
  const sensor = new Mesh(new SphereGeometry(0.09, 12, 8), sensorMaterial);
  sensor.position.set(0.42, 0.62, 0);
  group.add(sensor);

  const glow = new Mesh(
    new SphereGeometry(0.16, 12, 8),
    new MeshStandardMaterial({
      color: accent,
      emissive: accent,
      emissiveIntensity: 0.35,
      transparent: true,
      opacity: 0.12,
    }),
  );
  glow.position.copy(sensor.position);
  group.add(glow);

  return {
    group,
    bodyMaterial,
    rod,
    rodMaterial,
    rodTip,
    rodTipMaterial,
    sensorMaterial,
    glow,
    target: 0,
    current: 0,
    lastPose: null,
    accent,
  };
}

function applyPose(actuator, pose) {
  if (actuator.lastPose === pose) return;
  actuator.lastPose = pose;
  const unknown = pose === 'unknown';
  actuator.rod.visible = !unknown;
  actuator.rodTip.visible = !unknown;
  actuator.rodMaterial.transparent = unknown;
  actuator.rodMaterial.opacity = unknown ? 0.25 : 1;
  actuator.rodMaterial.needsUpdate = true;
  actuator.target = pose === 'extended' ? 1 : 0;
  actuator.sensorMaterial.color.setHex(
    pose === 'extended' ? 0x0ea5e9 : pose === 'retracted' ? 0x10b981 : 0x334155,
  );
  actuator.sensorMaterial.emissive.setHex(
    pose === 'extended' ? 0x0284c7 : pose === 'retracted' ? 0x059669 : 0x000000,
  );
  actuator.glow.material.opacity = pose === 'unknown' ? 0.04 : 0.16;
}

export default function Cell3D({ view, onError }) {
  const hostRef = useRef(null);
  const viewRef = useRef(view);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    let renderer;
    let scene;
    let camera;
    let raf = 0;
    let resizeObserver = null;
    let resizeHandler = null;
    let lostHandler = null;
    let disposed = false;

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
      cancelAnimationFrame(raf);
      if (resizeObserver) resizeObserver.disconnect();
      if (resizeHandler) window.removeEventListener('resize', resizeHandler);
      if (renderer?.domElement && lostHandler) {
        renderer.domElement.removeEventListener('webglcontextlost', lostHandler);
      }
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

    try {
      renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.outputColorSpace = SRGBColorSpace;
      renderer.setClearColor(0x08101f, 0);
      renderer.domElement.style.cssText = 'width:100%;height:100%;display:block;outline:none;';
      host.appendChild(renderer.domElement);

      scene = new Scene();
      scene.fog = new Fog(0x08101f, 7.5, 17);

      camera = new PerspectiveCamera(38, 1, 0.1, 80);
      camera.position.set(5.4, 4.3, 7.8);
      camera.lookAt(0, 1.45, 0);

      const hemi = new HemisphereLight(0x93c5fd, 0x0f172a, 1.4);
      scene.add(hemi);
      const key = new DirectionalLight(0xf8fafc, 2.4);
      key.position.set(4.5, 7, 5);
      scene.add(key);
      const rim = new DirectionalLight(0x38bdf8, 1.6);
      rim.position.set(-5, 3, -4);
      scene.add(rim);
      scene.add(new AmbientLight(0x1e293b, 0.7));

      const floorMaterial = new MeshStandardMaterial({ color: 0x0b1120, metalness: 0.15, roughness: 0.85 });
      const floor = new Mesh(new BoxGeometry(9.2, 0.22, 5.2), floorMaterial);
      floor.position.y = -0.22;
      scene.add(floor);

      const grid = new GridHelper(10, 20, 0x1e293b, 0x1e293b);
      grid.position.y = -0.1;
      grid.material.transparent = true;
      grid.material.opacity = 0.45;
      scene.add(grid);

      const frameMaterial = new MeshStandardMaterial({ color: 0x1e293b, metalness: 0.45, roughness: 0.55 });
      for (const x of [-3.4, 3.4]) {
        const post = new Mesh(new BoxGeometry(0.18, 3.6, 0.18), frameMaterial);
        post.position.set(x, 1.7, -1.55);
        scene.add(post);
      }
      const beam = new Mesh(new BoxGeometry(7.0, 0.18, 0.18), frameMaterial);
      beam.position.set(0, 3.45, -1.55);
      scene.add(beam);

      const actuator1 = makeActuator({ axis: 'x', position: [-2.55, 1.55, 0.15], accent: 0x38bdf8 });
      // El pistón 2 se retrasa en Z para que la carrera del vástago horizontal no lo atraviese.
      const actuator2 = makeActuator({ axis: 'y', position: [0.55, 0, -0.75], accent: 0x38bdf8 });
      const actuator3 = makeActuator({ axis: 'y', position: [2.2, 0, -0.35], accent: 0xf59e0b });
      scene.add(actuator1.group, actuator2.group, actuator3.group);

      const actuators = [
        [actuator1, 'piston1_act'],
        [actuator2, 'piston2_act'],
        [actuator3, 'piston3_act'],
      ];

      for (const [actuator, tag] of actuators) {
        applyPose(actuator, viewRef.current?.pistons?.[tag] || 'unknown');
        actuator.current = actuator.target;
      }

      const resize = () => {
        const width = host.clientWidth || 640;
        const height = host.clientHeight || 300;
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
      };
      resizeHandler = resize;
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(resize);
        resizeObserver.observe(host);
      } else {
        window.addEventListener('resize', resize);
      }
      resize();

      lostHandler = (event) => {
        event.preventDefault();
        onErrorRef.current?.('se perdió el contexto WebGL');
      };
      renderer.domElement.addEventListener('webglcontextlost', lostHandler, false);

      const render = (now = performance.now()) => {
        if (disposed) return;
        raf = requestAnimationFrame(render);
        const delta = Math.min(Math.max((now - lastFrame) / 1000, 0), 0.05);
        lastFrame = now;
        const currentView = viewRef.current;
        for (const [actuator, tag] of actuators) {
          applyPose(actuator, currentView?.pistons?.[tag] || 'unknown');
          // Amortiguación exponencial independiente de la frecuencia de refresco.
          actuator.current += (actuator.target - actuator.current) * (1 - Math.exp(-5.5 * delta));
          const rodScale = 0.65 + actuator.current * 0.93;
          actuator.rod.scale.y = rodScale;
          actuator.rod.position.y = 1.3 + 0.75 * rodScale;
          actuator.rodTip.position.y = 1.3 + 1.5 * rodScale;
        }
        renderer.render(scene, camera);
      };
      let lastFrame = performance.now();
      render();
    } catch {
      cleanup();
      onErrorRef.current?.('WebGL no está disponible en este navegador');
    }

    return cleanup;
  }, []);

  const empty = EMPTY_AVAILABILITIES.has(view?.availability);
  return (
    <div
      style={{ position: 'absolute', inset: 0 }}
      role="img"
      aria-label={`Vista 3D de la celda neumática. ${view?.labels?.status || 'Sin lectura'}. ${view?.labels?.freshness || ''}. Geometría representativa, no una medición.`}
      data-twin-3d="1"
      data-testid="twin-3d"
    >
      <div ref={hostRef} style={{ position: 'absolute', inset: 0 }} aria-hidden="true" />
      <div style={{
        position: 'absolute',
        top: 10,
        left: 10,
        padding: '3px 7px',
        borderRadius: 4,
        background: 'rgba(8, 16, 31, 0.82)',
        border: '1px solid #334155',
        color: '#7dd3fc',
        fontSize: 10,
        fontFamily: 'monospace',
        letterSpacing: '0.04em',
      }}>
        3D · GEOMETRÍA REPRESENTATIVA
      </div>
      {empty && (
        <div style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          background: 'rgba(8, 16, 31, 0.72)',
          color: '#cbd5e1',
          textAlign: 'center',
          padding: 20,
        }} data-testid="twin-3d-empty">
          <strong style={{ fontSize: 14, fontFamily: 'monospace' }}>SIN LECTURA VÁLIDA</strong>
          <span style={{ fontSize: 11, color: '#94a3b8', maxWidth: 440 }}>
            La celda 3D no declara posición sin una lectura. El esquema SVG sigue disponible.
          </span>
        </div>
      )}
    </div>
  );
}
