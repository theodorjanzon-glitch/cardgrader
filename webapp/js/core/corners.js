// Corner inspection on the rectified card: fits the die-cut corner radius, measures local shape
// deviations (dings, fraying, chips) and whitening (exposed paper) close to the corner outline.

import { cardFrame } from './rectify.js';
import { median, robustSigma, clamp } from './util.js';

export const CORNERS = ['tl', 'tr', 'br', 'bl'];

/** Signed distance (mm) to the outline of an ideal rounded corner of radius r; negative = inside. */
function sdCorner(a, b, r) {
  if (a < r && b < r) return Math.hypot(r - a, r - b) - r;
  if (a >= r && b >= r) return -Math.min(a, b);
  return a < r ? -a : -b;
}

export function analyzeCorners(rect, ctx = {}) {
  const F = cardFrame(rect);
  return CORNERS.map((name) => analyzeCorner(rect, F, name, ctx));
}

function analyzeCorner(rect, F, name, ctx) {
  const { width: W, height: H, data, ppm } = rect;
  const sx = name === 'tl' || name === 'bl' ? 1 : -1;
  const sy = name === 'tl' || name === 'tr' ? 1 : -1;
  const cx = sx > 0 ? F.x0 : F.x1;
  const cy = sy > 0 ? F.y0 : F.y1;
  const ext = 5.0;
  const out = Math.min(rect.margin - 0.15, 1.8);
  const xa = sx > 0 ? cx - out * ppm : cx - ext * ppm, xb = sx > 0 ? cx + ext * ppm : cx + out * ppm;
  const ya = sy > 0 ? cy - out * ppm : cy - ext * ppm, yb = sy > 0 ? cy + ext * ppm : cy + out * ppm;
  const i0 = Math.max(0, Math.floor(xa)), i1 = Math.min(W - 1, Math.ceil(xb));
  const j0 = Math.max(0, Math.floor(ya)), j1 = Math.min(H - 1, Math.ceil(yb));

  const A = [], Bv = [], IDX = [];
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const a = ((i + 0.5 - cx) * sx) / ppm, b = ((j + 0.5 - cy) * sy) / ppm;
      if (a < -out || b < -out || a > ext || b > ext) continue;
      A.push(a); Bv.push(b); IDX.push((j * W + i) * 4);
    }
  }
  const n = A.length;
  // Background: pixels clearly outside the card. Card: border band away from the corner tip.
  const bgR = [], bgG = [], bgB = [], cR = [], cG = [], cB = [], cMin = [];
  for (let k = 0; k < n; k++) {
    const a = A[k], b = Bv[k], i = IDX[k];
    if (a < -0.45 || b < -0.45) { bgR.push(data[i]); bgG.push(data[i + 1]); bgB.push(data[i + 2]); }
    else if ((a > 0.6 && a < 1.3 && b > 3.4) || (b > 0.6 && b < 1.3 && a > 3.4)) {
      cR.push(data[i]); cG.push(data[i + 1]); cB.push(data[i + 2]);
      cMin.push(Math.min(data[i], data[i + 1], data[i + 2]));
    }
  }
  const bg = [median(bgR), median(bgG), median(bgB)];
  const card = ctx.border && cR.length < 20 ? ctx.border : [median(cR), median(cG), median(cB)];
  const vr = card[0] - bg[0], vg = card[1] - bg[1], vb = card[2] - bg[2];
  const c2 = Math.max(1, vr * vr + vg * vg + vb * vb);
  const contrast = Math.sqrt(c2);

  // "Card-ness" = colour distance from the background relative to the border contrast. Unlike a
  // projection onto the border colour this treats any printed content (or exposed white paper) as
  // card material, so the artwork frame inside the border is not mistaken for missing material.
  const alpha = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const i = IDX[k];
    const dr = data[i] - bg[0], dg = data[i + 1] - bg[1], db = data[i + 2] - bg[2];
    alpha[k] = Math.min(1.25, Math.sqrt(dr * dr + dg * dg + db * db) / contrast);
  }

  // Ideal edge transition width matches the measured blur of the straight card edges.
  const ramp = Math.max(1.2 / ppm, (ctx.riseMm ?? 2 / ppm) / 0.8);
  const cost = (r) => {
    let e = 0;
    for (let k = 0; k < n; k++) {
      const a = A[k], b = Bv[k];
      if (Math.min(a, b) > 1.7) continue; // only the band around the outline matters
      const ideal = clamp(0.5 - sdCorner(a, b, r) / ramp, 0, 1);
      const d = clamp(alpha[k], 0, 1) - ideal;
      e += d * d;
    }
    return e;
  };
  let bestR = 3, bestE = Infinity;
  const costs = [];
  for (let r = 1.4; r <= 4.6 + 1e-9; r += 0.05) {
    const e = cost(r);
    costs.push([r, e]);
    if (e < bestE) { bestE = e; bestR = r; }
  }
  // Parabolic refinement of the radius.
  const bi = costs.findIndex((c) => c[0] === bestR);
  if (bi > 0 && bi < costs.length - 1) {
    const [, em] = costs[bi - 1], [, ep] = costs[bi + 1];
    const den = em - 2 * bestE + ep;
    if (den > 0) bestR += clamp((0.5 * (em - ep)) / den, -0.5, 0.5) * 0.05;
  }

  // Residuals against the best-fit rounded corner.
  const pxA = 1 / (ppm * ppm);
  const baseMin = median(cMin);
  const sigMin = Math.max(2, robustSigma(cMin));
  const tW = Math.max(38, 5 * sigMin);
  const full = Math.max(60, 0.8 * (245 - baseMin)); // excess of fully exposed white paper
  const cardLuma = 0.299 * card[0] + 0.587 * card[1] + 0.114 * card[2];
  let missing = 0, excess = 0, white = 0, whitePx = 0, inside = 0;
  const marks = [];
  for (let k = 0; k < n; k++) {
    const a = A[k], b = Bv[k];
    if (a > 4.2 || b > 4.2) continue;
    const sd = sdCorner(a, b, bestR);
    if (sd < -0.7 || sd > 0.7) continue;
    const ideal = clamp(0.5 - sd / ramp, 0, 1);
    const al = clamp(alpha[k], 0, 1);
    const res = al - ideal;
    if (res < -0.22) {
      missing += (-res - 0.22) * pxA * 1.3;
      if (-res > 0.45 && marks.length < 400) marks.push([IDX[k], 'm']);
    } else if (res > 0.22) {
      excess += (res - 0.22) * pxA * 1.3;
      if (res > 0.45 && marks.length < 400) marks.push([IDX[k], 'x']);
    }
    // Whitening: bright, desaturated pixels within 0.5 mm inside the outline.
    if (sd <= -0.03 && sd >= -0.5 && al > 0.55) {
      inside++;
      const i = IDX[k];
      const r = data[i], g = data[i + 1], bl = data[i + 2];
      const dw = Math.min(r, g, bl) - baseMin;
      const lum = 0.299 * r + 0.587 * g + 0.114 * bl;
      if (dw > 0.6 * tW && lum > cardLuma + 12) {
        white += clamp(dw / full, 0, 1) * pxA;
        if (dw > tW) { whitePx++; if (marks.length < 400) marks.push([IDX[k], 'w']); }
      }
    }
  }
  return {
    name,
    radiusMm: bestR,
    missingMm2: missing,
    excessMm2: excess,
    whiteMm2: white,
    whitePx,
    contrast,
    ok: contrast > 25 && n > 100,
    fitRms: Math.sqrt(bestE / Math.max(1, n)),
    corner: [cx, cy],
    // Marked pixels (rect pixel index *4, kind) for drawing overlays: m=missing, x=excess, w=white.
    marks: marks.map(([i, kind]) => [(i / 4) % W, Math.floor(i / 4 / W), kind]),
  };
}
