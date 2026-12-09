// Camera access, frame capture and the lightweight live analysis that drives the capture HUD.

import { detectCardCoarse, refineSide, CARD_W_MM, CARD_H_MM } from './core/detect.js';

function waitForVideo(video) {
  if (video.videoWidth) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { video.removeEventListener('loadedmetadata', done); resolve(); };
    video.addEventListener('loadedmetadata', done);
    setTimeout(done, 4000);
  });
}

export class Camera {
  constructor(video) {
    this.video = video;
    this.stream = null;
    this.track = null;
    this.caps = {};
    this.imageCapture = null;
    this.torch = false;
  }

  get active() { return !!this.stream; }

  async start(deviceId) {
    this.stop();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const err = new Error(window.isSecureContext
        ? 'This browser does not support camera access.'
        : 'Camera access needs a secure (https://) address. Open the https address printed by the server, or use "Photo" to pick a picture.');
      err.name = 'NoCameraAPI';
      throw err;
    }
    const video = { width: { ideal: 3840 }, height: { ideal: 2160 } };
    if (deviceId) video.deviceId = { exact: deviceId };
    else video.facingMode = { ideal: 'environment' };
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video });
    } catch (e) {
      if (deviceId && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) return this.start('');
      throw e;
    }
    this.stream = stream;
    this.track = stream.getVideoTracks()[0];
    this.video.srcObject = stream;
    await this.video.play().catch(() => {});
    await waitForVideo(this.video);
    this.caps = this.track.getCapabilities ? this.track.getCapabilities() : {};
    try {
      if (this.caps.focusMode && this.caps.focusMode.includes('continuous')) {
        await this.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
      }
    } catch { /* not supported */ }
    this.imageCapture = typeof ImageCapture !== 'undefined' ? new ImageCapture(this.track) : null;
  }

  stop() {
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
    this.track = null;
    this.video.srcObject = null;
    this.torch = false;
  }

  get label() { return this.track ? this.track.label : ''; }
  get deviceId() { return this.track && this.track.getSettings ? this.track.getSettings().deviceId : ''; }
  get hasTorch() { return !!this.caps.torch; }

  async setTorch(on) {
    if (!this.track || !this.hasTorch) return false;
    try {
      await this.track.applyConstraints({ advanced: [{ torch: on }] });
      this.torch = on;
      return true;
    } catch {
      return false;
    }
  }

  get zoomRange() {
    const z = this.caps.zoom;
    return z && z.max > z.min ? z : null;
  }

  async setZoom(v) {
    if (!this.zoomRange) return;
    try { await this.track.applyConstraints({ advanced: [{ zoom: v }] }); } catch { /* ignore */ }
  }

  async listCameras() {
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      return devs.filter((d) => d.kind === 'videoinput');
    } catch {
      return [];
    }
  }

  /** Current video frame at the stream's full resolution. */
  grabFrame() {
    const v = this.video;
    const w = v.videoWidth, h = v.videoHeight;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(v, 0, 0, w, h);
    return g.getImageData(0, 0, w, h);
  }

  /** Full sensor resolution still (Chrome on Android). Returns null if unsupported. */
  async takePhoto() {
    if (!this.imageCapture) return null;
    const blob = await Promise.race([
      this.imageCapture.takePhoto(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Photo timed out')), 7000)),
    ]);
    return imageDataFromBlob(blob, 4200);
  }
}

/** Decode an image file/blob (respecting EXIF rotation) into ImageData, limiting the size. */
export async function imageDataFromBlob(blob, maxDim = 4000) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const s = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, w, h);
    return g.getImageData(0, 0, w, h);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Card-shaped guide box (fractions of the frame) for the live overlay. */
export function guideBox(vw, vh, frac = 0.8) {
  let gw = frac * vw;
  let gh = (gw * CARD_H_MM) / CARD_W_MM;
  if (gh > frac * vh) { gh = frac * vh; gw = (gh * CARD_W_MM) / CARD_H_MM; }
  return { x0: (vw - gw) / 2 / vw, y0: (vh - gh) / 2 / vh, x1: (vw + gw) / 2 / vw, y1: (vh + gh) / 2 / vh };
}

/** Where the video content is drawn inside its element (object-fit: contain). */
export function contentRect(el, vw, vh) {
  const cw = el.clientWidth, ch = el.clientHeight;
  const s = Math.min(cw / vw, ch / vh);
  const w = vw * s, h = vh * s;
  return { x: (cw - w) / 2, y: (ch - h) / 2, w, h };
}

/**
 * Quick analysis of the current video frame: card outline, focus (edge width measured on a
 * native-resolution crop of the card edge) and glare.
 */
export function liveAnalyze(video, smallCtx, cropCtx, guide) {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return null;
  const sw = 360, sh = Math.max(1, Math.round((vh * sw) / vw));
  const cs = smallCtx.canvas;
  if (cs.width !== sw || cs.height !== sh) { cs.width = sw; cs.height = sh; }
  smallCtx.drawImage(video, 0, 0, sw, sh);
  const img = smallCtx.getImageData(0, 0, sw, sh);
  const box = { x0: guide.x0 * sw, y0: guide.y0 * sh, x1: guide.x1 * sw, y1: guide.y1 * sh };
  const det = detectCardCoarse(img, { expectBox: box });
  const res = { vw, vh, quad: null, score: 0, glare: 0, rise: null, inFrame: false };
  if (!det || det.score < 0.2) return res;
  res.score = det.score;
  res.quad = det.quad.map(([x, y]) => [x / sw, y / sh]);
  res.inFrame = !det.touches && res.quad.every(([x, y]) => x > 0.015 && y > 0.015 && x < 0.985 && y < 0.985);

  // Glare: clipped near-white pixels inside the card's bounding box.
  let x0 = sw, y0 = sh, x1 = 0, y1 = 0;
  for (const [x, y] of det.quad) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  let clipped = 0, total = 0;
  const d = img.data;
  for (let y = Math.max(0, Math.ceil(y0) + 2); y < Math.min(sh, y1 - 2); y++) {
    for (let x = Math.max(0, Math.ceil(x0) + 2); x < Math.min(sw, x1 - 2); x++) {
      const i = (y * sw + x) * 4;
      total++;
      if (d[i] >= 248 && d[i + 1] >= 248 && d[i + 2] >= 248) clipped++;
    }
  }
  res.glare = total ? clipped / total : 0;

  // Focus: edge sharpness on a native-resolution crop around the middle of the top edge.
  const [a, b] = det.quad;
  const fx = vw / sw, fy = vh / sh;
  const S = 128;
  const mx = ((a[0] + b[0]) / 2) * fx, my = ((a[1] + b[1]) / 2) * fy;
  const sx = Math.round(Math.min(Math.max(0, mx - S / 2), vw - S));
  const sy = Math.round(Math.min(Math.max(0, my - S / 2), vh - S));
  if (vw >= S && vh >= S) {
    const cc = cropCtx.canvas;
    if (cc.width !== S) { cc.width = S; cc.height = S; }
    cropCtx.drawImage(video, sx, sy, S, S, 0, 0, S, S);
    const crop = cropCtx.getImageData(0, 0, S, S);
    const dx = (b[0] - a[0]) * fx, dy = (b[1] - a[1]) * fy;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const px = mx - sx, py = my - sy;
    const ccx = (det.quad.reduce((s, p) => s + p[0], 0) / 4) * fx - sx;
    const ccy = (det.quad.reduce((s, p) => s + p[1], 0) / 4) * fy - sy;
    const r = refineSide(crop, [px - ux * 44, py - uy * 44], [px + ux * 44, py + uy * 44], [ccx, ccy], 16,
      { t0: 0.05, t1: 0.95, maxSamples: 40, minContrast: 15 });
    if (r) res.rise = r.rise;
  }
  return res;
}
