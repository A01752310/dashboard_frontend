// cisco1841.js — Cisco 1841 (instancias router-ot / router-enlace)
//
// Escala comun 0.0055 u/mm · X ancho, Y arriba, Z fondo · frente real +Z,
// posterior -Z · base del conjunto en Y = 0.
// Sin imports ni assets externos: dibuja con box(group, size, position, material)
// y solo con los materiales inyectados. position = centro de la caja (three.js).
// Vistas del posterior (-Z): la izquierda del dibujo corresponde a +X.

const S = 0.0055;

export function buildCisco1841(group, box, materials) {
  const M = materials || {};

  // Envolvente 343 x 274 x 43.9 mm; 47.5 mm de alto con patas de 3.6 mm.
  const W = 343 * S;
  const D = 274 * S;
  const HS = 43.9 * S; // chapa
  const FOOT = 3.6 * S; // patas
  const H = FOOT + HS; // 47.5 mm = cota total de la ficha
  const FZ = D / 2;
  const RZ = -D / 2;
  const Y0 = FOOT; // base de la chapa, sobre las patas
  const YC = Y0 + HS / 2; // eje vertical del panel
  const yJ = YC; // eje de los RJ45

  const put = (size, center, material, name) => {
    const mesh = box(group, size, center, material);
    if (mesh && name) mesh.name = name;
    return mesh;
  };

  // u = mm medidos desde el borde izquierdo del dibujo posterior.
  const xRear = (u) => W / 2 - u * S;

  // --- Patas ---------------------------------------------------------------
  const fx = W / 2 - 0.13;
  const fz = D / 2 - 0.15;
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz], i) => {
    put([0.10, FOOT, 0.10], [sx * fx, FOOT / 2, sz * fz], M.black, 'foot-' + i);
  });

  // --- Chasis: cuerpo con frente rebajado y marco --------------------------
  put([W, HS, D - 0.022], [0, YC, -0.011], M.metal, 'chassis');
  const bez = FZ - 0.011;
  put([W, 0.036, 0.022], [0, Y0 + HS - 0.018, bez], M.metal, 'bezel-top');
  put([W, 0.030, 0.022], [0, Y0 + 0.015, bez], M.metal, 'bezel-bottom');
  put([0.040, HS - 0.066, 0.022], [-W / 2 + 0.020, YC, bez], M.metal, 'bezel-left');
  put([0.040, HS - 0.066, 0.022], [W / 2 - 0.020, YC, bez], M.metal, 'bezel-right');
  put([W - 0.090, HS - 0.075, 0.004], [0, YC, FZ - 0.020], M.dark, 'front-plate');

  // Marcas SYS PWR / SYS ACT apagadas: solo relieve y material, sin emisivos.
  put([0.024, 0.010, 0.004], [-0.300, YC + 0.020, FZ - 0.0165], M.metal, 'led-sys-pwr');
  put([0.024, 0.010, 0.004], [-0.262, YC + 0.020, FZ - 0.0165], M.metal, 'led-sys-act');
  put([0.030, 0.003, 0.002], [-0.300, YC + 0.008, FZ - 0.0170], M.black, 'label-sys-pwr');
  put([0.030, 0.003, 0.002], [-0.262, YC + 0.008, FZ - 0.0170], M.black, 'label-sys-act');

  // --- RJ45 del posterior: carcasa + boca oscura ---------------------------
  // Anclaje en el plano de la boca (centro), no dentro del chasis.
  const jackRear = (name, x, y, w, h) => {
    const shell = 0.009;
    put([w + 0.010, h + 0.010, shell], [x, y, RZ - shell / 2], M.dark, name + '-frame');
    put([w, h * 0.66, 0.003], [x, y, RZ - shell - 0.0015], M.black, name);
    return [x, y, RZ - shell - 0.003];
  };

  // --- Posterior: alimentacion, consola, USB, CF, FE y bahias -------------
  const swX = xRear(277);
  put([0.075, 0.055, 0.010], [swX, YC + 0.030, RZ - 0.005], M.dark, 'deco-switch');
  put([0.028, 0.038, 0.006], [swX, YC + 0.030, RZ - 0.012], M.black, 'deco-switch-rocker');

  const acX = xRear(319);
  put([0.150, 0.110, 0.012], [acX, YC - 0.005, RZ - 0.006], M.dark, 'deco-ac');
  put([0.112, 0.072, 0.006], [acX, YC - 0.005, RZ - 0.014], M.black, 'deco-ac-cavity');

  jackRear('deco-console', xRear(151), yJ + 0.039, 0.066, 0.043);
  jackRear('deco-aux', xRear(151), yJ - 0.039, 0.066, 0.043);

  const usbX = xRear(113.5);
  put([0.060, 0.034, 0.008], [usbX, yJ, RZ - 0.004], M.dark, 'deco-usb');
  put([0.040, 0.020, 0.004], [usbX, yJ, RZ - 0.010], M.black, 'deco-usb-port');

  // CompactFlash: ranura fina.
  put([0.176, 0.030, 0.006], [xRear(46), YC - 0.045, RZ - 0.003], M.black, 'deco-cf');

  // Cotejo figura 2 de Cisco OL-8719-01: columna FE 0/1 arriba de FE 0/0.
  const ports = {
    fa00: jackRear('jack-fa00', xRear(137), yJ - 0.039, 0.060, 0.043),
    fa01: jackRear('jack-fa01', xRear(137), yJ + 0.039, 0.060, 0.043),
  };

  // Bahias WIC/HWIC con tapa ciega neutra (sin tarjetas acreditadas).
  [48, 205].forEach((u, i) => {
    const bx = xRear(u);
    const bayY = YC + 0.027;
    put([0.363, 0.132, 0.008], [bx, bayY, RZ - 0.004], M.dark, 'deco-bay-' + (i + 1));
    put([0.347, 0.116, 0.004], [bx, bayY, RZ - 0.009], M.black, 'deco-bay-cover-' + (i + 1));
    put([0.012, 0.012, 0.004], [bx - 0.166, bayY + 0.056, RZ - 0.012], M.metal, 'deco-bay-screw-' + i + 'a');
    put([0.012, 0.012, 0.004], [bx + 0.166, bayY + 0.056, RZ - 0.012], M.metal, 'deco-bay-screw-' + i + 'b');
  });

  // --- Puntos logicos tunnel0 / tunnel10 (sobre el chasis, no son bocas) ---
  const tz = -0.42;
  put([0.110, 0.006, 0.090], [0.62, H + 0.003, tz], M.dark, 'pad-tunnel0');
  put([0.110, 0.006, 0.090], [-0.62, H + 0.003, tz], M.dark, 'pad-tunnel10');

  ports.tunnel0 = [0.62, H + 0.010, tz];
  ports.tunnel10 = [-0.62, H + 0.010, tz];

  return {
    height: H,
    labelAnchor: [0, H + 0.20, 0],
    ports,
  };
}
