// Photo quality assessment. The scores feed the uncertainty model: a soft or low-resolution photo
// cannot rule out small defects, so the grading model widens its uncertainty accordingly.

import { cardFrame } from './rectify.js';
import { clamp, median } from './util.js';
import { dist } from './geometry.js';

export function assessQuality({ rect, ref, srcPpm, riseMm, centering, surface, coarse }) {
  const notes = [];
  const F = cardFrame(rect);
  const { width: W, data } = rect;

  // Exposure over the card face.
  let n = 0, sum = 0, hi = 0, lo = 0;
  for (let y = Math.ceil(F.y0); y < F.y1; y += 3) {
    for (let x = Math.ceil(F.x0); x < F.x1; x += 3) {
      const i = (y * W + x) * 4;
      const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      sum += l; n++;
      if (Math.max(data[i], data[i + 1], data[i + 2]) >= 254) hi++;
      if (Math.max(data[i], data[i + 1], data[i + 2]) <= 10) lo++;
    }
  }
  const meanLuma = sum / Math.max(1, n);
  const clipHi = hi / Math.max(1, n), clipLo = lo / Math.max(1, n);

  const risePx = riseMm * srcPpm;
  const resolution = clamp((srcPpm - 6) / (18 - 6), 0, 1);
  const sharpness = clamp(1 - (risePx - 3.2) / 6, 0, 1) * clamp(1 - (riseMm - 0.22) / 0.4, 0, 1);
  const glare = clamp(1 - surface.glareFrac / 0.02, 0, 1);
  const exposure = clamp(1 - Math.max(0, 70 - meanLuma) / 50, 0, 1) * clamp(1 - Math.max(0, meanLuma - 215) / 30, 0, 1) * clamp(1 - clipHi / 0.08, 0, 1);
  const q = ref.corners;
  const top = dist(q[0], q[1]), bottom = dist(q[3], q[2]), left = dist(q[0], q[3]), right = dist(q[1], q[2]);
  const persp = Math.max(Math.abs(1 - top / bottom), Math.abs(1 - left / right));
  const perspective = clamp(1 - (persp - 0.02) / 0.1, 0, 1);
  const fit = Math.min(...ref.sides.map((s) => s.line.inlierFrac));
  const detection = clamp((fit - 0.5) / 0.4, 0, 1);
  const centeringOK = ['left', 'right', 'top', 'bottom'].filter((k) => centering.sides[k]?.ok).length / 4;

  if (srcPpm < 10) notes.push({ level: 'bad', text: `Low resolution (${srcPpm.toFixed(1)} px/mm). Fill more of the frame with the card or use the full-resolution photo option.` });
  else if (srcPpm < 14) notes.push({ level: 'warn', text: `Moderate resolution (${srcPpm.toFixed(1)} px/mm) — tiny corner and edge flaws may be missed.` });
  if (sharpness < 0.45) notes.push({ level: 'bad', text: 'The photo looks out of focus. Raise the camera (the phone may be closer than its minimum focus distance) or tap to refocus.' });
  else if (sharpness < 0.75) notes.push({ level: 'warn', text: 'Focus is a little soft.' });
  if (surface.glareFrac > 0.004) notes.push({ level: surface.glareFrac > 0.02 ? 'bad' : 'warn', text: `Glare covers ${(surface.glareFrac * 100).toFixed(1)}% of the card. Move lights to the sides (about 45°) to avoid reflections.` });
  if (meanLuma < 70) notes.push({ level: 'warn', text: 'The photo is dark. Add light from both sides.' });
  if (clipHi > 0.03) notes.push({ level: 'warn', text: 'Parts of the card are overexposed.' });
  if (persp > 0.04) notes.push({ level: 'warn', text: `The camera is tilted relative to the card (${(persp * 100).toFixed(1)}% keystone). The stand keeps the phone parallel.` });
  if (detection < 0.5) notes.push({ level: 'warn', text: 'The card outline was hard to trace — use a plain dark background.' });
  if (centeringOK < 1) notes.push({ level: 'warn', text: 'Some border lines could not be found automatically — check them on the review screen.' });

  const detail = Math.sqrt(resolution * sharpness);
  const overall = 100 * Math.pow(resolution, 0.35) * Math.pow(sharpness, 0.45) * Math.pow(glare, 0.3) *
    Math.pow(exposure, 0.25) * Math.pow(perspective, 0.15) * Math.pow(0.5 + 0.5 * detection, 0.3);
  return {
    score: Math.round(overall),
    detail,
    resolution, sharpness, glare, exposure, perspective, detection,
    srcPpm, riseMm, risePx, meanLuma, clipHi, clipLo, keystone: persp,
    notes,
    edgeContrast: median(ref.sides.map((s) => s.contrast)),
    coarseScore: coarse.score,
  };
}
