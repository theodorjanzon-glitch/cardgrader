// Canvas drawing for the straightened card, measurement lines and defect markers.

import { cardFrame } from './core/rectify.js';

export const SIDE_KEYS = ['left', 'right', 'top', 'bottom'];

export function gradeColor(g) {
  if (g >= 9.5) return '#0e9f57';
  if (g >= 9) return '#2f9e44';
  if (g >= 8) return '#5f9a12';
  if (g >= 7) return '#b78a04';
  if (g >= 6) return '#d17508';
  if (g >= 5) return '#d9541a';
  return '#c62828';
}

export function rectCanvas(rect) {
  const c = document.createElement('canvas');
  c.width = rect.width;
  c.height = rect.height;
  c.getContext('2d').putImageData(new ImageData(rect.data, rect.width, rect.height), 0, 0);
  return c;
}

/** Border widths (mm) after applying manual overrides. */
export function widthsOf(analysis, overrides) {
  const out = {};
  for (const k of SIDE_KEYS) {
    const ov = overrides ? overrides[k] : null;
    const s = analysis.centering.sides[k];
    out[k] = ov != null ? ov : s && s.widthMm != null ? s.widthMm : null;
  }
  return out;
}

/** Inner-line positions in rectified pixels for the given widths. */
export function innerLines(rect, widths) {
  const F = cardFrame(rect), p = rect.ppm;
  return {
    left: widths.left != null ? F.x0 + widths.left * p : null,
    right: widths.right != null ? F.x1 - widths.right * p : null,
    top: widths.top != null ? F.y0 + widths.top * p : null,
    bottom: widths.bottom != null ? F.y1 - widths.bottom * p : null,
  };
}

const MARK_COLORS = { w: '#ffd84d', m: '#ff4d4d', x: '#ff9f1a' };

function label(g, text, x, y, scale) {
  const fs = Math.max(11, 13 * scale);
  g.font = `600 ${fs}px system-ui, sans-serif`;
  const w = g.measureText(text).width + fs * 0.8, h = fs * 1.5;
  g.fillStyle = 'rgba(10,12,16,0.78)';
  g.beginPath();
  if (g.roundRect) g.roundRect(x - w / 2, y - h / 2, w, h, h / 2); else g.rect(x - w / 2, y - h / 2, w, h);
  g.fill();
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, x, y + 0.5);
}

/**
 * Draw the straightened card scaled to canvas.width (canvas.height is set to keep the aspect).
 * opts: widths {left,right,top,bottom} mm, showDefects, active (side being dragged), dpr.
 */
export function drawCardView(canvas, analysis, opts = {}) {
  const rect = analysis.rect;
  const s = canvas.width / rect.width;
  const H = Math.round(rect.height * s);
  if (canvas.height !== H) canvas.height = H;
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(analysis.canvas, 0, 0, canvas.width, canvas.height);
  const F = cardFrame(rect);
  const dpr = opts.dpr || 1;
  const lw = 1.6 * dpr;

  g.strokeStyle = '#3ddc84';
  g.lineWidth = lw;
  g.strokeRect(F.x0 * s, F.y0 * s, (F.x1 - F.x0) * s, (F.y1 - F.y0) * s);

  if (opts.showDefects !== false) drawDefects(g, analysis, s, dpr);

  if (opts.widths) {
    const L = innerLines(rect, opts.widths);
    g.strokeStyle = '#29b6f6';
    g.setLineDash([6 * dpr, 4 * dpr]);
    for (const k of SIDE_KEYS) {
      const p = L[k];
      if (p == null) continue;
      g.lineWidth = k === opts.active ? lw * 2.2 : lw * 1.2;
      g.beginPath();
      if (k === 'left' || k === 'right') { g.moveTo(p * s, F.y0 * s); g.lineTo(p * s, F.y1 * s); }
      else { g.moveTo(F.x0 * s, p * s); g.lineTo(F.x1 * s, p * s); }
      g.stroke();
    }
    g.setLineDash([]);
    const w = opts.widths;
    const midX = ((F.x0 + F.x1) / 2) * s, midY = ((F.y0 + F.y1) / 2) * s;
    const off = 34 * dpr;
    if (L.left != null) label(g, `${w.left.toFixed(2)} mm`, L.left * s + off, midY - 40 * dpr, dpr);
    if (L.right != null) label(g, `${w.right.toFixed(2)} mm`, L.right * s - off, midY + 40 * dpr, dpr);
    if (L.top != null) label(g, `${w.top.toFixed(2)} mm`, midX - 40 * dpr, L.top * s + 16 * dpr, dpr);
    if (L.bottom != null) label(g, `${w.bottom.toFixed(2)} mm`, midX + 40 * dpr, L.bottom * s - 16 * dpr, dpr);
  }
  return { s, F };
}

function drawDefects(g, analysis, s, dpr) {
  const r = Math.max(1.2 * dpr, 2.2 * s);
  for (const group of [analysis.corners, analysis.edges]) {
    for (const item of group) {
      for (const [x, y, kind] of item.marks || []) {
        g.fillStyle = MARK_COLORS[kind] || '#ff4d4d';
        g.fillRect((x + 0.5) * s - r / 2, (y + 0.5) * s - r / 2, r, r);
      }
    }
  }
  g.lineWidth = 1.5 * dpr;
  for (const f of analysis.surface.findings) {
    const rad = Math.max(7 * dpr, (f.lengthMm * analysis.rect.ppm * s) / 2 + 4 * dpr);
    g.strokeStyle = f.kind === 'line' ? '#ff4d4d' : '#ff9f1a';
    g.beginPath();
    g.arc(f.x * s, f.y * s, rad, 0, Math.PI * 2);
    g.stroke();
  }
}

/** Zoomed view of one corner (name: tl/tr/br/bl) with defect markers. */
export function drawCornerCrop(canvas, analysis, name, sizeMm = 6.5) {
  const rect = analysis.rect, F = cardFrame(rect), ppm = rect.ppm;
  const left = name[1] === 'l', top = name[0] === 't';
  const pad = 1.3 * ppm, S = sizeMm * ppm;
  const sx = left ? F.x0 - pad : F.x1 + pad - S;
  const sy = top ? F.y0 - pad : F.y1 + pad - S;
  const g = canvas.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(analysis.canvas, sx, sy, S, S, 0, 0, canvas.width, canvas.height);
  const k = canvas.width / S;
  const corner = analysis.corners.find((c) => c.name === name);
  const r = Math.max(1.5, k * 0.9);
  for (const [x, y, kind] of corner?.marks || []) {
    g.fillStyle = MARK_COLORS[kind] || '#ff4d4d';
    g.globalAlpha = 0.85;
    g.fillRect((x + 0.5 - sx) * k - r / 2, (y + 0.5 - sy) * k - r / 2, r, r);
  }
  g.globalAlpha = 1;
}

export function thumbnail(analysis, width = 150) {
  const rect = analysis.rect, F = cardFrame(rect);
  const c = document.createElement('canvas');
  c.width = width;
  c.height = Math.round((width * 88) / 63);
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(analysis.canvas, F.x0, F.y0, F.x1 - F.x0, F.y1 - F.y0, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.72);
}
