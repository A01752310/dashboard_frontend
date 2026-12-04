// catalyst2960.js — Cisco Catalyst WS-C2960-24TT-L
//
// Escala comun 0.0055 u/mm · X ancho, Y arriba, Z fondo · frente real +Z,
// posterior -Z · base del conjunto en Y = 0.
// Sin imports ni assets externos: dibuja con box(group, size, position, material)
// y solo con los materiales inyectados. position = centro de la caja (three.js).
// Frente: 24 Fast Ethernet (2 bloques de 2x6, impar arriba / par abajo) + 2 uplinks.
// Orejas de rack fuera de la envolvente: no se modelan (montaje opcional).

const S = 0.0055;

export function buildCatalyst2960(group, box, materials) {
  const M = materials || {};

  // Envolvente 444.5 x 236.2 x 43.9 mm (1 RU).
  const W = 444.5 * S;
  const D = 236.2 * S;
  const H = 43.9 * S;
  const FZ = D / 2;
  const RZ = -D / 2;
  const YC = H / 2;

  const put = (size, center, material, name) => {
    const mesh = box(group, size, center, material);
    if (mesh && name) mesh.name = name;
    return mesh;
  };

  // u = mm desde el borde izquierdo del dibujo. Frente (+Z): izquierda = -X.
  const xFront = (u) => -W / 2 + u * S;
  // Posterior (-Z): izquierda del dibujo = +X.
  const xRear = (u) => W / 2 - u * S;

  // --- Chasis --------------------------------------------------------------
  put([W, H, D - 0.012], [0, YC, -0.006], M.metal, 'chassis');
  const bez = FZ - 0.006;
  put([W, 0.032, 0.012], [0, H - 0.016, bez], M.metal, 'bezel-top');
  put([W, 0.026, 0.012], [0, 0.013, bez], M.metal, 'bezel-bottom');
  put([0.034, H - 0.058, 0.012], [-W / 2 + 0.017, YC, bez], M.metal, 'bezel-left');
  put([0.034, H - 0.058, 0.012], [W / 2 - 0.017, YC, bez], M.metal, 'bezel-right');
  put([W - 0.080, H - 0.070, 0.006], [0, YC, FZ - 0.009], M.dark, 'front-plate');

  // --- Bloque LED / MODE en el extremo izquierdo, marcas apagadas ----------
  put([0.210, 0.050, 0.004], [xFront(34), 0.128, FZ - 0.004], M.black, 'deco-led-panel');
  put([0.042, 0.024, 0.006], [xFront(20), 0.128, FZ - 0.001], M.dark, 'deco-mode-button');
  [38, 44, 50].forEach((u, i) => {
    put([0.009, 0.007, 0.003], [xFront(u), 0.128, FZ - 0.0005], M.metal, 'deco-led-' + (i + 1));
  });

  // --- RJ45 frontales ------------------------------------------------------
  const jackFront = (name, x, y, w, h) => {
    const shell = 0.010;
    put([w + 0.010, h + 0.010, shell], [x, y, FZ - 0.006 + shell / 2], M.dark, name + '-frame');
    put([w, h * 0.66, 0.003], [x, y, FZ + shell - 0.0045], M.black, name);
    return [x, y, FZ + shell - 0.003];
  };

  // Columnas: dos bloques de 2x6 y luego los uplinks, corridos a la derecha.
  const colU = [201, 216.5, 232, 247.5, 263, 278.5, 299.5, 315, 330.5, 346, 361.5, 377];
  const yTop = 0.1595; // fila de impares
  const yBot = 0.0853; // fila de pares
  const named = { 1: 'fa01', 2: 'fa02', 4: 'fa04', 5: 'fa05', 10: 'fa10', 12: 'fa12' };

  const ports = {};
  colU.forEach((u, col) => {
    const x = xFront(u);
    for (let row = 0; row < 2; row += 1) {
      const n = col * 2 + row + 1;
      const id = named[n];
      const tag = n < 10 ? '0' + n : String(n);
      const name = id ? 'jack-' + id : 'deco-jack-p' + tag;
      const anchor = jackFront(name, x, row === 0 ? yTop : yBot, 0.066, 0.044);
      if (id) ports[id] = anchor;
    }
  });

  // Uplinks Gigabit de cobre separados del banco Fast Ethernet.
  ports.gi01 = jackFront('jack-gi01', xFront(397), 0.122, 0.066, 0.044);
  jackFront('deco-jack-upp2', xFront(421), 0.122, 0.066, 0.044);

  // --- Posterior -----------------------------------------------------------
  const acX = xRear(45);
  put([0.150, 0.100, 0.012], [acX, 0.121, RZ - 0.006], M.dark, 'deco-ac');
  put([0.112, 0.064, 0.006], [acX, 0.121, RZ - 0.014], M.black, 'deco-ac-cavity');

  put([0.100, 0.045, 0.008], [xRear(92), 0.121, RZ - 0.004], M.dark, 'deco-console-frame');
  put([0.066, 0.030, 0.004], [xRear(92), 0.121, RZ - 0.010], M.black, 'deco-console');

  put([0.240, 0.045, 0.003], [xRear(140), 0.058, RZ - 0.0015], M.dark, 'deco-label-plate');

  // Rejillas de ventilacion (perforaciones, sin ventilador visible).
  [0, 1, 2, 3, 4].forEach((i) => {
    put([0.008, 0.095, 0.004], [-1.02 - i * 0.030, 0.121, RZ - 0.001], M.black, 'deco-vent-' + i);
  });

  return {
    height: H,
    labelAnchor: [0, H + 0.14, 0],
    ports,
  };
}
