// PSA grade estimate with a certainty score.
//
// Every measurement carries an uncertainty, PSA applies its limits "approximately", graders vary,
// and a photo cannot rule out every flaw. Instead of pretending to know the grade, the model draws
// thousands of plausible "true cards" and "PSA graders" (Monte Carlo) and counts which grade each
// combination produces. The predicted grade is the most frequent outcome and the certainty score
// is its probability (0-100): "how sure the app is that PSA gives exactly this grade".

import { PSA_GRADES, CHECKLIST, gradeName } from './psa.js';
import { interp, rng32, gaussian, clamp, median } from './util.js';
import { SIDES, ratioOf, fmtRatio } from './centering.js';
import { summarizeSurface } from './surface.js';

// Calibration: metric value -> continuous grade. Breakpoints sit at the band boundaries, e.g. the
// corner whitening area at which a corner stops looking "Gem Mint" (9.5) or "Mint" (9.0).
export const TABLES = {
  cornerWhite: [[0, 10], [0.006, 9.5], [0.02, 9], [0.05, 8], [0.1, 7], [0.18, 6], [0.32, 5], [0.55, 4], [0.9, 3], [1.5, 2], [2.5, 1.5], [4, 1]],
  cornerDev: [[0, 10], [0.008, 9.5], [0.02, 9], [0.045, 8], [0.09, 7], [0.16, 6], [0.28, 5], [0.5, 4], [0.85, 3], [1.4, 2], [2.2, 1.5], [3.5, 1]],
  cornerRound: [[0, 10], [0.03, 9.5], [0.06, 9], [0.1, 8], [0.15, 7], [0.22, 6], [0.32, 5], [0.45, 4], [0.65, 3], [0.9, 2], [1.3, 1.5], [2, 1]],
  edgeWhite: [[0, 10], [0.012, 9.5], [0.04, 9], [0.12, 8], [0.22, 7], [0.35, 6], [0.55, 5], [0.85, 4], [1.3, 3], [2.0, 2], [3.2, 1.5], [5, 1]],
  edgeNotch: [[0, 10], [0.006, 9.5], [0.015, 9], [0.035, 8], [0.07, 7], [0.13, 6], [0.25, 5], [0.45, 4], [0.8, 3], [1.4, 2], [2.2, 1.5], [3.5, 1]],
};

// Turning the card over left-to-right maps these front positions to back positions.
const FLIP_CORNER = { tl: 'tr', tr: 'tl', br: 'bl', bl: 'br' };
const FLIP_SIDE = { left: 'right', right: 'left', top: 'top', bottom: 'bottom' };
export const CORNER_NAMES = { tl: 'top-left', tr: 'top-right', br: 'bottom-right', bl: 'bottom-left' };

export function centeringFront(r, s = 0) {
  if (r <= 55 + s) return 10;
  if (r <= 60 + s) return 9.49 - (0.49 * (r - 55 - s)) / 5;
  if (r <= 65 + s) return 8.99 - (0.99 * (r - 60 - s)) / 5;
  if (r <= 70 + s) return 7.99 - (0.99 * (r - 65 - s)) / 5;
  if (r <= 80 + s) return 6.99 - (0.99 * (r - 70 - s)) / 10;
  if (r <= 85 + s) return 5.99 - (0.99 * (r - 80 - s)) / 5;
  if (r <= 90 + s) return 3.99 - (0.99 * (r - 85 - s)) / 5; // 4 and 5 share the 85/15 limit
  return 1;
}

export function centeringBack(r, s = 0) {
  if (r <= 75 + s) return 10;
  if (r <= 90 + s) return 9.49 - (0.49 * (r - 75 - s)) / 15;
  return 1;
}

/**
 * Continuous score -> PSA grade. Scores in the upper half of a band only earn the half point
 * some of the time: PSA reserves it for cards with high-end qualities (with a focus on centering),
 * so it is likelier when the non-limiting part of the card is clearly better than the grade.
 * Pass rand = null for a deterministic rounding (half point granted).
 */
export function quantize(q, other = 10, rand = null) {
  if (q >= 9.5) return 10;
  if (q >= 9) return 9;
  if (q < 1.5) return 1;
  if (q < 2) return 1.5;
  const g = Math.floor(q);
  if (q - g < 0.5) return g;
  const pHalf = other >= g + 1.5 ? 0.6 : 0.25;
  if (!rand) return pHalf >= 0.5 ? g + 0.5 : g;
  return rand() < pHalf ? g + 0.5 : g;
}

/** Worst item, pulled down a little when several items are flawed (e.g. all four corners worn). */
function combineWorst(vals, k) {
  let worst = Infinity, wi = -1;
  for (let i = 0; i < vals.length; i++) if (vals[i] < worst) { worst = vals[i]; wi = i; }
  let pen = 0;
  for (let i = 0; i < vals.length; i++) if (i !== wi) pen += clamp(9.5 - vals[i], 0, 1.5);
  return Math.max(1, worst - k * pen);
}

function hiddenSeverity(rand) {
  const u = rand();
  if (u < 0.55) return 9.0 + 0.49 * rand();
  if (u < 0.78) return 8.5 + 0.49 * rand();
  if (u < 0.93) return 8.0 + 0.49 * rand();
  if (u < 0.98) return 7.0 + rand();
  return 5.5 + 1.5 * rand();
}

/**
 * Measurement error is mostly systematic per photo (lighting, focus, thresholds), so the error of
 * every metric from the same photo shares a common component zShared. Flaws below what the photo
 * can resolve are handled by the hidden-flaw model, not by noise here.
 */
function sampleMetric(m, zShared, zOwn, exact) {
  if (exact || m.mu <= 0) return m.mu;
  const e = 0.85 * zShared + 0.53 * zOwn;
  return m.mu * Math.exp(m.rel * e - (m.rel * m.rel) / 2);
}

/** Translate per-side analyses (+ optional manual centering lines and checklist) into a model. */
export function buildModel(input) {
  const { front, back, checklist, overrides } = input;
  const faces = { front, back };
  const present = [front, back].filter(Boolean);
  const Qd = present.length ? Math.min(...present.map((a) => a.quality.detail)) : 0.4;
  const ppm = present.length ? Math.min(...present.map((a) => a.srcPpm)) : 10;
  const glare = present.length ? Math.max(...present.map((a) => a.surface.glareFrac)) : 0;
  const backMissing = !back;
  const relWide = 0.3 + 0.45 * (1 - Qd);

  // Centering widths per face.
  const centering = {};
  for (const face of ['front', 'back']) {
    const a = faces[face];
    if (!a) { centering[face] = null; continue; }
    const ov = overrides?.[face] || {};
    const sides = {};
    for (const k of SIDES) {
      const s = a.centering.sides[k];
      if (ov[k] != null) sides[k] = { mu: ov[k], sigma: 0.04, manual: true };
      else if (s && s.ok && s.widthMm != null) sides[k] = { mu: s.widthMm, sigma: s.sigmaMm };
      else sides[k] = { mu: s?.widthMm ?? 3.1, sigma: 0.9, unknown: true };
    }
    centering[face] = sides;
  }

  // Reference corner radius: the typical (median) radius of this card's corners.
  const radii = [];
  for (const a of present) for (const c of a.corners) if (c.ok) radii.push(c.radiusMm);
  const rRef = radii.length ? clamp(median(radii), 2.4, 3.4) : 3.0;

  const corners = ['tl', 'tr', 'br', 'bl'].map((name) => {
    const metrics = [];
    for (const face of ['front', 'back']) {
      const a = faces[face];
      if (!a) continue;
      const c = a.corners.find((x) => x.name === (face === 'front' ? name : FLIP_CORNER[name]));
      if (!c) continue;
      const rel = c.ok ? relWide : 1.0;
      metrics.push({ face, kind: 'white', table: 'cornerWhite', mu: c.whiteMm2, rel });
      metrics.push({ face, kind: 'shape', table: 'cornerDev', mu: c.missingMm2 + 0.7 * c.excessMm2, rel });
      metrics.push({ face, kind: 'round', table: 'cornerRound', mu: Math.max(0, c.radiusMm - rRef - 0.04) * 0.4142, rel: 0.3 });
    }
    return { name, metrics };
  });

  const edges = SIDES.map((side) => {
    const metrics = [];
    for (const face of ['front', 'back']) {
      const a = faces[face];
      if (!a) continue;
      const e = a.edges.find((x) => x.side === (face === 'front' ? side : FLIP_SIDE[side]));
      if (!e) continue;
      const rel = e.ok ? relWide : 1.0;
      metrics.push({ face, kind: 'white', table: 'edgeWhite', mu: e.whiteMm2, rel });
      metrics.push({ face, kind: 'notch', table: 'edgeNotch', mu: e.notchMm2 + 0.5 * e.bumpMm2, rel });
    }
    return { side, metrics };
  });

  // Surface: checklist answers (certain) and automatic findings (could be dust -> probability).
  const caps = [];
  const nAnswered = checklist ? CHECKLIST.filter((i) => checklist[i.id]).length : 0;
  const answered = nAnswered === CHECKLIST.length;
  if (nAnswered) {
    for (const item of CHECKLIST) {
      const ans = checklist[item.id];
      const opt = item.options.find((o) => o[0] === ans);
      if (opt && opt.length >= 4) caps.push({ p: 1, lo: opt[2], hi: opt[3], label: `${item.q.replace('?', '')}: ${opt[1].toLowerCase()}`, source: 'checklist' });
    }
  }
  for (const face of ['front', 'back']) {
    const a = faces[face];
    if (!a) continue;
    const s = summarizeSurface(a.surface);
    for (const f of a.surface.findings) {
      if (f.kind === 'line' && f.lengthMm >= 1.5) {
        caps.push({ p: 0.5, lo: f.lengthMm > 6 ? 5.5 : 6.5, hi: f.lengthMm > 6 ? 7.4 : 8.4, label: `Possible scratch / print line on the ${face} border (${f.lengthMm.toFixed(1)} mm)`, source: 'auto' });
      }
    }
    if (s.darkArea >= 0.25) caps.push({ p: 0.5, lo: 5, hi: 7, label: `Dark marks on the ${face} border (${s.darkArea.toFixed(2)} mm²) — stain, ink or dust?`, source: 'auto' });
    else if (s.darkArea >= 0.05) caps.push({ p: 0.35, lo: 7, hi: 8.9, label: `Small dark spots on the ${face} border — could be dust`, source: 'auto' });
    if (s.brightArea >= 0.08) caps.push({ p: 0.35, lo: 7.5, hi: 9.2, label: `Light spots/scuffs on the ${face} border — could be dust or glare`, source: 'auto' });
  }

  // Probability that a flaw exists which these photos could not show. Calibrated so that a card
  // that looks flawless in sharp photos of both sides, with a clean checklist, lands around a
  // 70% chance of PSA 10 - in line with gem rates of carefully pre-screened modern cards.
  const hidden = {
    corners: clamp(0.06 + 0.24 * (1 - Qd), 0.06, 0.32) + (backMissing ? 0.2 : 0),
    edges: clamp(0.06 + 0.24 * (1 - Qd), 0.06, 0.32) + (backMissing ? 0.25 : 0),
    surface: 0.35 - 0.25 * (nAnswered / CHECKLIST.length) + 0.15 * clamp(glare / 0.02, 0, 1) + (backMissing ? 0.08 : 0),
  };

  return {
    centering, corners, edges, caps, hidden, rRef, Qd, ppm, backMissing, answered,
    slack: { front: [0.35, 0.8], back: [1.0, 2.0] },
    graderSigma: 0.22,
  };
}

function evalCentering(model, z, sF, sB, exact, rand) {
  let cen = 10;
  const detail = {};
  for (const face of ['front', 'back']) {
    const m = model.centering[face];
    if (!m) continue;
    const w = {};
    for (const k of SIDES) w[k] = Math.max(0.05, exact ? m[k].mu : m[k].mu + m[k].sigma * z());
    const r = Math.max(ratioOf(w.left, w.right), ratioOf(w.top, w.bottom));
    detail[face] = r;
    cen = Math.min(cen, face === 'front' ? centeringFront(r, sF) : centeringBack(r, sB));
  }
  if (!model.centering.back) {
    // Unknown back: typical back centering of pack-fresh cards.
    const r = exact ? 56 : 50 + Math.abs(z()) * 9 + rand() * 2;
    cen = Math.min(cen, centeringBack(r, sB));
  }
  return { cen, detail };
}

export function simulate(model, { n = 4000, seed = 20240611, exactMeasure = false, noHidden = false, noGrader = false, fixedCaps = null } = {}) {
  const rand = rng32(seed);
  const z = gaussian(rand);
  const counts = new Map(PSA_GRADES.map((g) => [g, 0]));
  const limiting = { centering: 0, corners: 0, edges: 0, surface: 0 };
  const sums = { centering: 0, corners: 0, edges: 0, surface: 0 };
  const condCounts = new Map(PSA_GRADES.map((g) => [g, 0]));
  for (let it = 0; it < n; it++) {
    const sF = noGrader ? model.slack.front[0] : model.slack.front[0] + model.slack.front[1] * z();
    const sB = noGrader ? model.slack.back[0] : model.slack.back[0] + model.slack.back[1] * z();
    const { cen } = evalCentering(model, z, sF, sB, exactMeasure, rand);

    const zs = { front: z(), back: z() };
    const cg = model.corners.map((c) => {
      let g = 10;
      for (const m of c.metrics) g = Math.min(g, interp(TABLES[m.table], sampleMetric(m, zs[m.face], z(), exactMeasure)));
      return g;
    });
    let corners = combineWorst(cg, 0.15);
    const eg = model.edges.map((e) => {
      let g = 10;
      for (const m of e.metrics) g = Math.min(g, interp(TABLES[m.table], sampleMetric(m, zs[m.face], z(), exactMeasure)));
      return g;
    });
    let edges = combineWorst(eg, 0.12);
    let surface = 10;
    for (const cap of model.caps) {
      if (fixedCaps === cap.source) {
        if (cap.p >= 0.5) surface = Math.min(surface, (cap.lo + cap.hi) / 2);
        continue;
      }
      if (cap.p >= 1 || rand() < cap.p) surface = Math.min(surface, cap.lo + (cap.hi - cap.lo) * rand());
    }
    if (!noHidden) {
      if (rand() < model.hidden.corners) corners = Math.min(corners, hiddenSeverity(rand));
      if (rand() < model.hidden.edges) edges = Math.min(edges, hiddenSeverity(rand));
      if (rand() < model.hidden.surface) surface = Math.min(surface, hiddenSeverity(rand));
    }
    // Condition (corners, edges, surface) is judged by eye: PSA 9 allows only one minor flaw,
    // several worn areas pull the grade down a little, and graders vary.
    const cond = [corners, edges, surface];
    let cmin = Math.min(corners, edges, surface);
    const flawed = (corners < 9.5) + (edges < 9.5) + (surface < 9.5);
    if (cmin >= 9 && flawed >= 2) cmin = Math.min(cmin, 8.9);
    let pen = -1;
    for (const v of cond) pen += clamp(cmin + 1 - v, 0, 1);
    cmin -= 0.08 * Math.max(0, pen);
    const condNoisy = noGrader ? cmin : cmin + model.graderSigma * z();
    const q = Math.min(cen, condNoisy);
    const g = quantize(q, cen < condNoisy ? condNoisy : cen, noGrader ? null : rand);
    counts.set(g, counts.get(g) + 1);
    const cq = quantize(condNoisy, 10, rand);
    condCounts.set(cq, condCounts.get(cq) + 1);
    const subs = { centering: cen, corners, edges, surface };
    let lk = 'centering';
    for (const k of Object.keys(subs)) { sums[k] += subs[k]; if (subs[k] < subs[lk]) lk = k; }
    limiting[lk]++;
  }
  const dist = PSA_GRADES.map((g) => ({ grade: g, p: counts.get(g) / n }));
  const condDist = PSA_GRADES.map((g) => ({ grade: g, p: condCounts.get(g) / n }));
  let mode = dist[0];
  for (const d of dist) if (d.p > mode.p + 1e-12) mode = d;
  const mean = {};
  for (const k of Object.keys(sums)) mean[k] = sums[k] / n;
  return { dist, mode: mode.grade, pMode: mode.p, limiting, mean, condDist, n };
}

function topProb(sim) { return Math.max(...sim.dist.map((d) => d.p)); }

/** Deterministic point estimates for display (no noise, typical grader). */
function pointEstimates(model) {
  const one = () => 0;
  const { cen, detail } = evalCentering(model, one, model.slack.front[0], model.slack.back[0], true, () => 0.5);
  const corners = model.corners.map((c) => {
    const parts = c.metrics.map((m) => ({ face: m.face, kind: m.kind, value: m.mu, grade: interp(TABLES[m.table], m.mu) }));
    const g = Math.min(10, ...parts.map((p) => p.grade));
    return { name: c.name, grade: g, parts };
  });
  const edges = model.edges.map((e) => {
    const parts = e.metrics.map((m) => ({ face: m.face, kind: m.kind, value: m.mu, grade: interp(TABLES[m.table], m.mu) }));
    const g = Math.min(10, ...parts.map((p) => p.grade));
    return { side: e.side, grade: g, parts };
  });
  let surface = 10;
  for (const cap of model.caps) if (cap.p >= 1) surface = Math.min(surface, (cap.lo + cap.hi) / 2);
  return {
    centering: cen, centeringDetail: detail,
    corners: combineWorst(corners.map((c) => c.grade), 0.15), cornerList: corners,
    edges: combineWorst(edges.map((e) => e.grade), 0.12), edgeList: edges,
    surface,
  };
}

const FRONT_LIMITS = [[55, 10], [60, 9], [65, 8], [70, 7], [80, 6], [85, 5], [90, 3]];

/** Main entry point. */
export function gradeCard(input, opts = {}) {
  const model = buildModel(input);
  const base = simulate(model, { n: opts.samples ?? 5000 });
  const exact = simulate(model, { n: 2500, seed: 99, exactMeasure: true, fixedCaps: 'auto' });
  const hasChecklistCaps = model.caps.some((c) => c.source === 'checklist');
  const fixedChecklist = hasChecklistCaps ? simulate(model, { n: 2500, seed: 96, fixedCaps: 'checklist' }) : null;
  const noHidden = simulate(model, { n: 2500, seed: 98, noHidden: true });
  const noGrader = simulate(model, { n: 2500, seed: 97, noGrader: true });
  const c0 = base.pMode;
  const point = pointEstimates(model);

  // Why isn't the app more certain?
  const factors = [];
  const measText = [];
  const fr = point.centeringDetail.front;
  if (fr != null) {
    for (const [lim, g] of FRONT_LIMITS) {
      if (Math.abs(fr - lim) <= 2) measText.push(`Front centering ${fmtRatio(fr)} is within 2 points of the PSA ${g} limit (${lim}/${100 - lim}).`);
    }
  }
  const br = point.centeringDetail.back;
  if (br != null && Math.abs(br - 75) <= 3) measText.push(`Back centering ${fmtRatio(br)} is close to the PSA 10 limit (75/25).`);
  const anyUnknown = ['front', 'back'].some((f) => model.centering[f] && SIDES.some((k) => model.centering[f][k].unknown));
  if (anyUnknown) measText.push('Some border lines could not be measured — adjust them on the review screen.');
  if (model.Qd < 0.6) measText.push('Photo sharpness/resolution limits how small a flaw can be seen.');
  // Is the measured condition sitting on a grade boundary?
  const qPoint = Math.min(point.centering, point.corners, point.edges, point.surface);
  if (qPoint < 9.9) {
    const bounds = [9.5, 9, 8.5, 8, 7.5, 7, 6.5, 6, 5.5, 5, 4.5, 4, 3.5, 3, 2.5, 2];
    const nb = bounds.reduce((a, b) => (Math.abs(b - qPoint) < Math.abs(a - qPoint) ? b : a));
    if (Math.abs(nb - qPoint) < 0.2) {
      const hi = nb === 9.5 ? 10 : nb, lo = nb === 9.5 ? 9 : nb === 9 ? 8.5 : nb - 0.5;
      measText.push(`The measured condition sits right on the line between PSA ${hi} and PSA ${lo}.`);
    }
  }
  factors.push({
    key: 'measure', title: 'Measurement precision', impact: Math.max(0, topProb(exact) - c0),
    text: measText.length ? measText.join(' ') : 'Small measurement errors in border widths and defect sizes.',
  });
  factors.push({
    key: 'hidden', title: "Flaws a photo can't confirm", impact: Math.max(0, topProb(noHidden) - c0),
    text: (model.answered
      ? 'Tiny dents, micro-scratches and edge chips can still escape a phone camera.'
      : 'Surface flaws (dents, holo scratches, print lines) are hard to see in photos — answer the surface checklist to raise certainty.')
      + (model.backMissing ? ' The back was not photographed, and the back is where edge whitening usually shows.' : ''),
  });
  factors.push({
    key: 'grader', title: 'PSA grader judgement', impact: Math.max(0, topProb(noGrader) - c0),
    text: 'Grading is done by people: centering limits are applied "approximately", half points are discretionary, and the same card can come back half a grade or a grade apart.',
  });
  if (fixedChecklist) {
    factors.push({
      key: 'checklist', title: 'Severity of the flaws you reported', impact: Math.max(0, topProb(fixedChecklist) - c0),
      text: 'A reported flaw costs more or less depending on how visible it is to the grader — a faint holo scratch can mean PSA 8 or PSA 9.',
    });
  }
  factors.sort((a, b) => b.impact - a.impact);

  // Notes about qualifiers and specific findings.
  const notes = [];
  const condMode = base.condDist.reduce((a, b) => (b.p > a.p ? b : a));
  const limitingKey = Object.entries(base.limiting).sort((a, b) => b[1] - a[1])[0][0];
  if (limitingKey === 'centering' && condMode.grade >= base.mode + 2) {
    notes.push(`Centering is what holds this card back. PSA may instead return ${gradeName(condMode.grade)} ${condMode.grade} OC (off-center qualifier) unless you choose "no qualifiers" when submitting.`);
  }
  const tilt = Math.max(input.front?.centering?.tiltDeg ?? 0, input.back?.centering?.tiltDeg ?? 0);
  if (tilt > 0.8) notes.push(`The printed image looks tilted ${tilt.toFixed(1)}° relative to the card edges. Strong tilts can be treated as a miscut (MC qualifier).`);
  if (model.backMissing) notes.push('Only the front was analysed. Photograph the back for a complete estimate.');

  const dist = base.dist.filter((d) => d.p >= 0.005);
  const pAtLeast = base.dist.filter((d) => d.grade >= base.mode).reduce((a, d) => a + d.p, 0);
  const expected = base.dist.reduce((a, d) => a + d.grade * d.p, 0);
  return {
    grade: base.mode,
    name: gradeName(base.mode),
    certainty: Math.round(100 * c0),
    pAtLeast,
    p10: base.dist[0].p,
    expected,
    distribution: dist,
    fullDistribution: base.dist,
    limiting: limitingKey,
    limitingShare: base.limiting[limitingKey] / base.n,
    subgrades: {
      centering: point.centering, corners: point.corners, edges: point.edges, surface: point.surface,
    },
    point,
    model: { hidden: model.hidden, caps: model.caps, rRef: model.rRef, Qd: model.Qd, answered: model.answered, backMissing: model.backMissing },
    factors,
    notes,
  };
}
