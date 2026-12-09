// Surface screening. Photos cannot reliably reveal every surface flaw, so this module only looks
// where the card is supposed to be uniform (the printed border band) for spots, scratches and
// print lines, and measures glare that would hide defects. The user checklist complements it.

import { cardFrame } from './rectify.js';
import { boxBlur } from './image.js';
import { robustSigma, clamp } from './util.js';
import { SIDES } from './centering.js';

export function analyzeSurface(rect, ctx = {}) {
  const F = cardFrame(rect);
  const { width: W, data, ppm } = rect;
  const findings = [];
  // A finding must cover several real camera pixels, not just interpolated noise.
  const minArea = Math.max(0.012, 6 / Math.pow(ctx.srcPpm ?? ppm, 2));
  let regionPx = 0;
  const noiseVals = [];
  for (const side of SIDES) {
    const c = ctx.centering?.sides?.[side];
    const width = c && c.widthMm ? c.widthMm : null;
    if (!width || width < 1.3) continue;
    const dIn = 0.7, dOut = width - 0.35; // mm from the outer edge
    if (dOut - dIn < 0.4) continue;
    const vertical = side === 'left' || side === 'right';
    const along0 = (vertical ? F.y0 : F.x0) + 5 * ppm, along1 = (vertical ? F.y1 : F.x1) - 5 * ppm;
    // Band bounds in pixel coordinates.
    let bx0, bx1, by0, by1;
    if (side === 'left') { bx0 = F.x0 + dIn * ppm; bx1 = F.x0 + dOut * ppm; by0 = along0; by1 = along1; }
    else if (side === 'right') { bx0 = F.x1 - dOut * ppm; bx1 = F.x1 - dIn * ppm; by0 = along0; by1 = along1; }
    else if (side === 'top') { by0 = F.y0 + dIn * ppm; by1 = F.y0 + dOut * ppm; bx0 = along0; bx1 = along1; }
    else { by0 = F.y1 - dOut * ppm; by1 = F.y1 - dIn * ppm; bx0 = along0; bx1 = along1; }
    const x0 = Math.ceil(bx0), x1 = Math.floor(bx1), y0 = Math.ceil(by0), y1 = Math.floor(by1);
    const w = x1 - x0, h = y1 - y0;
    if (w < 6 || h < 6) continue;
    const N = w * h;
    const Rp = new Float32Array(N), Gp = new Float32Array(N), Bp = new Float32Array(N);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = ((y0 + y) * W + (x0 + x)) * 4, o = y * w + x;
        Rp[o] = data[i]; Gp[o] = data[i + 1]; Bp[o] = data[i + 2];
      }
    }
    const r = Math.max(2, Math.round(0.9 * ppm));
    const mR = boxBlur(Rp, w, h, r), mG = boxBlur(Gp, w, h, r), mB = boxBlur(Bp, w, h, r);
    const dl = new Float32Array(N), dc = new Float32Array(N);
    for (let o = 0; o < N; o++) {
      const er = Rp[o] - mR[o], eg = Gp[o] - mG[o], eb = Bp[o] - mB[o];
      dl[o] = 0.299 * er + 0.587 * eg + 0.114 * eb;
      dc[o] = Math.sqrt(er * er + eg * eg + eb * eb);
    }
    const sig = Math.max(1.5, robustSigma(dl));
    noiseVals.push(sig);
    const thr = Math.max(11, 5.5 * sig);
    const mask = new Uint8Array(N);
    for (let o = 0; o < N; o++) if (dc[o] > thr) mask[o] = 1;
    regionPx += N;
    // 8-connected components.
    const lab = new Int32Array(N);
    const stack = new Int32Array(N);
    let nl = 0;
    for (let o0 = 0; o0 < N; o0++) {
      if (!mask[o0] || lab[o0]) continue;
      nl++;
      let sp = 0; stack[sp++] = o0; lab[o0] = nl;
      let area = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sl = 0, peak = 0, touch = false;
      while (sp) {
        const o = stack[--sp];
        const x = o % w, y = (o - x) / w;
        area++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sl += dl[o];
        if (dc[o] > peak) peak = dc[o];
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touch = true;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            const q = yy * w + xx;
            if (mask[q] && !lab[q]) { lab[q] = nl; stack[sp++] = q; }
          }
        }
      }
      const areaMm2 = area / (ppm * ppm);
      if (areaMm2 < minArea) continue;
      const mx = sx / area, my = sy / area;
      const cxx = sxx / area - mx * mx, cyy = syy / area - my * my, cxy = sxy / area - mx * my;
      const tr = cxx + cyy, det = cxx * cyy - cxy * cxy;
      const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
      const l1 = tr / 2 + disc, l2 = Math.max(0.08, tr / 2 - disc);
      const lengthMm = (4 * Math.sqrt(l1)) / ppm;
      const elong = Math.sqrt(l1 / l2);
      // Blobs hugging the inner end of the band are usually the frame line itself - skip those.
      if (touch && elong > 3 && lengthMm > 2) {
        const parallel = vertical ? cyy > cxx : cxx > cyy;
        if (parallel) continue;
      }
      const kind = elong >= 3.5 && lengthMm >= 1.0 ? 'line' : 'spot';
      findings.push({
        side, kind, tone: sl / area >= 0 ? 'bright' : 'dark',
        areaMm2, lengthMm: kind === 'line' ? lengthMm : Math.sqrt(areaMm2),
        strength: peak / thr,
        x: x0 + mx + 0.5, y: y0 + my + 0.5,
      });
    }
  }

  // Glare: clipped near-white pixels anywhere on the card (they hide surface defects).
  let clipped = 0, total = 0;
  const step = 2;
  for (let y = Math.ceil(F.y0); y < F.y1; y += step) {
    for (let x = Math.ceil(F.x0); x < F.x1; x += step) {
      const i = (y * W + x) * 4;
      total++;
      if (data[i] >= 248 && data[i + 1] >= 248 && data[i + 2] >= 248) clipped++;
    }
  }
  findings.sort((a, b) => b.areaMm2 * b.strength - a.areaMm2 * a.strength);
  return {
    findings: findings.slice(0, 40),
    regionMm2: regionPx / (ppm * ppm),
    noise: noiseVals.length ? noiseVals.reduce((a, b) => a + b, 0) / noiseVals.length : null,
    glareFrac: total ? clipped / total : 0,
  };
}

/** Summaries used by the grading model. */
export function summarizeSurface(s) {
  let lineMax = 0, lines = 0, darkArea = 0, brightArea = 0;
  for (const f of s.findings) {
    if (f.kind === 'line') { lines++; lineMax = Math.max(lineMax, f.lengthMm); }
    else if (f.tone === 'dark') darkArea += f.areaMm2;
    else brightArea += f.areaMm2;
  }
  return { lineMax, lines, darkArea, brightArea, glare: clamp(s.glareFrac, 0, 1) };
}
