// Edge inspection: traces the real card outline along each side (between the corners) to find
// notches/chips and measures whitening in a thin band just inside the outline.

import { cardFrame } from './rectify.js';
import { median, robustSigma, clamp } from './util.js';
import { SIDES } from './centering.js';

function sideGeom(F, side) {
  switch (side) {
    case 'left': return { axis: 'x', edge: F.x0, dir: 1, a0: F.y0, a1: F.y1 };
    case 'right': return { axis: 'x', edge: F.x1, dir: -1, a0: F.y0, a1: F.y1 };
    case 'top': return { axis: 'y', edge: F.y0, dir: 1, a0: F.x0, a1: F.x1 };
    default: return { axis: 'y', edge: F.y1, dir: -1, a0: F.x0, a1: F.x1 };
  }
}

/** Robust quadratic fit y = c0 + c1 t + c2 t^2 (Tukey reweighting). */
function robustQuad(ts, ys, thr) {
  const n = ts.length;
  const w = new Float64Array(n).fill(1);
  let c = [0, 0, 0];
  for (let it = 0; it < 6; it++) {
    // Normal equations for weighted least squares.
    const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      const t = ts[i], v = [1, t, t * t];
      for (let r = 0; r < 3; r++) {
        b[r] += w[i] * v[r] * ys[i];
        for (let q = 0; q < 3; q++) S[r][q] += w[i] * v[r] * v[q];
      }
    }
    const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const D = det(S);
    if (Math.abs(D) < 1e-12) break;
    c = [0, 1, 2].map((k) => det(S.map((row, r) => row.map((val, q) => (q === k ? b[r] : val)))) / D);
    for (let i = 0; i < n; i++) {
      const r = Math.abs(ys[i] - (c[0] + c[1] * ts[i] + c[2] * ts[i] * ts[i])) / thr;
      w[i] = r < 1 ? (1 - r * r) ** 2 : 0;
    }
  }
  return (t) => c[0] + c[1] * t + c[2] * t * t;
}

export function analyzeEdges(rect, ctx = {}) {
  const F = cardFrame(rect);
  return SIDES.map((side) => analyzeEdge(rect, F, side, ctx));
}

function analyzeEdge(rect, F, side, ctx) {
  const { width: W, data, ppm } = rect;
  const g = sideGeom(F, side);
  const skip = (ctx.cornerSkipMm ?? 4.2) * ppm;
  const s0 = Math.ceil(g.a0 + skip), s1 = Math.floor(g.a1 - skip);
  const outMm = Math.min(rect.margin - 0.2, 1.6);
  const kOut = Math.round(outMm * ppm); // samples outside the nominal edge
  const kIn = Math.round(1.3 * ppm);    // samples inside
  const L = kOut + kIn;
  // depth of sample j (mm, positive = inside): pixel centre positions relative to the edge line
  const pix = (j) => {
    // j = 0 is the outermost sample
    const off = j - kOut; // integer offset from the edge pixel
    const p = g.dir > 0 ? Math.floor(g.edge) + off : Math.ceil(g.edge) - 1 - off;
    const depthPx = g.dir > 0 ? p + 0.5 - g.edge : g.edge - (p + 0.5);
    return { p, depth: depthPx / ppm };
  };
  const P = new Int32Array(L), D = new Float32Array(L);
  for (let j = 0; j < L; j++) { const q = pix(j); P[j] = q.p; D[j] = q.depth; }
  const at = (s, j) => (g.axis === 'x' ? (s * W + P[j]) * 4 : (P[j] * W + s) * 4);

  // Local colours in segments of ~4 mm (handles uneven lighting).
  const segLen = Math.max(8, Math.round(4 * ppm));
  const segs = [];
  for (let a = s0; a < s1; a += segLen) {
    const b = Math.min(s1, a + segLen);
    const bgR = [], bgG = [], bgB = [], cR = [], cG = [], cB = [], cMin = [];
    for (let s = a; s < b; s += 2) {
      for (let j = 0; j < L; j++) {
        const d = D[j], i = at(s, j);
        if (d < -0.55) { bgR.push(data[i]); bgG.push(data[i + 1]); bgB.push(data[i + 2]); }
        else if (d > 0.6 && d < 1.2) {
          cR.push(data[i]); cG.push(data[i + 1]); cB.push(data[i + 2]);
          cMin.push(Math.min(data[i], data[i + 1], data[i + 2]));
        }
      }
    }
    const bg = [median(bgR), median(bgG), median(bgB)];
    const card = [median(cR), median(cG), median(cB)];
    segs.push({ a, b, bg, card, baseMin: median(cMin), sigMin: Math.max(2, robustSigma(cMin)) });
  }

  const ts = [], es = [], whites = new Float32Array(Math.max(0, s1 - s0));
  const marks = [];
  let contrastAcc = 0, contrastN = 0, whiteArea = 0;
  const pxA = 1 / (ppm * ppm);
  const al = new Float32Array(L);
  for (const sg of segs) {
    const vr = sg.card[0] - sg.bg[0], vg = sg.card[1] - sg.bg[1], vb = sg.card[2] - sg.bg[2];
    const contrast = Math.sqrt(vr * vr + vg * vg + vb * vb);
    contrastAcc += contrast; contrastN++;
    if (contrast < 20) continue;
    const tW = Math.max(38, 5 * sg.sigMin);
    // Linear "fraction of white paper" per pixel: blur spreads a white speck over more pixels but
    // conserves the sum, so summed fractions estimate the true area.
    const full = Math.max(60, 0.8 * (245 - sg.baseMin));
    const cardLuma = 0.299 * sg.card[0] + 0.587 * sg.card[1] + 0.114 * sg.card[2];
    for (let s = sg.a; s < sg.b; s++) {
      for (let j = 0; j < L; j++) {
        const i = at(s, j);
        const dr = data[i] - sg.bg[0], dg = data[i + 1] - sg.bg[1], db = data[i + 2] - sg.bg[2];
        al[j] = Math.sqrt(dr * dr + dg * dg + db * db) / contrast;
      }
      // First crossing of 0.5 walking inwards from the background.
      let jc = -1;
      for (let j = 0; j < L - 1; j++) if (al[j] < 0.5 && al[j + 1] >= 0.5) { jc = j; break; }
      if (jc < 0) continue;
      const fr = (0.5 - al[jc]) / Math.max(1e-6, al[jc + 1] - al[jc]);
      const e = D[jc] + fr * (D[jc + 1] - D[jc]);
      ts.push((s + 0.5 - g.a0) / ppm);
      es.push(e);
      // Whitening band 0.03 - 0.45 mm inside the local outline.
      let wsum = 0;
      for (let j = jc + 1; j < L; j++) {
        const d = D[j] - e;
        if (d < 0.03) continue;
        if (d > 0.45) break;
        const i = at(s, j);
        const r = data[i], gg = data[i + 1], b = data[i + 2];
        const dw = Math.min(r, gg, b) - sg.baseMin;
        const lum = 0.299 * r + 0.587 * gg + 0.114 * b;
        if (dw > 0.6 * tW && lum > cardLuma + 12) {
          const wgt = clamp(dw / full, 0, 1);
          wsum += wgt;
          if (dw > tW && marks.length < 600) {
            marks.push(g.axis === 'x' ? [P[j], s, 'w'] : [s, P[j], 'w']);
          }
        }
      }
      whites[s - s0] = wsum;
      whiteArea += wsum * pxA;
    }
  }
  const lengthMm = (s1 - s0) / ppm;
  if (es.length < 20) {
    return { side, ok: false, lengthMm, whiteMm2: whiteArea, notchMm2: 0, bumpMm2: 0, maxNotchMm: 0, whiteSpots: 0, contrast: contrastN ? contrastAcc / contrastN : 0, marks: [] };
  }
  // Baseline outline: robust quadratic (absorbs slight lens distortion / warp), deviations = dings.
  const base = robustQuad(ts, es, 0.06);
  const devs = ts.map((t, k) => es[k] - base(t));
  // Tolerance adapts to the noise of the traced outline (low resolution / soft focus).
  const sigDev = robustSigma(devs);
  const tol = Math.max(0.02, 2.5 * sigDev, 0.3 / (ctx.srcPpm ?? ppm));
  let notch = 0, bump = 0, maxNotch = 0, ss = 0;
  const dt = 1 / ppm;
  for (let k = 0; k < ts.length; k++) {
    const dev = devs[k];
    ss += dev * dev;
    if (dev > tol) {
      notch += (dev - tol) * dt;
      if (dev > tol + 0.02 && marks.length < 900) {
        const s = Math.round(ts[k] * ppm + g.a0 - 0.5);
        const p = Math.round(g.edge + g.dir * es[k] * ppm);
        marks.push(g.axis === 'x' ? [p, s, 'm'] : [s, p, 'm']);
      }
    } else if (dev < -tol) bump += (-dev - tol) * dt;
    if (dev > maxNotch) maxNotch = dev;
  }
  // Count separate whitening spots (runs along the edge).
  let spots = 0, inRun = false;
  for (let k = 0; k < whites.length; k++) {
    const on = whites[k] > 0.35;
    if (on && !inRun) spots++;
    inRun = on;
  }
  return {
    side,
    ok: true,
    lengthMm,
    whiteMm2: whiteArea,
    whiteSpots: spots,
    notchMm2: notch,
    bumpMm2: bump,
    maxNotchMm: maxNotch,
    roughMm: Math.sqrt(ss / ts.length),
    noiseMm: sigDev,
    contrast: contrastN ? contrastAcc / contrastN : 0,
    marks,
  };
}
