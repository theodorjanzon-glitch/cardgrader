// 2D geometry: robust line fitting, intersections and homographies.
// Lines are stored in normal form  nx*x + ny*y = c  with (nx, ny) a unit vector.

import { rng32 } from './util.js';

/** Weighted total-least-squares line fit. Returns null when degenerate. */
export function fitLineTLS(xs, ys, ws) {
  const n = xs.length;
  let sw = 0, mx = 0, my = 0;
  for (let i = 0; i < n; i++) {
    const w = ws ? ws[i] : 1;
    sw += w; mx += w * xs[i]; my += w * ys[i];
  }
  if (sw <= 1e-12) return null;
  mx /= sw; my /= sw;
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const w = ws ? ws[i] : 1;
    const dx = xs[i] - mx, dy = ys[i] - my;
    sxx += w * dx * dx; sxy += w * dx * dy; syy += w * dy * dy;
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy); // direction of largest spread
  const nx = -Math.sin(theta), ny = Math.cos(theta);
  return { nx, ny, c: nx * mx + ny * my, mx, my };
}

export const lineDist = (l, x, y) => l.nx * x + l.ny * y - l.c;

/**
 * RANSAC + Tukey-weighted refinement. threshold is the inlier distance (same units as points).
 * Returns {nx, ny, c, inliers, inlierFrac, rms, n, se} where se is the standard error of the
 * line offset (useful as a measurement uncertainty).
 */
export function fitLineRobust(xs, ys, { threshold = 1.5, iterations = 80, seed = 7 } = {}) {
  const n = xs.length;
  if (n < 2) return null;
  const rand = rng32(seed);
  let best = null, bestCount = -1;
  for (let it = 0; it < iterations; it++) {
    const i = (rand() * n) | 0;
    let j = (rand() * n) | 0;
    if (i === j) j = (j + 1) % n;
    const dx = xs[j] - xs[i], dy = ys[j] - ys[i];
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) continue;
    const nx = -dy / len, ny = dx / len, c = nx * xs[i] + ny * ys[i];
    let cnt = 0;
    for (let k = 0; k < n; k++) if (Math.abs(nx * xs[k] + ny * ys[k] - c) < threshold) cnt++;
    if (cnt > bestCount) { bestCount = cnt; best = { nx, ny, c }; }
  }
  if (!best) return null;
  let line = best;
  const w = new Float64Array(n);
  for (let iter = 0; iter < 8; iter++) {
    for (let k = 0; k < n; k++) {
      const r = Math.abs(line.nx * xs[k] + line.ny * ys[k] - line.c) / threshold;
      w[k] = r < 1 ? (1 - r * r) * (1 - r * r) : 0;
    }
    const l2 = fitLineTLS(xs, ys, w);
    if (!l2) break;
    if (l2.nx * line.nx + l2.ny * line.ny < 0) { l2.nx = -l2.nx; l2.ny = -l2.ny; l2.c = -l2.c; }
    line = l2;
  }
  let inl = 0, ss = 0;
  for (let k = 0; k < n; k++) {
    const d = line.nx * xs[k] + line.ny * ys[k] - line.c;
    if (Math.abs(d) < threshold) { inl++; ss += d * d; }
  }
  const rms = Math.sqrt(ss / Math.max(1, inl));
  return { nx: line.nx, ny: line.ny, c: line.c, inliers: inl, inlierFrac: inl / n, rms, n, se: rms / Math.sqrt(Math.max(1, inl)) };
}

export function intersectLines(a, b) {
  const det = a.nx * b.ny - a.ny * b.nx;
  if (Math.abs(det) < 1e-12) return null;
  return [(a.c * b.ny - a.ny * b.c) / det, (a.nx * b.c - a.c * b.nx) / det];
}

/** Solve A x = b (A: array of rows) with partial pivoting. Returns null if singular. */
export function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      if (f === 0) continue;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

export function mul3(A, B) {
  const C = new Array(9);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++)
      C[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
  return C;
}

export function invert3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-15) return null;
  const inv = [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d];
  return inv.map((v) => v / det);
}

function normalizer(pts) {
  let cx = 0, cy = 0;
  for (const [x, y] of pts) { cx += x; cy += y; }
  cx /= pts.length; cy /= pts.length;
  let d = 0;
  for (const [x, y] of pts) d += Math.hypot(x - cx, y - cy);
  d /= pts.length;
  const s = d > 0 ? Math.SQRT2 / d : 1;
  return [s, 0, -s * cx, 0, s, -s * cy, 0, 0, 1];
}

/** Homography H (row-major 3x3) mapping src[i] -> dst[i] for 4 point pairs. */
export function homography(src, dst) {
  const Ts = normalizer(src), Td = normalizer(dst);
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = applyH(Ts, src[i][0], src[i][1]);
    const [u, v] = applyH(Td, dst[i][0], dst[i][1]);
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solveLinear(A, b);
  if (!h) return null;
  const Hn = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  const TdInv = invert3(Td);
  if (!TdInv) return null;
  const H = mul3(mul3(TdInv, Hn), Ts);
  const s = H[8];
  return H.map((v) => v / s);
}

export function applyH(H, x, y) {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}

/** Local scale (pixels per unit) of H at (x, y): sqrt(|det J|). */
export function localScale(H, x, y) {
  const e = 0.5;
  const [x0, y0] = applyH(H, x - e, y), [x1, y1] = applyH(H, x + e, y);
  const [x2, y2] = applyH(H, x, y - e), [x3, y3] = applyH(H, x, y + e);
  const jxx = (x1 - x0) / (2 * e), jyx = (y1 - y0) / (2 * e);
  const jxy = (x3 - x2) / (2 * e), jyy = (y3 - y2) / (2 * e);
  return Math.sqrt(Math.abs(jxx * jyy - jxy * jyx));
}

export function polygonArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
