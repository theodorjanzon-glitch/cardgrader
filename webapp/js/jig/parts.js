// Parametric parts of the card-grading copy stand. All dimensions in millimetres.
//
//   base        matte-black plate with a raised card pedestal, three locating ribs that put the
//               card in the same spot every time, and four column sockets.
//   column x4   plain square posts (printed lying down) that set the camera height.
//   top plate   pegboard with a camera window; the phone lies on it screen-up.
//   pad x4      pegs into the board and lift the phone so the camera bump never touches anything.
//   stop x3     pegs into the board as end stops, so the phone drops into the same position.

import { Mesh, rect, circle, holeCircle, fanFace, annulusFace, polyFace, wall, loft, checkMesh, nudge } from './mesh.js';

export const DEFAULTS = {
  cameraHeight: 110, // lens-to-card distance
  fit: 0.15,         // clearance per side for sockets
  plateW: 150, plateL: 170, cornerR: 6,
  pitch: 10, holeD: 5.4, windowCells: 5,
  baseT: 6, plateT: 7, sockDepth: 5,
  col: 12, colChamfer: 0.6,
  pedW: 55, pedL: 80, pedH: 1.5,
  cardW: 63, cardL: 88, cardT: 0.32, cardGap: 0.3,
  ribW: 1.8, ribAbove: 1.2,
  pegD: 4.9, pegL: 5,
  padD: 14, padH: 6,
  stopW: 10, stopH: 18,
};

export const PRESETS = [
  { h: 110, label: '110 mm', hint: 'Most Android phones and iPhones up to the 12 / 13 non-Pro (focus from ~10 cm)' },
  { h: 150, label: '150 mm', hint: 'Phones that blur at 110 mm, or a 2× lens' },
  { h: 200, label: '200 mm', hint: 'iPhone 13 Pro and newer Pro models (main camera focuses from ~20 cm)' },
];

export function derive(p) {
  const cardTop = p.baseT + p.pedH + p.cardT;
  const colLen = p.cameraHeight + 2 * p.sockDepth - p.plateT - p.padH + p.pedH + p.cardT;
  const cx = p.plateW / 2 - p.pitch, cy = p.plateL / 2 - p.pitch;
  return {
    cardTop,
    colLen,
    colPos: [[-cx, -cy], [cx, -cy], [cx, cy], [-cx, cy]],
    plateBottom: p.baseT - p.sockDepth + colLen - p.sockDepth,
    lensZ: p.baseT - p.sockDepth + colLen - p.sockDepth + p.plateT + p.padH,
  };
}

function roundedRect(x0, y0, x1, y1, r, seg = 6) {
  const pts = [];
  const corners = [[x1 - r, y0 + r, -90], [x1 - r, y1 - r, 0], [x0 + r, y1 - r, 90], [x0 + r, y0 + r, 180]];
  for (const [cx, cy, a0] of corners) {
    for (let k = 0; k <= seg; k++) {
      const a = ((a0 + (90 * k) / seg) * Math.PI) / 180;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  }
  return pts;
}

/** Closed box (axis aligned). */
export function addBox(m, x0, y0, z0, x1, y1, z1) {
  const r = rect(x0, y0, x1, y1);
  fanFace(m, r, z0, false);
  fanFace(m, r, z1, true);
  wall(m, r, z0, z1, true);
}

// ------------------------------------------------------------------ base
export function makeBase(p = DEFAULTS) {
  const d = derive(p);
  const m = new Mesh('base');
  const W = p.plateW, L = p.plateL, T = p.baseT;
  const outer = roundedRect(-W / 2, -L / 2, W / 2, L / 2, p.cornerR);
  const s = p.col / 2 + p.fit;
  // Holes in the top face get distinct, imperceptible rotations (micrometres) so no two of them
  // share an exactly collinear edge.
  let k = 0;
  const sockets = d.colPos.map(([x, y]) => nudge(rect(x - s, y - s, x + s, y + s), k++));
  const ped = nudge(rect(-p.pedW / 2, -p.pedL / 2, p.pedW / 2, p.pedL / 2), k++);
  // Locating ribs: two against the card's left edge, one against its bottom edge. Their contact
  // faces stay exactly where they should be (the nudge is far below printer resolution).
  const cl = -p.cardW / 2 - p.cardGap, cb = -p.cardL / 2 - p.cardGap;
  const ribs = [
    nudge(rect(cl - p.ribW, -28, cl, -20), k++),
    nudge(rect(cl - p.ribW, 20, cl, 28), k++),
    nudge(rect(-5, cb - p.ribW, 5, cb), k++),
  ];
  const ribTop = d.cardTop + p.ribAbove;
  // Orientation arrow (debossed) pointing to the "top" end where the phone's top goes.
  const arrow = nudge([[0, L / 2 - 14], [-7, L / 2 - 24], [7, L / 2 - 24]], k++);
  const arrowDepth = 0.8;

  fanFace(m, outer, 0, false);
  wall(m, outer, 0, T, true);
  for (const sk of sockets) {
    fanFace(m, sk, T - p.sockDepth, true);
    wall(m, sk, T - p.sockDepth, T, false);
  }
  fanFace(m, ped, T + p.pedH, true);
  wall(m, ped, T, T + p.pedH, true);
  for (const r of ribs) {
    fanFace(m, r, ribTop, true);
    wall(m, r, T, ribTop, true);
  }
  fanFace(m, arrow, T - arrowDepth, true);
  wall(m, arrow, T - arrowDepth, T, false);
  polyFace(m, outer, [...sockets, ped, ...ribs, arrow], T, true);
  return m;
}

// ------------------------------------------------------------------ top plate (pegboard)
export function makeTopPlate(p = DEFAULTS) {
  const m = new Mesh('top_plate');
  const P = p.pitch, T = p.plateT;
  const nx = Math.round(p.plateW / P), ny = Math.round(p.plateL / P);
  const X0 = -(nx * P) / 2, Y0 = -(ny * P) / 2;
  const gx = (i) => X0 + i * P, gy = (j) => Y0 + j * P;
  const r = Math.min(p.cornerR, P * 0.8);
  const seg = 6;
  // Cell map: 'hole', 'win' (camera window), 'sock' (2x2 corner block with a column socket).
  const type = [];
  const w0x = Math.floor((nx - p.windowCells) / 2), w0y = Math.floor((ny - p.windowCells) / 2);
  for (let i = 0; i < nx; i++) {
    type.push([]);
    for (let j = 0; j < ny; j++) {
      let t = 'hole';
      if (i >= w0x && i < w0x + p.windowCells && j >= w0y && j < w0y + p.windowCells) t = 'win';
      if ((i < 2 || i >= nx - 2) && (j < 2 || j >= ny - 2)) t = 'sock';
      type[i].push(t);
    }
  }
  const arc = (cx, cy, a0) => {
    const pts = [];
    for (let k = 0; k <= seg; k++) {
      const a = ((a0 + (90 * k) / seg) * Math.PI) / 180;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return pts;
  };
  const xmin = gx(0), xmax = gx(nx), ymin = gy(0), ymax = gy(ny);
  // Plate outline (CCW) through every grid point on the boundary, with rounded corners.
  const outline = [];
  for (let i = 1; i < nx; i++) outline.push([gx(i), ymin]);
  outline.push(...arc(xmax - r, ymin + r, -90));
  for (let j = 1; j < ny; j++) outline.push([xmax, gy(j)]);
  outline.push(...arc(xmax - r, ymax - r, 0));
  for (let i = nx - 1; i >= 1; i--) outline.push([gx(i), ymax]);
  outline.push(...arc(xmin + r, ymax - r, 90));
  for (let j = ny - 1; j >= 1; j--) outline.push([xmin, gy(j)]);
  outline.push(...arc(xmin + r, ymin + r, 180));
  // Window outline (through grid points).
  const win = [];
  const wx0 = w0x, wx1 = w0x + p.windowCells, wy0 = w0y, wy1 = w0y + p.windowCells;
  for (let i = wx0; i < wx1; i++) win.push([gx(i), gy(wy0)]);
  for (let j = wy0; j < wy1; j++) win.push([gx(wx1), gy(j)]);
  for (let i = wx1; i > wx0; i--) win.push([gx(i), gy(wy1)]);
  for (let j = wy1; j > wy0; j--) win.push([gx(wx0), gy(j)]);

  const hr = p.holeD / 2;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      if (type[i][j] !== 'hole') continue;
      const sq = rect(gx(i), gy(j), gx(i + 1), gy(j + 1));
      const hole = holeCircle(gx(i) + P / 2, gy(j) + P / 2, hr, 24);
      annulusFace(m, sq, hole, T, true);
      annulusFace(m, sq, hole, 0, false);
      wall(m, hole, 0, T, false);
    }
  }
  // Corner blocks with blind column sockets opening downwards.
  const s = p.col / 2 + p.fit;
  for (const [ci, cj] of [[0, 0], [nx - 2, 0], [nx - 2, ny - 2], [0, ny - 2]]) {
    const x0 = gx(ci), x1 = gx(ci + 2), y0 = gy(cj), y1 = gy(cj + 2);
    const mx = gx(ci + 1), my = gy(cj + 1);
    const atL = ci === 0, atB = cj === 0;
    // CCW ring of the 2x2 block, with the plate corner rounded.
    let ring;
    if (atL && atB) ring = [[mx, y0], [x1, y0], [x1, my], [x1, y1], [mx, y1], [x0, y1], [x0, my], ...arc(x0 + r, y0 + r, 180)];
    else if (!atL && atB) ring = [[x0, y0], [mx, y0], ...arc(x1 - r, y0 + r, -90), [x1, my], [x1, y1], [mx, y1], [x0, y1], [x0, my]];
    else if (!atL && !atB) ring = [[x0, y0], [mx, y0], [x1, y0], [x1, my], ...arc(x1 - r, y1 - r, 0), [mx, y1], [x0, y1], [x0, my]];
    else ring = [[x0, y0], [mx, y0], [x1, y0], [x1, my], [x1, y1], [mx, y1], ...arc(x0 + r, y1 - r, 90), [x0, my]];
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const sock = rect(cx - s, cy - s, cx + s, cy + s);
    fanFace(m, ring, T, true);
    annulusFace(m, ring, sock, 0, false);
    wall(m, sock, 0, p.sockDepth, false);
    fanFace(m, sock, p.sockDepth, false);
  }
  wall(m, outline, 0, T, true);
  wall(m, win, 0, T, false);
  return m;
}

// ------------------------------------------------------------------ columns
function columnStanding(p, len) {
  const m = new Mesh('column');
  const h = p.col / 2, c = p.colChamfer;
  const small = rect(-h + c, -h + c, h - c, h - c), full = rect(-h, -h, h, h);
  fanFace(m, small, 0, false);
  loft(m, small, 0, full, c, true);
  wall(m, full, c, len - c, true);
  loft(m, full, len - c, small, len, true);
  fanFace(m, small, len, true);
  return m;
}

/** Column rotated to lie flat on the print bed (strongest orientation, no height limit). */
export function makeColumn(p = DEFAULTS) {
  const len = derive(p).colLen;
  const st = columnStanding(p, len);
  const m = new Mesh(`column_${Math.round(p.cameraHeight)}mm`);
  const h = p.col / 2;
  // Rotate +90 degrees about Y: (x, y, z) -> (z, y, -x), then lift so it rests on z = 0.
  const map = [];
  for (let i = 0; i < st.pos.length; i += 3) map.push(m.v(st.pos[i + 2] - len / 2, st.pos[i + 1], -st.pos[i] + h));
  for (let t = 0; t < st.idx.length; t += 3) m.tri(map[st.idx[t]], map[st.idx[t + 1]], map[st.idx[t + 2]]);
  return m;
}

export function makeColumnStanding(p = DEFAULTS) {
  return columnStanding(p, derive(p).colLen);
}

// ------------------------------------------------------------------ phone pads and stops
function addPeg(m, p, z0, ring0) {
  const r = p.pegD / 2;
  const peg = circle(0, 0, r, 24);
  const tip = circle(0, 0, r - 0.45, 24);
  annulusFace(m, ring0, peg, z0, true);
  wall(m, peg, z0, z0 + p.pegL - 0.45, true);
  loft(m, peg, z0 + p.pegL - 0.45, tip, z0 + p.pegL, true);
  fanFace(m, tip, z0 + p.pegL, true);
}

/** Phone support pad (prints pad-down; the peg goes into the board). */
export function makePad(p = DEFAULTS) {
  const m = new Mesh('phone_pad');
  const disc = circle(0, 0, p.padD / 2, 48);
  fanFace(m, disc, 0, false);
  wall(m, disc, 0, p.padH, true);
  addPeg(m, p, p.padH, disc);
  return m;
}

/** End stop for the phone's edges. */
export function makeStop(p = DEFAULTS) {
  const m = new Mesh('phone_stop');
  const h = p.stopW / 2;
  const sq = rect(-h, -h, h, h);
  fanFace(m, sq, 0, false);
  wall(m, sq, 0, p.stopH, true);
  addPeg(m, p, p.stopH, sq);
  return m;
}

// ------------------------------------------------------------------ preview-only props
export function makeCard(p = DEFAULTS) {
  const m = new Mesh('card');
  const o = roundedRect(-p.cardW / 2, -p.cardL / 2, p.cardW / 2, p.cardL / 2, 3, 5);
  fanFace(m, o, 0, false);
  fanFace(m, o, p.cardT, true);
  wall(m, o, 0, p.cardT, true);
  return m;
}

export function makePhone() {
  const m = new Mesh('phone');
  const o = roundedRect(-37, -78, 37, 78, 9, 6);
  fanFace(m, o, 0, false);
  fanFace(m, o, 8, true);
  wall(m, o, 0, 8, true);
  return m;
}

export const PARTS = [
  { id: 'base', file: 'base.stl', name: 'Base', qty: 1, make: makeBase, note: 'Print in matte black. Top surface up; enable ironing for a smooth background.' },
  { id: 'top_plate', file: 'top_plate.stl', name: 'Top plate (pegboard)', qty: 1, make: makeTopPlate, note: 'Flat side down. The column sockets on the underside bridge 12 mm — no supports needed.' },
  { id: 'column', file: null, name: 'Column', qty: 4, make: makeColumn, note: 'Printed lying down. The length sets the camera height.' },
  { id: 'phone_pad', file: 'phone_pad.stl', name: 'Phone pad', qty: 4, make: makePad, note: 'Lifts the phone so the camera bump floats above the board.' },
  { id: 'phone_stop', file: 'phone_stop.stl', name: 'Phone stop', qty: 3, make: makeStop, note: 'Two along one long edge of the phone, one at the top or bottom.' },
];

export function columnFile(p) {
  return `column_${Math.round(p.cameraHeight)}mm.stl`;
}

export function buildAll(p = DEFAULTS) {
  return PARTS.map((part) => {
    const mesh = part.make(p);
    return { ...part, file: part.id === 'column' ? columnFile(p) : part.file, mesh, check: checkMesh(mesh) };
  });
}
