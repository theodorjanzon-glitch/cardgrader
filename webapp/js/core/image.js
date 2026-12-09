// Raster helpers working on plain {width, height, data: Uint8ClampedArray RGBA} objects.
// Convention: pixel (i, j) covers the square [i, i+1) x [j, j+1); its centre is at (i + 0.5, j + 0.5).

export function makeImage(width, height) {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

/** Area-average downscale so that the longest side is at most maxDim. Returns {.., sx, sy}. */
export function downscaleBox(img, maxDim) {
  const { width: W, height: H, data: src } = img;
  const f = Math.max(W, H) / maxDim;
  if (f <= 1) return { width: W, height: H, data: src, sx: 1, sy: 1 };
  const w = Math.max(1, Math.round(W / f));
  const h = Math.max(1, Math.round(H / f));
  const sx = W / w;
  const sy = H / h;
  const out = new Uint8ClampedArray(w * h * 4);
  const xmap = new Int32Array(W);
  for (let x = 0; x < W; x++) xmap[x] = Math.min(w - 1, Math.floor(x / sx));
  const aR = new Float64Array(w), aG = new Float64Array(w), aB = new Float64Array(w), cnt = new Float64Array(w);
  let y0 = 0;
  for (let oy = 0; oy < h; oy++) {
    const y1 = oy === h - 1 ? H : Math.min(H, Math.floor((oy + 1) * sy));
    aR.fill(0); aG.fill(0); aB.fill(0); cnt.fill(0);
    for (let y = y0; y < y1; y++) {
      let i = y * W * 4;
      for (let x = 0; x < W; x++, i += 4) {
        const o = xmap[x];
        aR[o] += src[i];
        aG[o] += src[i + 1];
        aB[o] += src[i + 2];
        cnt[o]++;
      }
    }
    for (let ox = 0; ox < w; ox++) {
      const j = (oy * w + ox) * 4;
      const c = cnt[ox] || 1;
      out[j] = aR[ox] / c;
      out[j + 1] = aG[ox] / c;
      out[j + 2] = aB[ox] / c;
      out[j + 3] = 255;
    }
    y0 = y1;
  }
  return { width: w, height: h, data: out, sx, sy };
}

/** Bilinear RGB sample at continuous coordinates (x, y). Writes into out[0..2] and returns it. */
export function sampleRGB(img, x, y, out) {
  const w = img.width, h = img.height, d = img.data;
  let fx = x - 0.5, fy = y - 0.5;
  if (fx < 0) fx = 0; else if (fx > w - 1) fx = w - 1;
  if (fy < 0) fy = 0; else if (fy > h - 1) fy = h - 1;
  const x0 = fx | 0, y0 = fy | 0;
  const x1 = x0 + 1 < w ? x0 + 1 : x0;
  const y1 = y0 + 1 < h ? y0 + 1 : y0;
  const ax = fx - x0, ay = fy - y0;
  const i00 = (y0 * w + x0) * 4, i10 = (y0 * w + x1) * 4, i01 = (y1 * w + x0) * 4, i11 = (y1 * w + x1) * 4;
  const w00 = (1 - ax) * (1 - ay), w10 = ax * (1 - ay), w01 = (1 - ax) * ay, w11 = ax * ay;
  out[0] = d[i00] * w00 + d[i10] * w10 + d[i01] * w01 + d[i11] * w11;
  out[1] = d[i00 + 1] * w00 + d[i10 + 1] * w10 + d[i01 + 1] * w01 + d[i11 + 1] * w11;
  out[2] = d[i00 + 2] * w00 + d[i10 + 2] * w10 + d[i01 + 2] * w01 + d[i11 + 2] * w11;
  return out;
}

/** Separable box blur of a Float32Array plane with edge clamping. r = radius in pixels. */
export function boxBlur(src, w, h, r) {
  r = Math.max(0, Math.round(r));
  if (r === 0) return Float32Array.from(src);
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const win = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let s = 0;
    for (let k = -r; k <= r; k++) s += src[row + Math.min(w - 1, Math.max(0, k))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = s / win;
      s += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += tmp[Math.min(h - 1, Math.max(0, k)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s / win;
      s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

/** Otsu threshold for non-negative values in [0, maxVal]. */
export function otsu(values, maxVal, bins = 256) {
  const hist = new Float64Array(bins);
  const scale = (bins - 1) / Math.max(1e-9, maxVal);
  for (let i = 0; i < values.length; i++) {
    let b = Math.round(values[i] * scale);
    if (b < 0) b = 0; else if (b >= bins) b = bins - 1;
    hist[b]++;
  }
  const total = values.length;
  let sum = 0;
  for (let i = 0; i < bins; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = -1, thr = 0;
  for (let i = 0; i < bins; i++) {
    wB += hist[i];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; thr = i; }
  }
  return (thr + 0.5) / scale;
}

export function luma(r, g, b) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/** Copy a rectangular region (integer bounds, clamped) out of an image. */
export function crop(img, x0, y0, w, h) {
  const out = makeImage(w, h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(img.height - 1, Math.max(0, y0 + y));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(img.width - 1, Math.max(0, x0 + x));
      const i = (sy * img.width + sx) * 4, o = (y * w + x) * 4;
      out.data[o] = img.data[i]; out.data[o + 1] = img.data[i + 1]; out.data[o + 2] = img.data[i + 2]; out.data[o + 3] = 255;
    }
  }
  return out;
}
