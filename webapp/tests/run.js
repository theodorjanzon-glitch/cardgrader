import { drawCard, photograph, CW, CH } from './synth.js';
import { analyzeSide } from '../js/core/analyze.js';
import { dist } from '../js/core/geometry.js';

const out = document.getElementById('out');
const log = (html) => { out.insertAdjacentHTML('beforeend', html); };

const R3 = { tl: 3, tr: 3, br: 3, bl: 3 };

export const CASES = [
  {
    name: 'front centred, slight rotation',
    card: { side: 'front', borders: { left: 3.1, right: 3.1, top: 3.2, bottom: 3.2 }, radii: R3, seed: 1 },
    shot: { rotDeg: 2.5, scenePpm: 16, blur: 1.0, noise: 3, persp: 6, seed: 1 },
  },
  {
    name: 'front 60/40 L/R, 55/45 T/B, keystone',
    card: { side: 'front', borders: { left: 3.72, right: 2.48, top: 3.41, bottom: 2.79 }, radii: R3, seed: 2 },
    shot: { rotDeg: -7, scenePpm: 14, blur: 1.2, noise: 4, persp: 25, seed: 2 },
  },
  {
    name: 'back, whitening + worn TR corner + notch',
    card: {
      side: 'back', borders: { left: 4.2, right: 3.4, top: 3.9, bottom: 3.7 },
      radii: { tl: 3, tr: 3.9, br: 3, bl: 3 }, seed: 3,
      whiteSpots: [{ x: 0.15, y: 30, r: 0.35 }, { x: 62.9, y: 55, r: 0.3 }, { x: 31, y: 87.9, r: 0.4, ry: 0.25 }, { x: 0.6, y: 0.6, r: 0.45 }],
      notches: [{ x: 63.1, y: 20, r: 0.45 }],
    },
    shot: { rotDeg: 4, scenePpm: 17, blur: 1.0, noise: 3, persp: 10, seed: 3 },
  },
  {
    name: 'front low resolution + soft focus',
    card: { side: 'front', borders: { left: 2.9, right: 3.3, top: 3.0, bottom: 3.4 }, radii: R3, seed: 4 },
    shot: { width: 900, height: 1200, rotDeg: 1, scenePpm: 9, blur: 1.6, noise: 4, persp: 3, seed: 4 },
  },
  {
    name: 'back clean',
    card: { side: 'back', borders: { left: 3.9, right: 3.6, top: 3.8, bottom: 3.7 }, radii: R3, seed: 6 },
    shot: { rotDeg: -2, scenePpm: 17, blur: 0.9, noise: 3, persp: 8, seed: 6 },
  },
  {
    name: 'front 80/20, landscape photo',
    card: { side: 'front', borders: { left: 4.96, right: 1.24, top: 3.3, bottom: 3.0 }, radii: R3, seed: 7 },
    shot: { width: 2000, height: 1500, rotDeg: 1.5, scenePpm: 15, blur: 1.0, noise: 3, persp: 6, seed: 7 },
  },
  {
    name: 'front, whitened corner + edge chip (yellow)',
    card: {
      side: 'front', borders: { left: 3.2, right: 3.0, top: 3.3, bottom: 3.1 }, radii: { tl: 3, tr: 3, br: 3.35, bl: 3 }, seed: 8,
      whiteSpots: [{ x: 62.2, y: 87.2, r: 0.5 }, { x: 20, y: 0.1, r: 0.25 }],
    },
    shot: { rotDeg: 3, scenePpm: 18, blur: 0.9, noise: 3, persp: 5, seed: 8 },
  },
  {
    name: 'front, silver border, scratch in border',
    card: {
      side: 'front', borderColor: '#b9bcc2', frameColor: '#e9e4d6', borders: { left: 3.0, right: 3.3, top: 3.1, bottom: 3.0 }, radii: R3, seed: 5,
      scratches: [{ x0: 1.4, y0: 30, x1: 1.9, y1: 42, w: 0.1 }],
    },
    shot: { rotDeg: -1.5, scenePpm: 18, blur: 0.8, noise: 3, persp: 4, seed: 5, width: 1600, height: 2100 },
  },
];

function ratio(a, b) { return (100 * Math.max(a, b)) / (a + b); }

export async function runAll() {
  const results = [];
  log('<table><thead><tr><th>Case</th><th>Corner err px</th><th>L / R / T / B mm (truth)</th><th>LR / TB % (truth)</th><th>Radii</th><th>Corner white mm²</th><th>Edge white / notch</th><th>Surface</th><th>Quality</th><th>ms</th></tr></thead><tbody id="rows"></tbody></table>');
  const rows = document.getElementById('rows');
  for (const tc of CASES) {
    await new Promise((r) => setTimeout(r, 20));
    const card = drawCard({ ...tc.card, ppm: 24 });
    const shot = photograph(card, tc.shot);
    const t0 = performance.now();
    let res;
    try {
      res = analyzeSide(shot.image, { side: tc.card.side });
    } catch (e) {
      res = { ok: false, message: String(e.stack || e) };
    }
    const ms = Math.round(performance.now() - t0);
    window.__analyses = window.__analyses || {};
    window.__analyses[tc.name] = res;
    const row = { name: tc.name, ok: res.ok, ms };
    if (res.ok) {
      const errs = res.quad.map((p, i) => dist(p, shot.truthCorners[i]));
      row.cornerErr = Math.max(...errs);
      const s = res.centering.sides;
      const b = tc.card.borders;
      row.widths = ['left', 'right', 'top', 'bottom'].map((k) => s[k].widthMm);
      row.truth = [b.left, b.right, b.top, b.bottom];
      row.widthErr = Math.max(...row.widths.map((w, i) => Math.abs((w ?? 99) - row.truth[i])));
      row.lr = res.centering.lr?.ratio; row.tb = res.centering.tb?.ratio;
      row.lrTruth = ratio(b.left, b.right); row.tbTruth = ratio(b.top, b.bottom);
      row.radii = res.corners.map((c) => c.radiusMm);
      row.cornerWhite = res.corners.map((c) => c.whiteMm2);
      row.cornerDev = res.corners.map((c) => c.missingMm2 + c.excessMm2);
      row.edgeWhite = res.edges.map((e) => e.whiteMm2);
      row.edgeNotch = res.edges.map((e) => e.notchMm2);
      row.surface = res.surface.findings.map((f) => `${f.kind}/${f.tone} ${f.lengthMm.toFixed(1)}mm@${f.side}`);
      row.quality = res.quality.score;
      row.qnotes = res.quality.notes.map((n) => n.text);
      row.srcPpm = res.srcPpm;
      row.timings = res.timings;
      const f = (v, d = 2) => (v == null ? '–' : v.toFixed(d));
      rows.insertAdjacentHTML('beforeend', `<tr><td>${tc.name}</td><td>${f(row.cornerErr)}</td>
        <td>${row.widths.map((w) => f(w)).join(' / ')}<br><small>(${row.truth.join(' / ')}) max err ${f(row.widthErr, 3)}</small></td>
        <td>${f(row.lr, 1)} / ${f(row.tb, 1)}<br><small>(${f(row.lrTruth, 1)} / ${f(row.tbTruth, 1)})</small></td>
        <td>${row.radii.map((r) => f(r)).join(' ')}</td>
        <td>${row.cornerWhite.map((r) => f(r, 3)).join(' ')}<br><small>dev ${row.cornerDev.map((r) => f(r, 3)).join(' ')}</small></td>
        <td>${row.edgeWhite.map((r) => f(r, 3)).join(' ')}<br><small>notch ${row.edgeNotch.map((r) => f(r, 3)).join(' ')}</small></td>
        <td><small>${row.surface.join('<br>') || 'none'}</small></td>
        <td>${row.quality} <small>(${f(row.srcPpm, 1)} px/mm)</small><br><small>${row.qnotes.join('<br>')}</small></td>
        <td>${ms}<br><small>${Object.entries(row.timings).map(([k, v]) => `${k}:${v}`).join(' ')}</small></td></tr>`);
    } else {
      rows.insertAdjacentHTML('beforeend', `<tr><td>${tc.name}</td><td colspan="9" class="bad">FAILED: ${res.message}</td></tr>`);
      row.message = res.message;
    }
    results.push(row);
  }
  window.__results = results;
  runGrading();
  document.body.dataset.done = '1';
  return results;
}

const GRADING = [
  ['clean front (50/50) + clean back, no checklist', 'front centred, slight rotation', 'back clean', null],
  ['clean front + clean back, checklist all "none"', 'front centred, slight rotation', 'back clean', 'none'],
  ['front 60/40 + clean back, checklist none', 'front 60/40 L/R, 55/45 T/B, keystone', 'back clean', 'none'],
  ['clean front + damaged back', 'front centred, slight rotation', 'back, whitening + worn TR corner + notch', 'none'],
  ['front 80/20 + clean back', 'front 80/20, landscape photo', 'back clean', 'none'],
  ['whitened yellow corner + clean back', 'front, whitened corner + edge chip (yellow)', 'back clean', 'none'],
  ['low-res front only', 'front low resolution + soft focus', null, null],
  ['clean front + clean back, faint holo scratch', 'front centred, slight rotation', 'back clean', { scratchFront: 'faint' }],
];

function runGrading() {
  const A = window.__analyses;
  const none = { crease: 'none', scratchFront: 'none', scratchBack: 'none', dent: 'none', stain: 'none', print: 'none', gloss: 'none' };
  const rows = [];
  log('<h2>Grading scenarios</h2><table><thead><tr><th>Scenario</th><th>Grade</th><th>Certainty</th><th>Distribution</th><th>Subgrades (C/Co/E/S)</th><th>Limiting</th><th>Top factor</th><th>ms</th></tr></thead><tbody id="grows"></tbody></table>');
  const tb = document.getElementById('grows');
  for (const [label, f, b, ck] of GRADING) {
    const front = A[f]?.ok ? A[f] : null;
    const back = b && A[b]?.ok ? A[b] : null;
    const checklist = ck === 'none' ? none : ck ? { ...none, ...ck } : null;
    const t0 = performance.now();
    const g = gradeCardRef({ front, back, checklist });
    const ms = Math.round(performance.now() - t0);
    const dist = g.distribution.map((d) => `${d.grade}:${Math.round(d.p * 100)}%`).join(' ');
    const s = g.subgrades;
    rows.push({ label, grade: g.grade, certainty: g.certainty, dist, subs: [s.centering, s.corners, s.edges, s.surface].map((v) => +v.toFixed(2)), limiting: g.limiting, factors: g.factors.map((x) => `${x.key}:${Math.round(x.impact * 100)}`), notes: g.notes, ms });
    tb.insertAdjacentHTML('beforeend', `<tr><td>${label}</td><td>${g.grade} ${g.name}</td><td>${g.certainty}</td><td><small>${dist}</small></td><td>${[s.centering, s.corners, s.edges, s.surface].map((v) => v.toFixed(2)).join(' / ')}</td><td>${g.limiting}</td><td><small>${g.factors.map((x) => `${x.title} +${Math.round(x.impact * 100)}`).join('<br>')}</small></td><td>${ms}</td></tr>`);
  }
  window.__grading = rows;
}

import { gradeCard as gradeCardRef } from '../js/core/grading.js';
