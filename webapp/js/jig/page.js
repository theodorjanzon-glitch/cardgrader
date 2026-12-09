// "Build the stand" page: parametric parts, 3D preview and STL downloads.

import { DEFAULTS, PRESETS, derive, buildAll, makeColumnStanding, makeCard, makePhone } from './parts.js';
import { toSTL, checkMesh } from './mesh.js';
import { makeZip } from './zip.js';
import { Viewer, translation } from './viewer.js';

const $ = (s) => document.querySelector(s);
const params = { ...DEFAULTS };
let built = null;
let view = 'assembled';
let viewer = null;

try {
  viewer = new Viewer($('#jig-canvas'));
} catch (err) {
  $('#jig-canvas').parentElement.insertAdjacentHTML('beforeend', `<p class="muted" style="position:absolute;inset:auto 0 50% 0;text-align:center">3D preview unavailable (${String(err.message)})</p>`);
}

const PLA_DENSITY = 1.24; // g/cm^3
const FILL_FACTOR = 0.5;  // shells + 15-20% infill on these chunky parts

function rebuild() {
  built = buildAll(params);
  renderPresets();
  renderParts();
  renderPreview();
}

function renderPresets() {
  $('#presets').innerHTML = PRESETS.map((p) => `
    <button type="button" class="btn preset" data-h="${p.h}" aria-pressed="${params.cameraHeight === p.h}">
      <b>${p.label}</b><span>${p.hint}</span>
    </button>`).join('');
  $('#presets').querySelectorAll('[data-h]').forEach((b) => b.addEventListener('click', () => {
    params.cameraHeight = Number(b.dataset.h);
    $('#h-custom').value = params.cameraHeight;
    rebuild();
  }));
  const d = derive(params);
  // Typical main camera (26 mm equivalent) recording 16:9 video in portrait: the narrow side of
  // the frame covers about 0.75 x the distance.
  const fill = Math.min(100, Math.round((63 / (0.75 * params.cameraHeight)) * 100));
  $('#h-info').innerHTML = `Columns: <strong>${d.colLen.toFixed(1)} mm</strong> long. At ${params.cameraHeight} mm the card fills roughly <strong>${fill}%</strong> of the frame width on a typical main camera${fill < 55 ? ' — use 2× zoom in the app\'s camera settings if your phone offers it' : ''}.`;
}

function fmtSize(s) {
  return s.map((v) => v.toFixed(0)).join(' × ');
}

function renderParts() {
  let total = 0;
  $('#parts').innerHTML = built.map((p, i) => {
    const grams = (p.check.volume / 1000) * PLA_DENSITY * FILL_FACTOR * p.qty;
    total += grams;
    return `<tr>
      <td><strong>${p.name}</strong><br><small>${p.note}</small></td>
      <td class="n">${p.qty}</td>
      <td class="n">${fmtSize(p.check.size)}</td>
      <td class="n">${Math.round(grams)} g</td>
      <td>${p.check.ok ? '<span class="ok">watertight</span>' : `<span class="bad">mesh error (${p.check.open} open edges)</span>`}</td>
      <td><button class="btn" type="button" data-dl="${i}">STL</button></td>
    </tr>`;
  }).join('');
  $('#total-g').textContent = `about ${Math.round(total)} g of filament`;
  $('#parts').querySelectorAll('[data-dl]').forEach((b) => b.addEventListener('click', () => {
    const p = built[Number(b.dataset.dl)];
    download(new Blob([toSTL(p.mesh)], { type: 'model/stl' }), p.file);
  }));
  $('#dl-note').textContent = `${built.length} files · camera height ${params.cameraHeight} mm`;
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

$('#dl-all').addEventListener('click', () => {
  const files = built.map((p) => ({ name: p.file, data: toSTL(p.mesh) }));
  files.push({ name: 'README.txt', data: new TextEncoder().encode(readme()) });
  download(makeZip(files), `card-grader-stand-${params.cameraHeight}mm.zip`);
});

function readme() {
  const d = derive(params);
  return [
    'Card Grader photo stand',
    `Camera height (lens to card): ${params.cameraHeight} mm  -  column length ${d.colLen.toFixed(1)} mm`,
    `Fit clearance: ${params.fit} mm per side`,
    '',
    'Print: base x1 (matte black), top_plate x1, column x4, phone_pad x4, phone_stop x3.',
    'PLA/PETG, 0.2 mm layers, 3 walls, 15-20% infill, no supports. Files are pre-oriented.',
    '',
    'Assembly: columns into the base sockets, top plate on the columns (sockets down).',
    'Card: face up on the pedestal, pushed against the two left ribs and the bottom rib.',
    'Phone: screen up, main camera over the window, top toward the arrow on the base.',
    'Pads under flat parts of the phone (camera bump hangs free); stops against its edges.',
  ].join('\r\n');
}

$('#h-custom').addEventListener('change', (e) => {
  const v = Math.round(Number(e.target.value));
  if (!(v >= 80 && v <= 260)) { e.target.value = params.cameraHeight; return; }
  params.cameraHeight = v;
  rebuild();
});
$('#fit').addEventListener('input', (e) => {
  params.fit = Number(e.target.value);
  $('#fit-val').textContent = `${params.fit.toFixed(2)} mm`;
});
$('#fit').addEventListener('change', rebuild);

document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => {
  view = b.dataset.view;
  document.querySelectorAll('[data-view]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  renderPreview();
}));

const props = { card: makeCard(params), phone: makePhone() };

function renderPreview() {
  if (!viewer) return;
  const d = derive(params);
  const ex = view === 'exploded';
  const byId = Object.fromEntries(built.map((p) => [p.id, p]));
  const colStanding = makeColumnStanding(params);
  const plateZ = d.plateBottom + (ex ? 60 : 0);
  const plateTop = plateZ + params.plateT;
  const objs = [];
  const black = [0.16, 0.17, 0.19], grey = [0.55, 0.58, 0.63], blue = [0.24, 0.45, 0.9];
  objs.push({ mesh: byId.base.mesh, color: black });
  for (const [x, y] of d.colPos) objs.push({ mesh: colStanding, color: grey, matrix: translation(x, y, params.baseT - params.sockDepth + (ex ? 25 : 0)) });
  objs.push({ mesh: byId.top_plate.mesh, color: [0.82, 0.84, 0.88], matrix: translation(0, 0, plateZ) });
  const cardZ = params.baseT + params.pedH + (ex ? 12 : 0);
  objs.push({ mesh: props.card, color: [0.98, 0.78, 0.2], matrix: translation(-params.cardGap, -params.cardGap, cardZ) });
  // Pads and stops are printed peg-up; flip them (180 degrees about X) so the pegs go into the board.
  const flip = (x, y, z) => [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, x, y, z, 1];
  const padZ = plateTop + params.padH + (ex ? 25 : 0);
  for (const [x, y] of [[-40, -10], [-40, -80], [0, -80], [0, -40]]) objs.push({ mesh: byId.phone_pad.mesh, color: blue, matrix: flip(x, y, padZ) });
  const stopZ = plateTop + params.stopH + (ex ? 25 : 0);
  for (const [x, y] of [[30, -30], [30, -70], [-20, 30]]) objs.push({ mesh: byId.phone_stop.mesh, color: blue, matrix: flip(x, y, stopZ) });
  objs.push({ mesh: props.phone, color: [0.1, 0.1, 0.12], alpha: 0.82, matrix: translation(-19, -60, plateTop + params.padH + (ex ? 70 : 0)) });
  viewer.target = [0, -10, (d.lensZ + (ex ? 70 : 0)) / 2];
  viewer.dist = 380 + d.lensZ * 1.6 + (ex ? 120 : 0);
  viewer.setObjects(objs);
}

// Developer helper (used to export the pre-built STL files through the local dev server).
window.exportStandSTLs = async (heights = [110, 150, 200]) => {
  const out = [];
  const save = async (name, buf) => {
    const r = await fetch(`/__save/${name}`, { method: 'POST', body: buf });
    out.push(`${name}: ${r.status} ${await r.text()}`);
  };
  const base = buildAll({ ...DEFAULTS });
  for (const p of base) if (p.id !== 'column') await save(p.file, toSTL(p.mesh));
  for (const h of heights) {
    const parts = buildAll({ ...DEFAULTS, cameraHeight: h });
    const col = parts.find((p) => p.id === 'column');
    await save(col.file, toSTL(col.mesh));
  }
  return out;
};
window.checkStand = () => buildAll(params).map((p) => ({ part: p.file, ...p.check }));
window.__checkMesh = checkMesh;

rebuild();
