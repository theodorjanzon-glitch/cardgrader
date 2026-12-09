// Card detection: a coarse colour-segmentation pass on a small image followed by sub-pixel edge
// refinement on the full-resolution image.

import { boxBlur, otsu, sampleRGB } from './image.js';
import { fitLineRobust, intersectLines, polygonArea, dist } from './geometry.js';
import { median, quantile } from './util.js';

export const CARD_W_MM = 63;
export const CARD_H_MM = 88;
const CARD_RATIO = CARD_W_MM / CARD_H_MM; // 0.716

function boxRingMedian(img, inner, outer) {
  const { width: w, height: h, data } = img;
  const x0 = Math.max(0, Math.floor(outer.x0)), x1 = Math.min(w, Math.ceil(outer.x1));
  const y0 = Math.max(0, Math.floor(outer.y0)), y1 = Math.min(h, Math.ceil(outer.y1));
  const area = Math.max(1, (x1 - x0) * (y1 - y0));
  const step = Math.max(1, Math.floor(Math.sqrt(area / 12000)));
  const R = [], G = [], B = [];
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      if (inner && x >= inner.x0 && x < inner.x1 && y >= inner.y0 && y < inner.y1) continue;
      const i = (y * w + x) * 4;
      R.push(data[i]); G.push(data[i + 1]); B.push(data[i + 2]);
    }
  }
  if (R.length < 30) return null;
  return [median(R), median(G), median(B)];
}

function expand(box, f, w, h) {
  const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2;
  const hw = ((box.x1 - box.x0) / 2) * f, hh = ((box.y1 - box.y0) / 2) * f;
  return { x0: Math.max(0, cx - hw), y0: Math.max(0, cy - hh), x1: Math.min(w, cx + hw), y1: Math.min(h, cy + hh) };
}

/**
 * Coarse card detection on a small RGBA image (~300-600 px).
 * opts.expectBox: optional {x0,y0,x1,y1} in this image's pixels where the card should be.
 * Returns {quad:[TL,TR,BR,BL], score, bg, ...} or null.
 */
export function detectCardCoarse(img, opts = {}) {
  const { width: w, height: h } = img;
  const cands = [];
  if (opts.expectBox) {
    const b = opts.expectBox;
    const bg = boxRingMedian(img, expand(b, 1.08, w, h), expand(b, 1.2, w, h));
    if (bg) cands.push(bg);
  }
  const m = Math.max(2, Math.round(Math.min(w, h) * 0.035));
  const border = boxRingMedian(img, { x0: m, y0: m, x1: w - m, y1: h - m }, { x0: 0, y0: 0, x1: w, y1: h });
  if (border) cands.push(border);
  let best = null;
  for (const bg of cands) {
    if (best && best.bg && Math.hypot(bg[0] - best.bg[0], bg[1] - best.bg[1], bg[2] - best.bg[2]) < 8) continue;
    const r = segmentAndFit(img, bg, opts);
    if (r && (!best || r.score > best.score)) best = r;
  }
  return best;
}

function segmentAndFit(img, bg, opts) {
  const { width: w, height: h, data } = img;
  const N = w * h;
  const d = new Float32Array(N);
  for (let i = 0, j = 0; i < N; i++, j += 4) {
    const dr = data[j] - bg[0], dg = data[j + 1] - bg[1], db = data[j + 2] - bg[2];
    d[i] = Math.sqrt(dr * dr + dg * dg + db * db);
  }
  const ds = boxBlur(d, w, h, 1);
  let maxD = 0;
  for (let i = 0; i < N; i++) if (ds[i] > maxD) maxD = ds[i];
  if (maxD < 24) return null;
  const T = Math.max(18, otsu(ds, maxD));
  const mask = new Uint8Array(N);
  for (let i = 0; i < N; i++) mask[i] = ds[i] > T ? 1 : 0;

  // Background = everything reachable from the image border through non-mask pixels; the rest is
  // "card or enclosed by card" (this fills dark areas inside the artwork).
  const outside = new Uint8Array(N);
  const stack = new Int32Array(N);
  let sp = 0;
  const seed = (i) => { if (!outside[i] && !mask[i]) { outside[i] = 1; stack[sp++] = i; } };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  while (sp) {
    const i = stack[--sp];
    const x = i % w;
    if (x > 0) seed(i - 1);
    if (x < w - 1) seed(i + 1);
    if (i >= w) seed(i - w);
    if (i < N - w) seed(i + w);
  }

  // Connected components of the non-background region.
  const label = new Int32Array(N);
  const comps = [];
  let nl = 0;
  for (let i0 = 0; i0 < N; i0++) {
    if (outside[i0] || label[i0]) continue;
    nl++;
    let area = 0, sx = 0, sy = 0, touches = 0;
    sp = 0; stack[sp++] = i0; label[i0] = nl;
    while (sp) {
      const i = stack[--sp];
      const x = i % w, y = (i - x) / w;
      area++; sx += x; sy += y;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touches++;
      if (x > 0 && !outside[i - 1] && !label[i - 1]) { label[i - 1] = nl; stack[sp++] = i - 1; }
      if (x < w - 1 && !outside[i + 1] && !label[i + 1]) { label[i + 1] = nl; stack[sp++] = i + 1; }
      if (y > 0 && !outside[i - w] && !label[i - w]) { label[i - w] = nl; stack[sp++] = i - w; }
      if (y < h - 1 && !outside[i + w] && !label[i + w]) { label[i + w] = nl; stack[sp++] = i + w; }
    }
    comps.push({ id: nl, area, cx: sx / area + 0.5, cy: sy / area + 0.5, touches });
  }
  const ecx = opts.expectBox ? (opts.expectBox.x0 + opts.expectBox.x1) / 2 : w / 2;
  const ecy = opts.expectBox ? (opts.expectBox.y0 + opts.expectBox.y1) / 2 : h / 2;
  const diag = Math.hypot(w, h);
  let comp = null, compScore = 0;
  for (const c of comps) {
    const af = c.area / N;
    if (af < 0.03 || af > 0.96) continue;
    const centrality = 1 - Math.min(1, Math.hypot(c.cx - ecx, c.cy - ecy) / (0.5 * diag));
    let s = Math.sqrt(af) * (0.25 + centrality);
    if (c.touches > 0) s *= 0.35;
    if (s > compScore) { compScore = s; comp = c; }
  }
  if (!comp) return null;

  // Orientation from second moments.
  let mxx = 0, myy = 0, mxy = 0;
  for (let i = 0; i < N; i++) {
    if (label[i] !== comp.id) continue;
    const x = (i % w) + 0.5 - comp.cx, y = Math.floor(i / w) + 0.5 - comp.cy;
    mxx += x * x; myy += y * y; mxy += x * y;
  }
  const theta = 0.5 * Math.atan2(2 * mxy, mxx - myy); // major axis
  const ca = Math.cos(theta), sa = Math.sin(theta);

  // Boundary pixels expressed in the card-aligned frame (u = along long axis).
  const bx = [], by = [], bu = [], bv = [];
  const id = comp.id;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (label[i] !== id) continue;
      if (x > 0 && x < w - 1 && y > 0 && y < h - 1 &&
          label[i - 1] === id && label[i + 1] === id && label[i - w] === id && label[i + w] === id) continue;
      const px = x + 0.5, py = y + 0.5;
      const dx = px - comp.cx, dy = py - comp.cy;
      bx.push(px); by.push(py);
      bu.push(dx * ca + dy * sa);
      bv.push(-dx * sa + dy * ca);
    }
  }
  if (bx.length < 40) return null;
  const A = quantile(bu.map(Math.abs), 0.985), B = quantile(bv.map(Math.abs), 0.985);
  if (!(A > 2 && B > 2)) return null;
  const sides = [[], [], [], []]; // 0: -v long side, 1: +u short side, 2: +v long side, 3: -u short side
  for (let k = 0; k < bx.length; k++) {
    const ru = bu[k] / A, rv = bv[k] / B;
    if (Math.abs(ru) > 0.8 && Math.abs(rv) > 0.8) continue; // rounded corners
    if (Math.abs(ru) > Math.abs(rv)) sides[ru > 0 ? 1 : 3].push(k);
    else sides[rv > 0 ? 2 : 0].push(k);
  }
  const lines = [];
  let fitQ = 0;
  for (const s of sides) {
    if (s.length < 8) return null;
    const xs = s.map((k) => bx[k]), ys = s.map((k) => by[k]);
    const l = fitLineRobust(xs, ys, { threshold: 1.25, iterations: 60 });
    if (!l) return null;
    lines.push(l);
    fitQ += l.inlierFrac / 4;
  }
  const pts = [];
  for (let s = 0; s < 4; s++) {
    const p = intersectLines(lines[s], lines[(s + 1) % 4]);
    if (!p) return null;
    pts.push(p);
  }
  // Order corners clockwise (image coords, y down) starting at the card's top-left.
  const cx = pts.reduce((a, p) => a + p[0], 0) / 4, cy = pts.reduce((a, p) => a + p[1], 0) / 4;
  const ang = pts.map((p) => Math.atan2(p[1] - cy, p[0] - cx));
  const order = [0, 1, 2, 3].sort((a, b) => ang[a] - ang[b]);
  const sorted = order.map((i) => pts[i]);
  const portrait = Math.abs(sa) >= Math.abs(ca); // long axis closer to vertical
  const target = portrait ? Math.atan2(-CARD_H_MM, -CARD_W_MM) : Math.atan2(CARD_W_MM, -CARD_H_MM);
  let start = 0, bestD = Infinity;
  for (let i = 0; i < 4; i++) {
    const a = Math.atan2(sorted[i][1] - cy, sorted[i][0] - cx);
    let dd = Math.abs(a - target);
    if (dd > Math.PI) dd = 2 * Math.PI - dd;
    if (dd < bestD) { bestD = dd; start = i; }
  }
  const quad = [0, 1, 2, 3].map((k) => sorted[(start + k) % 4]);

  // Validation.
  const sTop = dist(quad[0], quad[1]), sRight = dist(quad[1], quad[2]);
  const sBottom = dist(quad[2], quad[3]), sLeft = dist(quad[3], quad[0]);
  const ratio = (sTop + sBottom) / (sLeft + sRight);
  const qArea = Math.abs(polygonArea(quad));
  const rect = comp.area / Math.max(1, qArea);
  for (const p of quad) if (p[0] < -0.02 * w || p[1] < -0.02 * h || p[0] > 1.02 * w || p[1] > 1.02 * h) return null;
  if (ratio < 0.55 || ratio > 0.9) return null;
  if (rect < 0.85 || rect > 1.08) return null;
  const aspectQ = Math.max(0, 1 - Math.abs(ratio - CARD_RATIO) * 4);
  const rectQ = Math.max(0, 1 - Math.abs(rect - 0.995) * 6);
  const score = aspectQ * rectQ * fitQ * (comp.touches ? 0.4 : 1);
  return { quad, score, bg, threshold: T, ratio, rectangularity: rect, fitQuality: fitQ, touches: comp.touches > 0, areaFrac: comp.area / N };
}

/**
 * Sub-pixel refinement of one card side on the full-resolution image.
 * Scans profiles perpendicular to P0->P1 and locates where the colour crosses halfway between
 * the card colour (inside) and the background colour (outside).
 */
export function refineSide(img, P0, P1, center, search, opts = {}) {
  const dx = P1[0] - P0[0], dy = P1[1] - P0[1];
  const len = Math.hypot(dx, dy);
  if (len < 4) return null;
  const tx = dx / len, ty = dy / len;
  let nx = -ty, ny = tx;
  const mx = (P0[0] + P1[0]) / 2, my = (P0[1] + P1[1]) / 2;
  if ((mx - center[0]) * nx + (my - center[1]) * ny < 0) { nx = -nx; ny = -ny; }
  const t0 = opts.t0 ?? 0.12, t1 = opts.t1 ?? 0.88;
  const K = Math.max(24, Math.min(opts.maxSamples ?? 260, Math.round((len * (t1 - t0)) / 3)));
  const step = 0.5;
  const ns = Math.max(4, Math.ceil(search / step));
  const L = 2 * ns + 1;
  const R = new Float32Array(L), G = new Float32Array(L), B = new Float32Array(L), f = new Float32Array(L);
  const tmp = [0, 0, 0];
  const exs = [], eys = [], rises = [], contrasts = [], ts = [];
  const inA = Math.round(ns * 0.5);
  for (let k = 0; k < K; k++) {
    const t = t0 + ((t1 - t0) * (k + 0.5)) / K;
    const px = P0[0] + dx * t, py = P0[1] + dy * t;
    for (let j = 0; j < L; j++) {
      const s = (j - ns) * step;
      sampleRGB(img, px + nx * s, py + ny * s, tmp);
      R[j] = tmp[0]; G[j] = tmp[1]; B[j] = tmp[2];
    }
    // inside = j in [0, inA), outside = j in (L - inA, L)
    let ir = 0, ig = 0, ib = 0, or = 0, og = 0, ob = 0;
    for (let j = 0; j < inA; j++) { ir += R[j]; ig += G[j]; ib += B[j]; }
    for (let j = L - inA; j < L; j++) { or += R[j]; og += G[j]; ob += B[j]; }
    ir /= inA; ig /= inA; ib /= inA; or /= inA; og /= inA; ob /= inA;
    const vr = ir - or, vg = ig - og, vb = ib - ob;
    const c2 = vr * vr + vg * vg + vb * vb;
    const contrast = Math.sqrt(c2);
    if (contrast < (opts.minContrast ?? 18)) continue;
    for (let j = 0; j < L; j++) f[j] = ((R[j] - or) * vr + (G[j] - og) * vg + (B[j] - ob) * vb) / c2;
    // First crossing of 0.5 walking from the outside inwards.
    let jc = -1;
    for (let j = L - 2; j >= 0; j--) {
      if (f[j] >= 0.5 && f[j + 1] < 0.5) { jc = j; break; }
    }
    if (jc < 1 || jc > L - 3) continue;
    const frac = (f[jc] - 0.5) / (f[jc] - f[jc + 1]);
    const sEdge = (jc - ns + frac) * step;
    // 10%-90% rise distance as a sharpness measure.
    let j90 = jc, j10 = jc + 1;
    while (j90 > 0 && f[j90] < 0.9) j90--;
    while (j10 < L - 1 && f[j10] > 0.1) j10++;
    rises.push((j10 - j90) * step);
    exs.push(px + nx * sEdge);
    eys.push(py + ny * sEdge);
    contrasts.push(contrast);
    ts.push(t);
  }
  if (exs.length < 8) return null;
  const line = fitLineRobust(exs, eys, { threshold: opts.threshold ?? Math.max(0.7, search * 0.12), iterations: 70 });
  if (!line) return null;
  if (line.nx * nx + line.ny * ny < 0) { line.nx = -line.nx; line.ny = -line.ny; line.c = -line.c; }
  return {
    line,
    outward: [nx, ny],
    samples: exs.length,
    rise: median(rises),
    contrast: median(contrasts),
    points: opts.keepPoints ? { xs: exs, ys: eys, ts } : undefined,
  };
}

/** Refine a coarse quad on the full image. Two passes with a shrinking search window. */
export function refineQuad(img, quad, coarseScale) {
  let q = quad.map((p) => [p[0], p[1]]);
  let search = Math.max(6, 2.5 * coarseScale + 3);
  let result = null;
  for (let pass = 0; pass < 2; pass++) {
    const cx = q.reduce((a, p) => a + p[0], 0) / 4, cy = q.reduce((a, p) => a + p[1], 0) / 4;
    const sides = [];
    for (let s = 0; s < 4; s++) {
      const r = refineSide(img, q[s], q[(s + 1) % 4], [cx, cy], search);
      if (!r) return null;
      sides.push(r);
    }
    const corners = [];
    for (let s = 0; s < 4; s++) {
      // corner s sits between side s-1 and side s
      const p = intersectLines(sides[(s + 3) % 4].line, sides[s].line);
      if (!p) return null;
      corners.push(p);
    }
    q = corners;
    result = { corners, sides };
    search = Math.max(4, Math.min(search * 0.5, 10));
  }
  return result;
}
