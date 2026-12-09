// Minimal solid-modelling kit for the stand: builds watertight triangle meshes from stacked
// extrusions, exports binary STL and verifies the result is a closed 2-manifold.

export class Mesh {
  constructor(name = 'part') {
    this.name = name;
    this.pos = [];
    this.idx = [];
    this.map = new Map();
  }
  /** Vertex index for (x,y,z); identical coordinates share one vertex (needed for watertightness). */
  v(x, y, z) {
    const k = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
    let i = this.map.get(k);
    if (i === undefined) {
      i = this.pos.length / 3;
      this.pos.push(x, y, z);
      this.map.set(k, i);
    }
    return i;
  }
  tri(a, b, c) {
    if (a !== b && b !== c && a !== c) this.idx.push(a, b, c);
  }
  get triangles() { return this.idx.length / 3; }
}

// ------------------------------------------------------------------ 2D helpers
export function area2(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, y0] = ring[i], [x1, y1] = ring[(i + 1) % ring.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}
export const ccw = (ring) => (area2(ring) < 0 ? [...ring].reverse() : ring);
export const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
export function circle(cx, cy, r, n = 32, phase = 0) {
  const out = [];
  for (let k = 0; k < n; k++) {
    const a = phase + (2 * Math.PI * k) / n;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}
/** Regular polygon whose inscribed circle has radius r (so a printed hole is at least r). */
export const holeCircle = (cx, cy, r, n = 24) => circle(cx, cy, r / Math.cos(Math.PI / n), n, Math.PI / n);
export const translate = (ring, dx, dy) => ring.map(([x, y]) => [x + dx, y + dy]);

function addTri2D(m, a, b, c, z, up) {
  // a, b, c are [x, y]; orient so the normal points +z (up) or -z.
  const cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(cr) < 1e-12) return;
  const ia = m.v(a[0], a[1], z), ib = m.v(b[0], b[1], z), ic = m.v(c[0], c[1], z);
  if ((cr > 0) === up) m.tri(ia, ib, ic); else m.tri(ia, ic, ib);
}

/** Convex (or star-shaped) polygon face, triangulated as a fan from its centroid. */
export function fanFace(m, ring, z, up) {
  let cx = 0, cy = 0;
  for (const [x, y] of ring) { cx += x; cy += y; }
  const c = [cx / ring.length, cy / ring.length];
  for (let i = 0; i < ring.length; i++) addTri2D(m, c, ring[i], ring[(i + 1) % ring.length], z, up);
}

/**
 * Face between two CCW rings that are star-shaped around the inner ring's centre (e.g. a square
 * with a round hole). Every boundary vertex is used, so neighbouring faces stay watertight.
 */
export function annulusFace(m, outer, inner, z, up) {
  outer = ccw(outer); inner = ccw(inner);
  let cx = 0, cy = 0;
  for (const [x, y] of inner) { cx += x; cy += y; }
  cx /= inner.length; cy /= inner.length;
  const TAU = Math.PI * 2;
  const ang = ([x, y]) => Math.atan2(y - cy, x - cx);
  // Stitch the two rings together: start at the inner vertex closest (in angle) to outer[0], then
  // repeatedly add the triangle with the shorter new diagonal, rejecting folded (clockwise) ones.
  const a0 = ang(outer[0]);
  let j0 = 0, best = Infinity;
  for (let j = 0; j < inner.length; j++) {
    let d = Math.abs(ang(inner[j]) - a0);
    if (d > Math.PI) d = TAU - d;
    if (d < best) { best = d; j0 = j; }
  }
  const O = [...outer, outer[0]];
  const I = [];
  for (let k = 0; k <= inner.length; k++) I.push(inner[(j0 + k) % inner.length]);
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
  let i = 0, j = 0;
  const nO = O.length - 1, nI = I.length - 1;
  while (i < nO || j < nI) {
    let advO;
    if (i >= nO) advO = false;
    else if (j >= nI) advO = true;
    else {
      const okO = cross(O[i], O[i + 1], I[j]) > 0;
      const okI = cross(O[i], I[j + 1], I[j]) > 0;
      advO = okO && (!okI || d2(O[i + 1], I[j]) <= d2(O[i], I[j + 1]));
    }
    if (advO) { addTri2D(m, O[i], O[i + 1], I[j], z, up); i++; }
    else { addTri2D(m, O[i], I[j + 1], I[j], z, up); j++; }
  }
}

/** Rotate a ring about its centroid by a tiny angle. Used to keep separate holes from sharing
 *  exactly collinear edges, which would make ear clipping drop vertices. */
export function nudge(ring, k) {
  let cx = 0, cy = 0;
  for (const [x, y] of ring) { cx += x; cy += y; }
  cx /= ring.length; cy /= ring.length;
  let rmax = 0;
  for (const [x, y] of ring) rmax = Math.max(rmax, Math.hypot(x - cx, y - cy));
  const a = (0.004 * (k + 1)) / Math.max(1, rmax); // corners move ~0.004 mm per step
  const c = Math.cos(a), s = Math.sin(a);
  return ring.map(([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]);
}

/** Face of a polygon with any number of holes (ear clipping). */
export function polyFace(m, outer, holes, z, up) {
  const data = [];
  const holeIdx = [];
  for (const [x, y] of ccw(outer)) data.push(x, y);
  for (const h of holes) {
    holeIdx.push(data.length / 2);
    for (const [x, y] of [...ccw(h)].reverse()) data.push(x, y);
  }
  const tris = earcut(data, holeIdx);
  for (let t = 0; t < tris.length; t += 3) {
    const p = (k) => [data[2 * tris[t + k]], data[2 * tris[t + k] + 1]];
    addTri2D(m, p(0), p(1), p(2), z, up);
  }
}

/**
 * Vertical wall along a ring from z0 to z1. solidInside = true for an outer boundary (normals
 * point away from the ring's interior), false for a hole (normals point into the hole).
 */
export function wall(m, ring, z0, z1, solidInside = true) {
  ring = ccw(ring);
  for (let i = 0; i < ring.length; i++) {
    const [x0, y0] = ring[i], [x1, y1] = ring[(i + 1) % ring.length];
    const a = m.v(x0, y0, z0), b = m.v(x1, y1, z0), c = m.v(x1, y1, z1), d = m.v(x0, y0, z1);
    if (solidInside) { m.tri(a, b, c); m.tri(a, c, d); } else { m.tri(a, c, b); m.tri(a, d, c); }
  }
}

/** Side surface between two rings with equal vertex counts (chamfers, tapers). */
export function loft(m, ringA, zA, ringB, zB, solidInside = true) {
  for (let i = 0; i < ringA.length; i++) {
    const j = (i + 1) % ringA.length;
    const a = m.v(ringA[i][0], ringA[i][1], zA), b = m.v(ringA[j][0], ringA[j][1], zA);
    const c = m.v(ringB[j][0], ringB[j][1], zB), d = m.v(ringB[i][0], ringB[i][1], zB);
    if ((zB > zA) === solidInside) { m.tri(a, b, c); m.tri(a, c, d); } else { m.tri(a, c, b); m.tri(a, d, c); }
  }
}

// ------------------------------------------------------------------ validation & export
export function checkMesh(m) {
  const edges = new Map();
  const T = m.idx;
  for (let t = 0; t < T.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = T[t + e], b = T[t + ((e + 1) % 3)];
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      const rec = edges.get(key) || [0, 0];
      rec[0]++;
      rec[1] += a < b ? 1 : -1;
      edges.set(key, rec);
    }
  }
  let open = 0, nonManifold = 0, flipped = 0;
  for (const [, [n, s]] of edges) {
    if (n === 1) open++;
    else if (n > 2) nonManifold++;
    else if (s !== 0) flipped++;
  }
  let vol = 0;
  const P = m.pos;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], P[i + k]); mx[k] = Math.max(mx[k], P[i + k]); }
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t] * 3, b = T[t + 1] * 3, c = T[t + 2] * 3;
    vol += (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6;
  }
  const V = P.length / 3, E = edges.size, F = T.length / 3;
  return {
    ok: open === 0 && nonManifold === 0 && flipped === 0 && vol > 0,
    open, nonManifold, flipped, volume: vol, triangles: F, vertices: V, euler: V - E + F,
    size: [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]], min: mn, max: mx,
  };
}

export function toSTL(m) {
  const n = m.idx.length / 3;
  const buf = new ArrayBuffer(84 + n * 50);
  const dv = new DataView(buf);
  const header = `Card Grader stand - ${m.name}`.slice(0, 79);
  for (let i = 0; i < header.length; i++) dv.setUint8(i, header.charCodeAt(i) & 0x7f);
  dv.setUint32(80, n, true);
  const P = m.pos, T = m.idx;
  let o = 84;
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t] * 3, b = T[t + 1] * 3, c = T[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    for (const v of [nx, ny, nz, P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2], P[c], P[c + 1], P[c + 2]]) {
      dv.setFloat32(o, v, true);
      o += 4;
    }
    dv.setUint16(o, 0, true);
    o += 2;
  }
  return buf;
}

// ------------------------------------------------------------------ earcut
// Compact ear-clipping triangulation with hole bridging (after the well-known "earcut" algorithm).
export function earcut(data, holeIndices) {
  const hasHoles = holeIndices && holeIndices.length;
  const outerLen = hasHoles ? holeIndices[0] * 2 : data.length;
  let outerNode = linkedList(data, 0, outerLen, true);
  const triangles = [];
  if (!outerNode || outerNode.next === outerNode.prev) return triangles;
  if (hasHoles) outerNode = eliminateHoles(data, holeIndices, outerNode);
  earcutLinked(outerNode, triangles, 0);
  return triangles;
}

function linkedList(data, start, end, clockwise) {
  let last;
  if (clockwise === signedArea(data, start, end) > 0) {
    for (let i = start; i < end; i += 2) last = insertNode(i / 2, data[i], data[i + 1], last);
  } else {
    for (let i = end - 2; i >= start; i -= 2) last = insertNode(i / 2, data[i], data[i + 1], last);
  }
  if (last && equals(last, last.next)) { removeNode(last); last = last.next; }
  return last;
}

function filterPoints(start, end) {
  if (!start) return start;
  if (!end) end = start;
  let p = start, again;
  do {
    again = false;
    if (!p.steiner && (equals(p, p.next) || area(p.prev, p, p.next) === 0)) {
      removeNode(p);
      p = end = p.prev;
      if (p === p.next) break;
      again = true;
    } else {
      p = p.next;
    }
  } while (again || p !== end);
  return end;
}

function earcutLinked(ear, triangles, pass) {
  if (!ear) return;
  let stop = ear;
  while (ear.prev !== ear.next) {
    const prev = ear.prev, next = ear.next;
    if (isEar(ear)) {
      triangles.push(prev.i, ear.i, next.i);
      removeNode(ear);
      ear = next.next;
      stop = next.next;
      continue;
    }
    ear = next;
    if (ear === stop) {
      if (!pass) earcutLinked(filterPoints(ear), triangles, 1);
      else if (pass === 1) earcutLinked(cureLocalIntersections(filterPoints(ear), triangles), triangles, 2);
      else if (pass === 2) splitEarcut(ear, triangles);
      break;
    }
  }
}

function isEar(ear) {
  const a = ear.prev, b = ear, c = ear.next;
  if (area(a, b, c) >= 0) return false;
  const x0 = Math.min(a.x, b.x, c.x), y0 = Math.min(a.y, b.y, c.y), x1 = Math.max(a.x, b.x, c.x), y1 = Math.max(a.y, b.y, c.y);
  let p = c.next;
  while (p !== a) {
    if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 &&
        pointInTriangle(a.x, a.y, b.x, b.y, c.x, c.y, p.x, p.y) && area(p.prev, p, p.next) >= 0) return false;
    p = p.next;
  }
  return true;
}

function cureLocalIntersections(start, triangles) {
  let p = start;
  do {
    const a = p.prev, b = p.next.next;
    if (!equals(a, b) && intersects(a, p, p.next, b) && locallyInside(a, b) && locallyInside(b, a)) {
      triangles.push(a.i, p.i, b.i);
      removeNode(p);
      removeNode(p.next);
      p = start = b;
    }
    p = p.next;
  } while (p !== start);
  return filterPoints(p);
}

function splitEarcut(start, triangles) {
  let a = start;
  do {
    let b = a.next.next;
    while (b !== a.prev) {
      if (a.i !== b.i && isValidDiagonal(a, b)) {
        let c = splitPolygon(a, b);
        a = filterPoints(a, a.next);
        c = filterPoints(c, c.next);
        earcutLinked(a, triangles, 0);
        earcutLinked(c, triangles, 0);
        return;
      }
      b = b.next;
    }
    a = a.next;
  } while (a !== start);
}

function eliminateHoles(data, holeIndices, outerNode) {
  const queue = [];
  for (let i = 0; i < holeIndices.length; i++) {
    const start = holeIndices[i] * 2;
    const end = i < holeIndices.length - 1 ? holeIndices[i + 1] * 2 : data.length;
    const list = linkedList(data, start, end, false);
    if (list === list.next) list.steiner = true;
    queue.push(getLeftmost(list));
  }
  queue.sort((a, b) => a.x - b.x);
  for (const h of queue) outerNode = eliminateHole(h, outerNode);
  return outerNode;
}

function eliminateHole(hole, outerNode) {
  const bridge = findHoleBridge(hole, outerNode);
  if (!bridge) return outerNode;
  const bridgeReverse = splitPolygon(bridge, hole);
  filterPoints(bridgeReverse, bridgeReverse.next);
  return filterPoints(bridge, bridge.next);
}

function findHoleBridge(hole, outerNode) {
  let p = outerNode;
  const hx = hole.x, hy = hole.y;
  let qx = -Infinity, m;
  do {
    if (hy <= p.y && hy >= p.next.y && p.next.y !== p.y) {
      const x = p.x + ((hy - p.y) * (p.next.x - p.x)) / (p.next.y - p.y);
      if (x <= hx && x > qx) {
        qx = x;
        m = p.x < p.next.x ? p : p.next;
        if (x === hx) return m;
      }
    }
    p = p.next;
  } while (p !== outerNode);
  if (!m) return null;
  const stop = m, mx = m.x, my = m.y;
  let tanMin = Infinity;
  p = m;
  do {
    if (hx >= p.x && p.x >= mx && hx !== p.x &&
        pointInTriangle(hy < my ? hx : qx, hy, mx, my, hy < my ? qx : hx, hy, p.x, p.y)) {
      const tan = Math.abs(hy - p.y) / (hx - p.x);
      if (locallyInside(p, hole) && (tan < tanMin || (tan === tanMin && (p.x > m.x || (p.x === m.x && sectorContainsSector(m, p)))))) {
        m = p;
        tanMin = tan;
      }
    }
    p = p.next;
  } while (p !== stop);
  return m;
}

const sectorContainsSector = (m, p) => area(m.prev, m, p.prev) < 0 && area(p.next, m, m.next) < 0;

function getLeftmost(start) {
  let p = start, leftmost = start;
  do {
    if (p.x < leftmost.x || (p.x === leftmost.x && p.y < leftmost.y)) leftmost = p;
    p = p.next;
  } while (p !== start);
  return leftmost;
}

const pointInTriangle = (ax, ay, bx, by, cx, cy, px, py) =>
  (cx - px) * (ay - py) >= (ax - px) * (cy - py) &&
  (ax - px) * (by - py) >= (bx - px) * (ay - py) &&
  (bx - px) * (cy - py) >= (cx - px) * (by - py);

function isValidDiagonal(a, b) {
  return a.next.i !== b.i && a.prev.i !== b.i && !intersectsPolygon(a, b) &&
    ((locallyInside(a, b) && locallyInside(b, a) && middleInside(a, b) && (area(a.prev, a, b.prev) || area(a, b.prev, b))) ||
     (equals(a, b) && area(a.prev, a, a.next) > 0 && area(b.prev, b, b.next) > 0));
}

const area = (p, q, r) => (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y);
const equals = (p1, p2) => p1.x === p2.x && p1.y === p2.y;
const sign = (n) => (n > 0 ? 1 : n < 0 ? -1 : 0);
const onSegment = (p, q, r) => q.x <= Math.max(p.x, r.x) && q.x >= Math.min(p.x, r.x) && q.y <= Math.max(p.y, r.y) && q.y >= Math.min(p.y, r.y);

function intersects(p1, q1, p2, q2) {
  const o1 = sign(area(p1, q1, p2)), o2 = sign(area(p1, q1, q2)), o3 = sign(area(p2, q2, p1)), o4 = sign(area(p2, q2, q1));
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(p1, p2, q1)) return true;
  if (o2 === 0 && onSegment(p1, q2, q1)) return true;
  if (o3 === 0 && onSegment(p2, p1, q2)) return true;
  if (o4 === 0 && onSegment(p2, q1, q2)) return true;
  return false;
}

function intersectsPolygon(a, b) {
  let p = a;
  do {
    if (p.i !== a.i && p.next.i !== a.i && p.i !== b.i && p.next.i !== b.i && intersects(p, p.next, a, b)) return true;
    p = p.next;
  } while (p !== a);
  return false;
}

const locallyInside = (a, b) => (area(a.prev, a, a.next) < 0
  ? area(a, b, a.next) >= 0 && area(a, a.prev, b) >= 0
  : area(a, b, a.prev) < 0 || area(a, a.next, b) < 0);

function middleInside(a, b) {
  let p = a, inside = false;
  const px = (a.x + b.x) / 2, py = (a.y + b.y) / 2;
  do {
    if (((p.y > py) !== (p.next.y > py)) && p.next.y !== p.y && (px < ((p.next.x - p.x) * (py - p.y)) / (p.next.y - p.y) + p.x)) inside = !inside;
    p = p.next;
  } while (p !== a);
  return inside;
}

function splitPolygon(a, b) {
  const a2 = createNode(a.i, a.x, a.y), b2 = createNode(b.i, b.x, b.y), an = a.next, bp = b.prev;
  a.next = b; b.prev = a;
  a2.next = an; an.prev = a2;
  b2.next = a2; a2.prev = b2;
  bp.next = b2; b2.prev = bp;
  return b2;
}

function insertNode(i, x, y, last) {
  const p = createNode(i, x, y);
  if (!last) { p.prev = p; p.next = p; }
  else { p.next = last.next; p.prev = last; last.next.prev = p; last.next = p; }
  return p;
}

function removeNode(p) { p.next.prev = p.prev; p.prev.next = p.next; }
const createNode = (i, x, y) => ({ i, x, y, prev: null, next: null, steiner: false });

function signedArea(data, start, end) {
  let sum = 0;
  for (let i = start, j = end - 2; i < end; i += 2) {
    sum += (data[j] - data[i]) * (data[i + 1] + data[j + 1]);
    j = i;
  }
  return sum;
}
