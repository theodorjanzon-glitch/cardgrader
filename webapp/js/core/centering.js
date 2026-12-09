// Centering: locate the inner edge of the printed border on each side of the rectified card and
// measure the border widths. PSA expresses centering as the larger/smaller border share, e.g. 55/45.

import { cardFrame } from './rectify.js';
import { fitLineRobust } from './geometry.js';
import { median, robustSigma, clamp } from './util.js';

export const SIDES = ['top', 'right', 'bottom', 'left'];

function geom(F, side) {
  // axis: which image axis the depth runs along; dir: +1 if depth increases with the coordinate.
  switch (side) {
    case 'left': return { axis: 'x', edge: F.x0, dir: 1, a0: F.y0, a1: F.y1 };
    case 'right': return { axis: 'x', edge: F.x1, dir: -1, a0: F.y0, a1: F.y1 };
    case 'top': return { axis: 'y', edge: F.y0, dir: 1, a0: F.x0, a1: F.x1 };
    default: return { axis: 'y', edge: F.y1, dir: -1, a0: F.x0, a1: F.x1 };
  }
}

/** Pixel index along the depth axis for depth step k, and the true depth (px) of that pixel centre. */
function depthPixel(g, k) {
  if (g.dir > 0) {
    const base = Math.floor(g.edge);
    const p = base + k;
    return { p, depth: p + 0.5 - g.edge };
  }
  const base = Math.ceil(g.edge) - 1;
  const p = base - k;
  return { p, depth: g.edge - (p + 0.5) };
}

function idx(rect, g, scan, p) {
  return g.axis === 'x' ? (scan * rect.width + p) * 4 : (p * rect.width + scan) * 4;
}

/**
 * Measure border widths. opts.maxDepthMm limits the inward search (default 11 mm).
 * Returns per-side widths in mm with an uncertainty estimate.
 */
export function measureCentering(rect, opts = {}) {
  const F = cardFrame(rect);
  const { ppm, data } = rect;
  const maxDepth = Math.round((opts.maxDepthMm ?? 11) * ppm);
  const kMin = Math.max(2, Math.round(0.3 * ppm));
  const run = Math.max(2, Math.round(0.3 * ppm));

  // 1) Border colour from a thin band just inside the outer edge (middle 60% of each side).
  const sideMed = {};
  for (const side of SIDES) {
    const g = geom(F, side);
    const R = [], G = [], B = [];
    const s0 = Math.ceil(g.a0 + 0.2 * (g.a1 - g.a0)), s1 = Math.floor(g.a1 - 0.2 * (g.a1 - g.a0));
    const k0 = Math.round(0.25 * ppm), k1 = Math.max(k0 + 1, Math.round(0.6 * ppm));
    for (let s = s0; s < s1; s += 2) {
      for (let k = k0; k < k1; k++) {
        const i = idx(rect, g, s, depthPixel(g, k).p);
        R.push(data[i]); G.push(data[i + 1]); B.push(data[i + 2]);
      }
    }
    sideMed[side] = [median(R), median(G), median(B)];
  }
  const border = [0, 1, 2].map((c) => median(SIDES.map((s) => sideMed[s][c])));

  // 2) Per side: walk inward until the colour departs from the border colour for a sustained run.
  const sides = {};
  for (const side of SIDES) {
    const g = geom(F, side);
    const span = g.a1 - g.a0;
    const s0 = Math.ceil(g.a0 + 0.18 * span), s1 = Math.floor(g.a1 - 0.18 * span);
    const step = Math.max(1, Math.round(0.25 * ppm));
    const K = maxDepth;
    const prof = new Float32Array(K);
    const noise = [];
    const pts = { xs: [], ys: [] };
    const contrastVals = [];
    for (let s = s0 + 1; s < s1 - 1; s += step) {
      for (let k = 0; k < K; k++) {
        const p = depthPixel(g, k).p;
        let acc = 0;
        for (let o = -1; o <= 1; o++) {
          const i = idx(rect, g, s + o, p);
          const dr = data[i] - border[0], dg = data[i + 1] - border[1], db = data[i + 2] - border[2];
          acc += Math.sqrt(dr * dr + dg * dg + db * db);
        }
        prof[k] = acc / 3;
      }
      for (let k = Math.round(0.25 * ppm); k < Math.round(0.6 * ppm); k++) noise.push(prof[k]);
      pts.raw = pts.raw || [];
      pts.raw.push({ s, prof: Float32Array.from(prof) });
    }
    const sigma = robustSigma(noise);
    const base = median(noise);
    const tau = Math.max(22, base + 4.5 * sigma + 6);
    for (const { s, prof: pr } of pts.raw || []) {
      let kc = -1;
      for (let k = kMin; k < K - run; k++) {
        if (pr[k] <= tau) continue;
        let ok = true;
        for (let r = 1; r < run; r++) if (pr[k + r] <= tau) { ok = false; break; }
        if (ok) { kc = k; break; }
      }
      if (kc < 0) continue;
      // Steepest point of the transition just before/at the crossing.
      const w0 = Math.max(1, kc - Math.round(0.35 * ppm)), w1 = Math.min(K - 2, kc + 2);
      let kb = kc, gb = -Infinity;
      for (let k = w0; k <= w1; k++) {
        const gr = pr[k + 1] - pr[k - 1];
        if (gr > gb) { gb = gr; kb = k; }
      }
      let off = 0;
      if (kb > 1 && kb < K - 2) {
        const gm = pr[kb] - pr[kb - 2], gp = pr[kb + 2] - pr[kb];
        const den = gm - 2 * gb + gp;
        if (den < 0) off = clamp((0.5 * (gm - gp)) / den, -0.5, 0.5);
      }
      const depth = depthPixel(g, kb).depth + off; // px
      const scanC = s + 0.5;
      const edgeC = g.edge + g.dir * depth;
      if (g.axis === 'x') { pts.xs.push(edgeC); pts.ys.push(scanC); } else { pts.xs.push(scanC); pts.ys.push(edgeC); }
      contrastVals.push(pr[Math.min(K - 1, kc + run)]);
    }
    const nScan = (pts.raw || []).length;
    let res = { side, ok: false, widthMm: null, sigmaMm: 1.0, n: pts.xs.length, nScan, tau, noise: sigma };
    if (pts.xs.length >= 10) {
      const line = fitLineRobust(pts.xs, pts.ys, { threshold: Math.max(1.0, 0.12 * ppm), iterations: 90 });
      if (line) {
        // Depth of the fitted line at the middle and at both ends of the scanned span.
        const depthAt = (scan) => {
          let pos;
          if (g.axis === 'x') pos = (line.c - line.ny * scan) / line.nx;
          else pos = (line.c - line.nx * scan) / line.ny;
          return (pos - g.edge) * g.dir;
        };
        const mid = (g.a0 + g.a1) / 2;
        const dMid = depthAt(mid), dA = depthAt(s0), dB = depthAt(s1);
        const tiltDeg = (Math.atan2(dB - dA, s1 - s0) * 180) / Math.PI;
        const conf = clamp((line.inlierFrac - 0.3) / 0.45, 0, 1) * clamp(line.inliers / 30, 0, 1);
        const seMm = line.se / ppm;
        const sigmaMm = Math.sqrt(seMm * seMm + (0.3 / ppm) ** 2 + 0.012 ** 2) + (1 - conf) * 0.25;
        res = {
          side, ok: conf > 0.15 && dMid > 0, widthMm: dMid / ppm, widthStartMm: dA / ppm, widthEndMm: dB / ppm,
          tiltDeg, inlierFrac: line.inlierFrac, n: pts.xs.length, nScan, conf, sigmaMm, tau, noise: sigma,
          line: { nx: line.nx, ny: line.ny, c: line.c },
          contrast: median(contrastVals) / tau,
        };
      }
    }
    sides[side] = res;
  }
  return summarize({ border, sideColors: sideMed, sides, ppm });
}

export function ratioOf(a, b) {
  const t = a + b;
  if (!(t > 0)) return null;
  return (100 * Math.max(a, b)) / t;
}

/** Build the PSA-style ratios from side widths (also used after manual adjustment). */
export function summarize(c) {
  const s = c.sides;
  const w = (k) => (s[k] && s[k].widthMm != null ? s[k].widthMm : null);
  const L = w('left'), R = w('right'), T = w('top'), B = w('bottom');
  const lr = L != null && R != null ? { ratio: ratioOf(L, R), larger: L >= R ? 'left' : 'right', a: L, b: R } : null;
  const tb = T != null && B != null ? { ratio: ratioOf(T, B), larger: T >= B ? 'top' : 'bottom', a: T, b: B } : null;
  const worst = Math.max(lr ? lr.ratio : 50, tb ? tb.ratio : 50);
  const tilt = Math.max(...['left', 'right', 'top', 'bottom'].map((k) => Math.abs(s[k]?.tiltDeg ?? 0)));
  return { ...c, lr, tb, worst, tiltDeg: tilt, ok: !!(lr && tb) };
}

export function fmtRatio(r) {
  if (r == null) return '–';
  const a = Math.round(r);
  return `${a}/${100 - a}`;
}
