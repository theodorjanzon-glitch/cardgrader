// Orchestrates the analysis of one photographed side of a card.

import { downscaleBox } from './image.js';
import { detectCardCoarse, refineQuad, CARD_W_MM, CARD_H_MM } from './detect.js';
import { homography, localScale } from './geometry.js';
import { rectify } from './rectify.js';
import { measureCentering } from './centering.js';
import { analyzeCorners } from './corners.js';
import { analyzeEdges } from './edges.js';
import { analyzeSurface } from './surface.js';
import { assessQuality } from './quality.js';
import { clamp, median, now } from './util.js';

const fail = (code, message) => ({ ok: false, code, message });

/**
 * img: {width, height, data} RGBA.
 * options.side: 'front' | 'back'
 * options.expectBox: optional {x0,y0,x1,y1} in 0..1 image fractions where the card should be.
 */
export function analyzeSide(img, options = {}, progress = () => {}) {
  const timings = {};
  let t = now();
  const mark = (k) => { const n = now(); timings[k] = Math.round(n - t); t = n; };

  progress('Finding the card', 0.05);
  const small = downscaleBox(img, options.detectSize ?? 560);
  mark('downscale');
  let expectBox = null;
  if (options.expectBox) {
    const b = options.expectBox;
    expectBox = { x0: b.x0 * small.width, y0: b.y0 * small.height, x1: b.x1 * small.width, y1: b.y1 * small.height };
  }
  const coarse = detectCardCoarse(small, { expectBox });
  mark('detect');
  if (!coarse) {
    return fail('not-found', 'Could not find the card. Make sure the whole card is visible on a plain, dark background with a small gap around it.');
  }
  if (coarse.touches) {
    return fail('cut-off', 'The card touches the edge of the photo. Move the camera so there is a gap around the whole card.');
  }
  const quad = coarse.quad.map(([x, y]) => [x * small.sx, y * small.sy]);
  progress('Tracing the card edges', 0.18);
  const ref = refineQuad(img, quad, Math.max(small.sx, small.sy));
  mark('refine');
  if (!ref) return fail('edges', 'The card edges could not be traced precisely. Improve the lighting and use a plain, dark background.');

  const H = homography([[0, 0], [CARD_W_MM, 0], [CARD_W_MM, CARD_H_MM], [0, CARD_H_MM]], ref.corners);
  if (!H) return fail('geometry', 'Card geometry could not be solved.');
  const srcPpm = localScale(H, CARD_W_MM / 2, CARD_H_MM / 2);
  const ppm = clamp(Math.round(srcPpm), 12, 24);
  progress('Straightening the card', 0.3);
  const rect = rectify(img, H, { ppm, margin: 2.5 });
  mark('rectify');

  const riseMm = median(ref.sides.map((s) => s.rise)) / srcPpm;
  progress('Measuring centering', 0.45);
  const centering = measureCentering(rect, {});
  mark('centering');
  progress('Inspecting corners', 0.6);
  const corners = analyzeCorners(rect, { border: centering.border, riseMm });
  mark('corners');
  progress('Inspecting edges', 0.75);
  const edges = analyzeEdges(rect, { riseMm, srcPpm });
  mark('edges');
  progress('Scanning the surface', 0.88);
  const surface = analyzeSurface(rect, { centering, srcPpm });
  mark('surface');
  const quality = assessQuality({ rect, ref, srcPpm, riseMm, centering, surface, coarse });
  mark('quality');
  progress('Done', 1);

  return {
    ok: true,
    side: options.side ?? 'front',
    imageSize: [img.width, img.height],
    quad: ref.corners,
    srcPpm,
    riseMm,
    rect,
    centering,
    corners,
    edges,
    surface,
    quality,
    timings,
  };
}
