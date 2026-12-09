// Synthetic card renderer used by the test page: draws a stylised trading card with known border
// widths, corner radii and defects, then "photographs" it with perspective, blur, noise and uneven
// light so the analysis pipeline can be checked against ground truth.

import { homography, applyH, invert3 } from '../js/core/geometry.js';
import { rng32, gaussian } from '../js/core/util.js';

export const CW = 63, CH = 88;

function roundedPath(g, w, h, r) {
  g.beginPath();
  g.moveTo(r.tl, 0);
  g.lineTo(w - r.tr, 0);
  g.arc(w - r.tr, r.tr, r.tr, -Math.PI / 2, 0);
  g.lineTo(w, h - r.br);
  g.arc(w - r.br, h - r.br, r.br, 0, Math.PI / 2);
  g.lineTo(r.bl, h);
  g.arc(r.bl, h - r.bl, r.bl, Math.PI / 2, Math.PI);
  g.lineTo(0, r.tl);
  g.arc(r.tl, r.tl, r.tl, Math.PI, 1.5 * Math.PI);
  g.closePath();
}

/**
 * spec: {side, ppm, borders:{left,right,top,bottom} mm, radii:{tl,tr,br,bl} mm,
 *        whiteSpots:[{x,y,r}] mm, notches:[{x,y,r}] mm, scratches:[{x0,y0,x1,y1,w}] mm, seed}
 */
export function drawCard(spec) {
  const ppm = spec.ppm ?? 24;
  const W = Math.round(CW * ppm), H = Math.round(CH * ppm);
  const c = new OffscreenCanvas(W, H);
  const g = c.getContext('2d');
  const rand = rng32(spec.seed ?? 3);
  const rr = spec.radii ?? { tl: 3, tr: 3, br: 3, bl: 3 };
  const radii = { tl: rr.tl * ppm, tr: rr.tr * ppm, br: rr.br * ppm, bl: rr.bl * ppm };
  roundedPath(g, W, H, radii);
  g.save();
  g.clip();
  const b = spec.borders ?? { left: 3, right: 3, top: 3, bottom: 3 };
  const L = b.left * ppm, R = b.right * ppm, T = b.top * ppm, B = b.bottom * ppm;
  const iw = W - L - R, ih = H - T - B;
  if ((spec.side ?? 'front') === 'front') {
    g.fillStyle = spec.borderColor ?? '#f1c232';
    g.fillRect(0, 0, W, H);
    g.fillStyle = spec.frameColor ?? '#a9d672';
    g.fillRect(L, T, iw, ih);
    g.strokeStyle = '#5f8f35';
    g.lineWidth = 0.35 * ppm;
    g.strokeRect(L + 0.2 * ppm, T + 0.2 * ppm, iw - 0.4 * ppm, ih - 0.4 * ppm);
    // Name bar, art window and text blocks.
    g.fillStyle = '#20301a';
    g.fillRect(L + 3 * ppm, T + 2.2 * ppm, 22 * ppm, 2.2 * ppm);
    const art = g.createLinearGradient(L, T + 8 * ppm, L + iw, T + 40 * ppm);
    art.addColorStop(0, '#4b86c7'); art.addColorStop(0.5, '#e9a24b'); art.addColorStop(1, '#3f6f2a');
    g.fillStyle = art;
    g.fillRect(L + 2.5 * ppm, T + 7.5 * ppm, iw - 5 * ppm, 34 * ppm);
    for (let k = 0; k < 18; k++) {
      g.fillStyle = `hsl(${Math.floor(rand() * 360)},60%,${30 + rand() * 40}%)`;
      g.beginPath();
      g.arc(L + (3 + rand() * (iw / ppm - 6)) * ppm, T + (9 + rand() * 30) * ppm, (1 + rand() * 5) * ppm, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = '#1d2418';
    for (let k = 0; k < 7; k++) g.fillRect(L + 4 * ppm, T + (46 + k * 4.2) * ppm, (20 + rand() * 25) * ppm, 1.1 * ppm);
  } else {
    g.fillStyle = spec.borderColor ?? '#1e3d8f';
    g.fillRect(0, 0, W, H);
    const grad = g.createRadialGradient(W / 2, H / 2, 5 * ppm, W / 2, H / 2, 45 * ppm);
    grad.addColorStop(0, '#5a8ee6'); grad.addColorStop(1, '#2d5cc0');
    g.fillStyle = grad;
    g.fillRect(L, T, iw, ih);
    g.strokeStyle = '#21448f';
    g.lineWidth = 2.5 * ppm;
    for (let k = 0; k < 6; k++) {
      g.beginPath();
      g.arc(W / 2 + (rand() - 0.5) * 20 * ppm, H / 2 + (rand() - 0.5) * 30 * ppm, (8 + rand() * 18) * ppm, rand() * 6, rand() * 6 + 2);
      g.stroke();
    }
    g.fillStyle = '#d23a2f';
    g.beginPath(); g.arc(W / 2, H / 2, 9 * ppm, Math.PI, 0); g.fill();
    g.fillStyle = '#f4f4f4';
    g.beginPath(); g.arc(W / 2, H / 2, 9 * ppm, 0, Math.PI); g.fill();
  }
  for (const s of spec.scratches ?? []) {
    g.strokeStyle = s.color ?? 'rgba(255,255,255,0.85)';
    g.lineWidth = (s.w ?? 0.08) * ppm;
    g.beginPath(); g.moveTo(s.x0 * ppm, s.y0 * ppm); g.lineTo(s.x1 * ppm, s.y1 * ppm); g.stroke();
  }
  for (const s of spec.whiteSpots ?? []) {
    g.fillStyle = '#f3f1ea';
    g.beginPath(); g.ellipse(s.x * ppm, s.y * ppm, s.r * ppm, (s.ry ?? s.r) * ppm, 0, 0, Math.PI * 2); g.fill();
  }
  g.restore();
  g.globalCompositeOperation = 'destination-out';
  for (const s of spec.notches ?? []) {
    g.beginPath(); g.arc(s.x * ppm, s.y * ppm, s.r * ppm, 0, Math.PI * 2); g.fill();
  }
  g.globalCompositeOperation = 'source-over';
  return { canvas: c, ppm };
}

/**
 * Render the card into a scene. pose: {rotDeg, scenePpm, cx, cy (fractions), persp: px jitter}.
 * Returns {image: ImageData-like, truthCorners: [[x,y] x4] (TL,TR,BR,BL) in scene px}.
 */
export function photograph(card, opts = {}) {
  const sw = opts.width ?? 1500, sh = opts.height ?? 2000;
  const rand = rng32(opts.seed ?? 11);
  const gauss = gaussian(rand);
  const s = opts.scenePpm ?? 16;
  const th = ((opts.rotDeg ?? 0) * Math.PI) / 180;
  const cx = (opts.cx ?? 0.5) * sw, cy = (opts.cy ?? 0.5) * sh;
  const mm = [[0, 0], [CW, 0], [CW, CH], [0, CH]];
  const pts = mm.map(([X, Y]) => {
    const x = (X - CW / 2) * s, y = (Y - CH / 2) * s;
    return [cx + x * Math.cos(th) - y * Math.sin(th), cy + x * Math.sin(th) + y * Math.cos(th)];
  });
  const pj = opts.persp ?? 0;
  const truth = pts.map(([x, y], i) => [x + (i === 1 || i === 2 ? pj : -pj) * 0.4, y + (i >= 2 ? pj : -pj * 0.3)]);
  const H = homography(mm, truth);
  const Hi = invert3(H);
  const cctx = card.canvas.getContext('2d');
  const cimg = cctx.getImageData(0, 0, card.canvas.width, card.canvas.height);
  const cw = cimg.width, ch = cimg.height, cd = cimg.data;
  const out = new Uint8ClampedArray(sw * sh * 4);
  const bg = opts.bg ?? [20, 20, 22];
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const [X, Y] = applyH(Hi, x + 0.5, y + 0.5);
      let fx = X * card.ppm - 0.5, fy = Y * card.ppm - 0.5;
      let r = 0, g = 0, b = 0, a = 0;
      if (fx > -2 && fy > -2 && fx < cw + 1 && fy < ch + 1) {
        const x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0;
        for (let dy = 0; dy <= 1; dy++) {
          for (let dx = 0; dx <= 1; dx++) {
            const xx = x0 + dx, yy = y0 + dy;
            if (xx < 0 || yy < 0 || xx >= cw || yy >= ch) continue;
            const wgt = (dx ? ax : 1 - ax) * (dy ? ay : 1 - ay);
            const i = (yy * cw + xx) * 4, al = cd[i + 3] / 255;
            r += cd[i] * al * wgt; g += cd[i + 1] * al * wgt; b += cd[i + 2] * al * wgt; a += al * wgt;
          }
        }
      }
      const o = (y * sw + x) * 4;
      const n = (opts.bgNoise ?? 4) * gauss();
      out[o] = r + (bg[0] + n) * (1 - a);
      out[o + 1] = g + (bg[1] + n) * (1 - a);
      out[o + 2] = b + (bg[2] + n) * (1 - a);
      out[o + 3] = 255;
    }
  }
  // Blur (lens / focus) through a canvas filter, then light falloff and sensor noise.
  let img = { width: sw, height: sh, data: out };
  if (opts.blur) {
    const c1 = new OffscreenCanvas(sw, sh), c2 = new OffscreenCanvas(sw, sh);
    c1.getContext('2d').putImageData(new ImageData(out, sw, sh), 0, 0);
    const g2 = c2.getContext('2d');
    g2.filter = `blur(${opts.blur}px)`;
    g2.drawImage(c1, 0, 0);
    img = { width: sw, height: sh, data: g2.getImageData(0, 0, sw, sh).data };
  }
  const d = img.data;
  const light = opts.light ?? 0.12, noise = opts.noise ?? 3;
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const f = 1 - light * ((x / sw) * 0.7 + (y / sh) * 0.3);
      const o = (y * sw + x) * 4;
      d[o] = d[o] * f + noise * gauss();
      d[o + 1] = d[o + 1] * f + noise * gauss();
      d[o + 2] = d[o + 2] * f + noise * gauss();
    }
  }
  return { image: img, truthCorners: truth, H };
}
