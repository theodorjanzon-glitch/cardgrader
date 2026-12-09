// Perspective-correct the card into a canonical, axis-aligned image measured in millimetres.

import { CARD_W_MM, CARD_H_MM } from './detect.js';

/**
 * H maps card millimetres (0..63, 0..88) to source image pixels.
 * The output covers the card plus `margin` mm on every side at `ppm` pixels per millimetre,
 * so the card's outer edges sit exactly at x = margin*ppm etc.
 */
export function rectify(img, H, { ppm = 20, margin = 2.5 } = {}) {
  const W = Math.round((CARD_W_MM + 2 * margin) * ppm);
  const Ht = Math.round((CARD_H_MM + 2 * margin) * ppm);
  const out = new Uint8ClampedArray(W * Ht * 4);
  const sw = img.width, sh = img.height, d = img.data;
  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H;
  for (let v = 0; v < Ht; v++) {
    const Y = (v + 0.5) / ppm - margin;
    for (let u = 0; u < W; u++) {
      const X = (u + 0.5) / ppm - margin;
      const wz = h6 * X + h7 * Y + h8;
      let fx = (h0 * X + h1 * Y + h2) / wz - 0.5;
      let fy = (h3 * X + h4 * Y + h5) / wz - 0.5;
      if (fx < 0) fx = 0; else if (fx > sw - 1) fx = sw - 1;
      if (fy < 0) fy = 0; else if (fy > sh - 1) fy = sh - 1;
      const x0 = fx | 0, y0 = fy | 0;
      const x1 = x0 + 1 < sw ? x0 + 1 : x0, y1 = y0 + 1 < sh ? y0 + 1 : y0;
      const ax = fx - x0, ay = fy - y0;
      const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4, i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
      const w00 = (1 - ax) * (1 - ay), w10 = ax * (1 - ay), w01 = (1 - ax) * ay, w11 = ax * ay;
      const o = (v * W + u) * 4;
      out[o] = d[i00] * w00 + d[i10] * w10 + d[i01] * w01 + d[i11] * w11;
      out[o + 1] = d[i00 + 1] * w00 + d[i10 + 1] * w10 + d[i01 + 1] * w01 + d[i11 + 1] * w11;
      out[o + 2] = d[i00 + 2] * w00 + d[i10 + 2] * w10 + d[i01 + 2] * w01 + d[i11 + 2] * w11;
      out[o + 3] = 255;
    }
  }
  return { width: W, height: Ht, data: out, ppm, margin, cardW: CARD_W_MM, cardH: CARD_H_MM };
}

/** Card-space helpers for a rectified image. */
export function cardFrame(rect) {
  const { ppm, margin, cardW, cardH } = rect;
  return {
    x0: margin * ppm,
    y0: margin * ppm,
    x1: (margin + cardW) * ppm,
    y1: (margin + cardH) * ppm,
    ppm,
  };
}
