// firepower1010.js — Cisco Firepower 1010 (ftd-ot / ftd-it, cuerpo identico)
//
// Escala comun 0.0055 u/mm · X ancho, Y arriba, Z fondo · frente real +Z,
// posterior -Z · base del conjunto en Y = 0.
// Sin imports ni assets externos: dibuja con box(group, size, position, material)
// y solo con los materiales inyectados. position = centro de la caja (three.js).
// Frente vacio de conectores y LED; el posterior es la cara de I/O.
// Posterior (-Z): la izquierda del dibujo corresponde a +X.

const S = 0.0055;

export function buildFirepower1010(group, box, materials) {
  const M = materials || {};

  // Envolvente 199.4 x 205.0 x 46.2 mm.
  const W = 199.4 * S;
  const D = 205.0 * S;
  const H = 46.2 * S;
  const FZ = D / 2;
  const RZ = -D / 2;
  const yTop = 0.1595; // fila superior (impares)
  const yBot = 0.0935; // fila inferior (pares)

  const put = (size, center, material, name) => {
    const mesh = box(group, size, center, material);
    if (mesh && name) mesh.name = name;
    return mesh;
  };

  // u = mm desde el borde izquierdo del dibujo posterior.
  const xRear = (u) => W / 2 - u * S;

  // --- Chasis oscuro con base tipo pie y juntas ----------------------------
  put([W - 0.020, 0.014, D - 0.020], [0, 0.007, 0], M.black, 'base');
  put([W, H - 0.014, D], [0, (H + 0.014) / 2, 0], M.dark, 'chassis');
  put([W - 0.020, 0.006, 0.004], [0, 0.032, FZ + 0.001], M.black, 'front-seam');
  put([0.090, 0.014, 0.003], [W / 2 - 0.130, 0.078, FZ + 0.0015], M.metal, 'front-badge');

  // Respiraderos laterales discretos (pasivos, sin ventilador visible).
  [-1, 1].forEach((sx) => {
    for (let i = 0; i < 4; i += 1) {
      put([0.004, 0.018, 0.260], [sx * (W / 2 + 0.001), 0.085 + i * 0.032, -0.060], M.black, 'deco-vent-' + (sx < 0 ? 'l' : 'r') + i);
    }
  });

  // Esquina de estado en la tapa, junto al posterior: marcas apagadas.
  put([0.085, 0.003, 0.045], [W / 2 - 0.095, H + 0.0015, -D / 2 + 0.075], M.black, 'deco-status-plate');
  put([0.012, 0.002, 0.008], [W / 2 - 0.075, H + 0.0035, -D / 2 + 0.062], M.metal, 'deco-status-a');
  put([0.012, 0.002, 0.008], [W / 2 - 0.095, H + 0.0035, -D / 2 + 0.062], M.metal, 'deco-status-b');

  // --- RJ45 del posterior: carcasa + boca oscura ---------------------------
  const jackRear = (name, x, y, w, h) => {
    const shell = 0.009;
    put([w + 0.010, h + 0.010, shell], [x, y, RZ - shell / 2], M.dark, name + '-frame');
    put([w, h * 0.66, 0.003], [x, y, RZ - shell - 0.0015], M.black, name);
    return [x, y, RZ - shell - 0.003];
  };

  // --- Posterior: 8 datos en 2 filas de 4 (1/2, 3/4, 5/6, 7/8 por columna)
  const colU = [55, 72, 89, 106];
  const named = { 2: 'e12', 4: 'e14' };

  const ports = {};
  colU.forEach((u, col) => {
    const x = xRear(u);
    for (let row = 0; row < 2; row += 1) {
      const n = col * 2 + row + 1;
      const id = named[n];
      const tag = n < 10 ? '0' + n : String(n);
      const name = id ? 'jack-' + id : 'deco-jack-p' + tag;
      const anchor = jackRear(name, x, row === 0 ? yTop : yBot, 0.066, 0.044);
      if (id) ports[id] = anchor;
    }
  });

  // Alimentacion externa a la izquierda del dibujo.
  const dcX = xRear(24);
  put([0.058, 0.044, 0.010], [dcX, yBot, RZ - 0.005], M.dark, 'deco-dc-jack');
  put([0.028, 0.026, 0.005], [dcX, yBot, RZ - 0.012], M.black, 'deco-dc-cavity');

  // Gestion encima de consola; Mini-USB y USB-A al lado.
  jackRear('deco-mgmt', xRear(138), 0.168, 0.062, 0.040);
  jackRear('deco-console', xRear(138), yBot, 0.062, 0.040);

  put([0.052, 0.030, 0.008], [xRear(158), yBot, RZ - 0.004], M.dark, 'deco-miniusb-frame');
  put([0.034, 0.016, 0.004], [xRear(158), yBot, RZ - 0.010], M.black, 'deco-miniusb');

  put([0.082, 0.038, 0.008], [xRear(176), yBot + 0.004, RZ - 0.004], M.dark, 'deco-usba-frame');
  put([0.066, 0.022, 0.004], [xRear(176), yBot + 0.004, RZ - 0.010], M.black, 'deco-usba');

  return {
    height: H,
    labelAnchor: [0, H + 0.13, 0],
    ports,
  };
}
