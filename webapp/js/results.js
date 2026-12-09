// Results, history and "how it works" views.

import { gradeName, gradeLongName, GRADE_INFO, HALF_POINT_NOTE, CENTERING_LIMITS, CHECKLIST } from './core/psa.js';
import { ratioOf, fmtRatio } from './core/centering.js';
import { CORNER_NAMES } from './core/grading.js';
import { gradeColor, widthsOf, drawCardView, drawCornerCrop } from './render.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (p) => `${Math.round(p * 100)}%`;
const g1 = (v) => (v >= 9.95 ? '10' : v.toFixed(1));
const FACE = { front: 'front', back: 'back' };
const BACK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>`;

function ratios(analysis, overrides) {
  if (!analysis) return null;
  const w = widthsOf(analysis, overrides);
  return {
    lr: w.left != null && w.right != null ? { r: ratioOf(w.left, w.right), big: w.left >= w.right ? 'L' : 'R' } : null,
    tb: w.top != null && w.bottom != null ? { r: ratioOf(w.top, w.bottom), big: w.top >= w.bottom ? 'T' : 'B' } : null,
  };
}

function ratioText(r) {
  if (!r) return '–';
  const a = Math.round(r.r);
  return `${a}/${100 - a}`;
}

function partReason(part) {
  const f = FACE[part.face];
  if (part.kind === 'white') return `whitening ${part.value.toFixed(3)} mm² on the ${f}`;
  if (part.kind === 'shape') return `chip/fray ${part.value.toFixed(3)} mm² on the ${f}`;
  if (part.kind === 'round') return `rounded, tip worn ≈${part.value.toFixed(2)} mm (${f})`;
  if (part.kind === 'notch') return `nicks/chips ${part.value.toFixed(3)} mm² on the ${f}`;
  return '';
}

function worstPart(item) {
  return item.parts.reduce((a, b) => (b.grade < a.grade ? b : a), item.parts[0] || { grade: 10 });
}

function subDetails(result, session) {
  const p = result.point;
  const fr = ratios(session.front, session.overrides.front);
  const br = ratios(session.back, session.overrides.back);
  const cen = [
    fr ? `Front L/R ${ratioText(fr.lr)} · T/B ${ratioText(fr.tb)}` : null,
    br ? `Back L/R ${ratioText(br.lr)} · T/B ${ratioText(br.tb)}` : 'Back not photographed',
  ].filter(Boolean).join('<br>') + '<br><small>PSA 10 needs ≈55/45 front and 75/25 back</small>';

  const flawedCorners = p.cornerList.filter((c) => c.grade < 9.5).sort((a, b) => a.grade - b.grade);
  const corners = flawedCorners.length
    ? flawedCorners.slice(0, 2).map((c) => `${CORNER_NAMES[c.name]}: ${partReason(worstPart(c))}`).join('<br>')
    : 'All four corners look sharp, with no whitening found.';
  const flawedEdges = p.edgeList.filter((e) => e.grade < 9.5).sort((a, b) => a.grade - b.grade);
  const edges = flawedEdges.length
    ? flawedEdges.slice(0, 2).map((e) => `${e.side} edge: ${partReason(worstPart(e))}`).join('<br>')
    : 'No whitening or nicks found along the edges.';
  const caps = result.model.caps;
  const surface = caps.length
    ? caps.slice(0, 3).map((c) => esc(c.label) + (c.source === 'auto' ? ' <small>(auto)</small>' : '')).join('<br>')
    : `No flaws found in the borders${result.model.answered ? ' and none reported in the checklist' : ' — checklist not answered'}.`;
  return { centering: cen, corners, edges, surface };
}

function gauge(value, color) {
  const C = 2 * Math.PI * 44;
  return `<div class="gauge" aria-label="Certainty ${value} out of 100">
    <svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="none" stroke="var(--line)" stroke-width="10"/>
    <circle cx="50" cy="50" r="44" fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round" stroke-dasharray="${(C * value) / 100} ${C}"/></svg>
    <b>${value}</b></div>`;
}

export function renderResults(root, session, result, handlers) {
  const g = result.grade;
  const color = gradeColor(g);
  const certColor = result.certainty >= 65 ? 'var(--good)' : result.certainty >= 40 ? 'var(--warn)' : 'var(--bad)';
  const det = subDetails(result, session);
  const subs = [
    ['centering', 'Centering', det.centering],
    ['corners', 'Corners', det.corners],
    ['edges', 'Edges', det.edges],
    ['surface', 'Surface', det.surface],
  ];
  const maxP = Math.max(...result.distribution.map((d) => d.p));
  const distRows = result.distribution.map((d) => `
    <div class="dist-row${d.grade === g ? ' mode' : ''}">
      <span>PSA ${d.grade} <small>${esc(gradeName(d.grade))}</small></span>
      <span class="track"><i style="width:${(100 * d.p) / maxP}%;background:${gradeColor(d.grade)}"></i></span>
      <span class="p">${pct(d.p)}</span>
    </div>`).join('');
  const factors = result.factors.map((f) => `
    <li><div class="factor-head">${esc(f.title)}<span>${f.impact >= 0.015 ? `−${Math.round(f.impact * 100)} pts` : 'minor'}</span></div>
    <div class="factor-text">${esc(f.text)}</div></li>`).join('');
  const notes = result.notes.map((n) => `<li class="warn">${esc(n)}</li>`).join('');
  const limitingName = { centering: 'Centering', corners: 'Corners', edges: 'Edges', surface: 'Surface' }[result.limiting];
  const faces = ['front', 'back'].filter((f) => session[f]);

  root.innerHTML = `
    <div class="topbar">
      <button class="icon-btn" data-act="home" type="button" aria-label="Home">${BACK}</button>
      <div class="title">Grade estimate</div>
    </div>
    <div class="card-box">
      <div class="result-hero">
        <div class="slab" style="--gc:${color}">
          <div class="lbl">PSA estimate</div>
          <div class="g">${g}</div>
          <div class="n">${esc(gradeName(g))}</div>
        </div>
        <div class="certainty">
          ${gauge(result.certainty, certColor)}
          <div class="cert-text">
            <strong>Certainty ${result.certainty}/100</strong><br>
            ${result.certainty}% chance PSA gives exactly a ${g} (${esc(gradeLongName(g))}).
            ${g < 10 ? `${pct(result.pAtLeast)} chance of ${g} or better. ` : ''}Chance of a PSA 10: ${pct(result.p10)}.
          </div>
        </div>
      </div>
    </div>

    <div class="card-box">
      <h3>Chance of each grade</h3>
      <div class="dist">${distRows}</div>
    </div>

    <div class="card-box">
      <h3>Sub-grades</h3>
      <div class="subgrades">
        ${subs.map(([k, name, text]) => `
          <div class="sub${k === result.limiting && result.subgrades[k] < 9.5 ? ' limit' : ''}">
            <span class="name">${name}</span>
            <span class="val num" style="color:${gradeColor(result.subgrades[k])}">${g1(result.subgrades[k])}</span>
            <span class="detail">${text}</span>
          </div>`).join('')}
      </div>
      <p class="muted" style="margin:12px 0 0">${result.subgrades[result.limiting] < 9.5 ? `<strong>${limitingName}</strong> is what holds this card back.` : 'Nothing measurable holds this card back — the remaining risk is flaws a photo cannot show.'}</p>
    </div>

    <div class="card-box">
      <h3>Why not more certain?</h3>
      <ul class="notes factors" style="list-style:none;padding:0">${factors}</ul>
      ${notes ? `<ul class="notes">${notes}</ul>` : ''}
      ${!result.model.answered ? '<button class="btn block" data-act="checklist" type="button">Answer the surface checklist</button>' : ''}
    </div>

    <div class="card-box">
      <div class="row" style="margin-bottom:10px"><h3 style="margin:0">Photos</h3><span class="spacer"></span>
        ${faces.length > 1 ? `<div class="seg" role="group" aria-label="Side">${faces.map((f, i) => `<button type="button" data-face="${f}" aria-pressed="${i === 0}">${f === 'front' ? 'Front' : 'Back'}</button>`).join('')}</div>` : ''}
      </div>
      <canvas id="res-canvas" style="width:100%;max-width:480px;margin:0 auto;border-radius:12px;background:#111;display:block"></canvas>
      <div class="legend"><span><i style="background:#ffd84d"></i>Whitening</span><span><i style="background:#ff4d4d"></i>Chip / nick</span><span><i style="background:#ff9f1a"></i>Fray / spot</span><span><i style="background:#29b6f6"></i>Inner border</span></div>
      <h3 style="margin-top:14px">Corners up close</h3>
      <div class="corner-grid" id="res-corners">
        ${['tl', 'tr', 'bl', 'br'].map((c) => `<figure><canvas width="240" height="240" data-corner="${c}"></canvas><figcaption>${CORNER_NAMES[c]}</figcaption></figure>`).join('')}
      </div>
    </div>

    <div class="card-box">
      <details>
        <summary>All measurements</summary>
        ${measurementTables(session, result)}
      </details>
    </div>

    <div class="card-box">
      <label class="field" style="display:grid;gap:6px;font-weight:600">Card name (optional)
        <input class="textin" id="res-name" maxlength="80" placeholder="e.g. Charizard ex 199/165" value="${esc(session.name || '')}">
      </label>
      <div class="row" style="margin-top:12px">
        <button class="btn primary" data-act="save" type="button">${session.saved ? 'Saved ✓' : 'Save to history'}</button>
        <button class="btn" data-act="adjust" type="button">Adjust centering</button>
        <button class="btn" data-act="checklist" type="button">Surface checklist</button>
        <button class="btn" data-act="new" type="button">Grade another card</button>
      </div>
    </div>

    <div class="card-box">
      <h3>What PSA ${g} means</h3>
      <p>${esc(GRADE_INFO[Math.floor(g) === g || g === 1.5 ? g : Math.floor(g)])}</p>
      <p class="muted" style="margin:0">${esc(HALF_POINT_NOTE)}</p>
    </div>
    <p class="disclaimer">Estimate based on PSA's published grading standards and what the photos show. It is not affiliated with PSA, and PSA's graders decide the actual grade.</p>
  `;

  // Photos: front/back toggle and drawing.
  let face = faces[0];
  const canvas = root.querySelector('#res-canvas');
  const draw = () => {
    const a = session[face];
    if (!a) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(canvas.clientWidth * dpr) || 600;
    drawCardView(canvas, a, { widths: widthsOf(a, session.overrides[face]), dpr });
    for (const c of root.querySelectorAll('[data-corner]')) drawCornerCrop(c, a, c.dataset.corner);
  };
  requestAnimationFrame(draw);
  root.querySelectorAll('[data-face]').forEach((b) => b.addEventListener('click', () => {
    face = b.dataset.face;
    root.querySelectorAll('[data-face]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    draw();
  }));
  root.querySelector('#res-name').addEventListener('input', (e) => { session.name = e.target.value; });
  root.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => handlers[b.dataset.act]?.(b)));
  return { redraw: draw };
}

function measurementTables(session, result) {
  const parts = [];
  for (const face of ['front', 'back']) {
    const a = session[face];
    if (!a) continue;
    const w = widthsOf(a, session.overrides[face]);
    const q = a.quality;
    parts.push(`<h3 style="margin-top:14px">${face === 'front' ? 'Front' : 'Back'}</h3>
      <table class="data"><thead><tr><th>Border</th><th class="n">Width</th><th class="n">± mm</th><th>Source</th></tr></thead><tbody>
      ${['left', 'right', 'top', 'bottom'].map((k) => {
        const s = a.centering.sides[k];
        const manual = session.overrides[face][k] != null;
        return `<tr><td>${k}</td><td class="n">${w[k] != null ? w[k].toFixed(2) + ' mm' : '–'}</td><td class="n">${manual ? '0.04' : s.ok ? s.sigmaMm.toFixed(2) : '–'}</td><td>${manual ? 'adjusted by you' : s.ok ? 'measured' : 'not found'}</td></tr>`;
      }).join('')}
      </tbody></table>
      <table class="data" style="margin-top:8px"><thead><tr><th>Corner</th><th class="n">Radius</th><th class="n">Whitening</th><th class="n">Chip/fray</th></tr></thead><tbody>
      ${a.corners.map((c) => `<tr><td>${CORNER_NAMES[c.name]}</td><td class="n">${c.radiusMm.toFixed(2)} mm</td><td class="n">${c.whiteMm2.toFixed(3)} mm²</td><td class="n">${(c.missingMm2 + c.excessMm2).toFixed(3)} mm²</td></tr>`).join('')}
      </tbody></table>
      <table class="data" style="margin-top:8px"><thead><tr><th>Edge</th><th class="n">Whitening</th><th class="n">Spots</th><th class="n">Nicks</th></tr></thead><tbody>
      ${a.edges.map((e) => `<tr><td>${e.side}</td><td class="n">${e.whiteMm2.toFixed(3)} mm²</td><td class="n">${e.whiteSpots ?? 0}</td><td class="n">${e.notchMm2.toFixed(3)} mm²</td></tr>`).join('')}
      </tbody></table>
      <p class="muted" style="margin-top:8px">Photo quality ${q.score}/100 · ${q.srcPpm.toFixed(1)} px/mm · edge blur ${(q.riseMm * 1000).toFixed(0)} µm · glare ${(a.surface.glareFrac * 100).toFixed(2)}% · ${a.surface.findings.length} border finding(s) · analysed in ${Object.values(a.timings).reduce((x, y) => x + y, 0)} ms</p>`);
  }
  const h = result.model.hidden;
  parts.push(`<p class="muted" style="margin-top:12px">Model: chance of a flaw the photos can't show — corners ${pct(h.corners)}, edges ${pct(h.edges)}, surface ${pct(h.surface)}. Reference corner radius ${result.model.rRef.toFixed(2)} mm. Expected grade ${result.expected.toFixed(2)}.</p>`);
  return parts.join('');
}

export function renderAbout(root) {
  const rows = CENTERING_LIMITS.map(([g, f, b]) => `<tr><td>PSA ${g} <small>${esc(gradeName(g))}</small></td><td class="n">${f}/${100 - f}</td><td class="n">${b}/${100 - b}</td><td>${esc(GRADE_INFO[g])}</td></tr>`).join('')
    + `<tr><td>PSA 1 <small>PR</small></td><td class="n">–</td><td class="n">–</td><td>${esc(GRADE_INFO[1])}</td></tr>`;
  root.innerHTML = `
    <h2>What the app measures</h2>
    <p><strong>Centering.</strong> The card is located to a fraction of a pixel, the perspective is removed, and the inner edge of the printed border is traced on all four sides. Border widths give PSA-style ratios such as 55/45. You can drag the lines if a border was misread.</p>
    <p><strong>Corners.</strong> Each corner's outline is compared with an ideal die-cut rounded corner. Extra rounding (wear), chips, fraying and white specks of exposed paper are measured in square millimetres — the dark blue back shows whitening best.</p>
    <p><strong>Edges.</strong> The outline is traced along every edge for nicks, and a thin band inside the edge is scanned for whitening.</p>
    <p><strong>Surface.</strong> The uniform border is scanned for spots, scratches and print lines, and glare is measured. Because dents and holo scratches only show when the card is tilted under light, a short checklist completes the picture.</p>
    <h2 style="margin-top:20px">How the grade and certainty are calculated</h2>
    <p>Each measurement becomes a sub-grade using PSA's descriptions: e.g. "slightest fraying at one or two corners" for PSA 8, "very minor rounding" for PSA 5, and the centering limits below. The final grade follows PSA's logic: the worst area dominates, a PSA 9 allows only one minor flaw, and half points (2.5–8.5) go to cards with high-end qualities.</p>
    <p>The app then simulates 5,000 versions of your card and of a PSA grader: measurements vary within their error margins, PSA's "approximately" centering limits flex a little, graders differ, and there is a chance of flaws the photos could not reveal (higher when photos are soft, low resolution or the back is missing). The <strong>predicted grade</strong> is the most common outcome, and the <strong>certainty score</strong> (0–100) is how often that exact grade came out.</p>
    <p>A certainty around 70 is about as high as it gets for a PSA 10, because even a flawless-looking card can hide a micro-scratch.</p>
    <h2 style="margin-top:20px">PSA centering limits</h2>
    <div style="overflow-x:auto"><table class="data"><thead><tr><th>Grade</th><th class="n">Front</th><th class="n">Back</th><th>Condition (summary)</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="muted" style="margin-top:8px">Summarised from PSA's published grading standards. ${esc(HALF_POINT_NOTE)} At the grader's discretion a small centering variance may be allowed for strong eye appeal.</p>
    <h2 style="margin-top:20px">Limits</h2>
    <p>Phone cameras resolve roughly 0.05–0.1 mm per pixel, so microscopic whitening and faint surface marks can be missed; that is reflected in a lower certainty. Thresholds were set from PSA's descriptions rather than trained on graded cards. If you send cards in, enter the grade PSA gave in the history to see how the estimates compare.</p>
    <p><strong>Privacy:</strong> photos are processed on your phone and never uploaded. History stays in this browser.</p>`;
}

export function renderHistory(listEl, statsEl, entries, handlers) {
  if (!entries.length) {
    listEl.innerHTML = '<p class="muted">No saved cards yet. Grade a card and tap "Save to history".</p>';
    statsEl.hidden = true;
    return;
  }
  const opts = ['', '10', '9', '8.5', '8', '7.5', '7', '6.5', '6', '5.5', '5', '4.5', '4', '3.5', '3', '2.5', '2', '1.5', '1'];
  listEl.innerHTML = entries.map((e) => `
    <div class="hist-item" data-id="${esc(e.id)}">
      ${e.thumb ? `<img src="${esc(e.thumb)}" alt="">` : '<img alt="">'}
      <div>
        <div><strong>${esc(e.name || 'Unnamed card')}</strong></div>
        <small>${esc(new Date(e.date).toLocaleString())} · centering ${esc(e.centering || '–')}</small>
        <div class="hist-actions">
          <select data-actual aria-label="Grade PSA gave">${opts.map((o) => `<option value="${o}"${String(e.actual ?? '') === o ? ' selected' : ''}>${o ? `PSA gave ${o}` : 'Got it graded?'}</option>`).join('')}</select>
          <button class="btn" data-del type="button" style="min-height:36px">Delete</button>
        </div>
      </div>
      <div class="hist-grade" style="color:${gradeColor(e.grade)}">${e.grade}<small class="muted">${e.certainty}/100</small></div>
    </div>`).join('');
  listEl.querySelectorAll('[data-actual]').forEach((s) => s.addEventListener('change', () => handlers.actual(s.closest('[data-id]').dataset.id, s.value ? Number(s.value) : null)));
  listEl.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => handlers.del(b.closest('[data-id]').dataset.id)));

  const graded = entries.filter((e) => e.actual != null);
  if (graded.length) {
    const exact = graded.filter((e) => e.actual === e.grade).length;
    const within = graded.filter((e) => Math.abs(e.actual - e.grade) <= 1).length;
    const avgCert = graded.reduce((a, e) => a + e.certainty, 0) / graded.length;
    statsEl.hidden = false;
    statsEl.innerHTML = `<h3>How the estimates compare with PSA</h3>
      <div class="stat-row">
        <div class="stat"><b>${exact}/${graded.length}</b><span>exact grade</span></div>
        <div class="stat"><b>${within}/${graded.length}</b><span>within one grade</span></div>
        <div class="stat"><b>${Math.round(avgCert)}</b><span>average certainty given (a well-calibrated app's exact-hit rate matches this)</span></div>
      </div>`;
  } else {
    statsEl.hidden = true;
  }
}
