// App controller: screens, capture flow, review/adjust, checklist, results and history.

import { Camera, liveAnalyze, guideBox, contentRect, imageDataFromBlob } from './camera.js';
import { analyzeImage } from './analyzer.js';
import { gradeCard } from './core/grading.js';
import { ratioOf, fmtRatio } from './core/centering.js';
import { CHECKLIST } from './core/psa.js';
import { cardFrame } from './core/rectify.js';
import { loadSettings, saveSettings, loadHistory, saveHistoryEntry, updateHistoryEntry, deleteHistoryEntry } from './store.js';
import { rectCanvas, drawCardView, widthsOf, innerLines, thumbnail, gradeColor, SIDE_KEYS } from './render.js';
import { renderResults, renderAbout, renderHistory, esc } from './results.js';

const $ = (s) => document.querySelector(s);
const settings = loadSettings();
let session = newSession();
let uploadMode = false;

function newSession() {
  return { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), front: null, back: null, checklist: null, overrides: { front: {}, back: {} }, result: null, name: '', saved: false };
}

// ---------------------------------------------------------------- routing
const SCREENS = ['home', 'capture', 'review', 'checklist', 'results', 'history', 'about'];
function parseHash() {
  const h = decodeURIComponent(location.hash.slice(1)) || 'home';
  const [screen, side] = h.split('-');
  return { screen: SCREENS.includes(screen) ? screen : 'home', side: side === 'back' ? 'back' : 'front' };
}
function go(screen, side) { location.hash = side ? `${screen}-${side}` : screen; }

function route() {
  let { screen, side } = parseHash();
  if (screen === 'review' && !session[side]) screen = 'home';
  if ((screen === 'results' || screen === 'checklist') && !session.front && !session.back) screen = 'home';
  for (const el of document.querySelectorAll('[data-screen]')) el.hidden = el.dataset.screen !== screen;
  if (screen === 'capture') enterCapture(side); else leaveCapture();
  if (screen === 'home') enterHome();
  if (screen === 'review') enterReview(side);
  if (screen === 'checklist') enterChecklist();
  if (screen === 'results') enterResults();
  if (screen === 'history') enterHistory();
  if (screen === 'about') renderAbout($('#about-body'));
  if (screen !== 'capture') window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));

// ---------------------------------------------------------------- busy overlay
function busy(on, text = 'Analysing…', pct = 0) {
  $('#busy').hidden = !on;
  $('#busy-text').textContent = text;
  $('#busy-bar').style.width = `${Math.round(pct * 100)}%`;
}

// ---------------------------------------------------------------- home
function enterHome() {
  const h = loadHistory().slice(0, 3);
  $('#home-history').hidden = !h.length;
  $('#home-history-list').innerHTML = h.map((e) => `
    <div class="hist-item">${e.thumb ? `<img src="${esc(e.thumb)}" alt="">` : '<img alt="">'}
      <div><strong>${esc(e.name || 'Unnamed card')}</strong><br><small>${esc(new Date(e.date).toLocaleDateString())}</small></div>
      <div class="hist-grade" style="color:${gradeColor(e.grade)}">${e.grade}<small class="muted">${e.certainty}/100</small></div></div>`).join('');
}

$('#btn-start').addEventListener('click', () => { session = newSession(); uploadMode = false; go('capture', 'front'); });
$('#btn-upload').addEventListener('click', () => { session = newSession(); uploadMode = true; $('#file-front').value = ''; $('#file-front').click(); });
$('#file-front').addEventListener('change', (e) => handleFile(e.target.files[0], 'front'));
$('#file-back').addEventListener('change', (e) => handleFile(e.target.files[0], 'back'));
$('#file-gallery').addEventListener('change', (e) => handleFile(e.target.files[0], parseHash().side));

async function handleFile(file, side) {
  if (!file) return;
  busy(true, 'Loading photo…', 0.02);
  try {
    const img = await imageDataFromBlob(file, 4000);
    await analyzeAndReview(img, side, null);
  } catch (err) {
    busy(false);
    showError(`Could not read that photo: ${err.message || err}`);
  }
}

function showError(msg) {
  const { screen } = parseHash();
  if (screen === 'capture') { setMsg(msg); return; }
  alertBox(msg);
}

function alertBox(msg) {
  // Non-blocking inline alert at the top of the visible page.
  const page = document.querySelector('[data-screen]:not([hidden]) .page');
  if (!page) return;
  page.querySelector('.inline-alert')?.remove();
  const box = document.createElement('div');
  box.className = 'card-box inline-alert';
  box.style.borderColor = 'var(--bad)';
  box.innerHTML = `<strong>Couldn't analyse the photo</strong><p style="margin:6px 0 0">${esc(msg)}</p>`;
  page.prepend(box);
  window.scrollTo(0, 0);
}

async function analyzeAndReview(img, side, expectBox) {
  busy(true, 'Analysing…', 0.03);
  let res;
  try {
    res = await analyzeImage(img, { side, expectBox }, (stage, p) => busy(true, stage + '…', p));
  } catch (err) {
    busy(false);
    showError(String(err.message || err));
    return false;
  }
  busy(false);
  if (!res.ok) { showError(res.message); return false; }
  res.canvas = rectCanvas(res.rect);
  session[side] = res;
  session.overrides[side] = {};
  session.result = null;
  session.saved = false;
  go('review', side);
  return true;
}

// ---------------------------------------------------------------- capture
const cam = new Camera($('#video'));
const overlay = $('#overlay');
const smallCtx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
const cropCtx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
const live = { running: false, last: null, quads: [], stableSince: 0, autoStart: 0, busy: false, countdown: null, lastTick: 0 };

function setMsg(t) { const m = $('#cam-msg'); m.textContent = t || ''; m.hidden = !t; }

async function enterCapture(side) {
  $('#cap-side').textContent = side === 'front' ? 'Front of the card' : 'Back of the card';
  $('#cap-step').textContent = side === 'front' ? 'Step 1 of 2' : 'Step 2 of 2 · flip the card like a book page';
  $('#cam-sheet').hidden = true;
  if (!cam.active) {
    setMsg('Starting camera…');
    try {
      await cam.start(settings.deviceId);
    } catch (err) {
      setMsg(cameraErrorText(err));
      return;
    }
    if (parseHash().screen !== 'capture') { cam.stop(); return; }
    await setupCameraControls();
  }
  setMsg('');
  startLive();
}

function leaveCapture() {
  live.running = false;
  cancelCountdown();
  if (cam.active) cam.stop();
}

function cameraErrorText(err) {
  if (err.name === 'NotAllowedError') return 'Camera permission was denied. Allow camera access in the browser settings, or tap "Photo" to use a picture.';
  if (err.name === 'NotFoundError') return 'No camera found. Tap "Photo" to use a picture instead.';
  if (err.name === 'NotReadableError') return 'The camera is busy in another app. Close it and try again.';
  return err.message || String(err);
}

async function setupCameraControls() {
  const sel = $('#set-camera');
  const cams = await cam.listCameras();
  const current = cam.deviceId;
  sel.innerHTML = cams.map((c, i) => `<option value="${esc(c.deviceId)}"${c.deviceId === current ? ' selected' : ''}>${esc(c.label || `Camera ${i + 1}`)}</option>`).join('');
  $('#btn-torch').hidden = !cam.hasTorch;
  $('#btn-torch').classList.toggle('on', cam.torch);
  const z = cam.zoomRange;
  $('#zoom-field').hidden = !z;
  if (z) {
    const zr = $('#set-zoom');
    zr.min = z.min; zr.max = Math.min(z.max, 6); zr.step = z.step || 0.1;
    zr.value = Math.min(Math.max(settings.zoom || 1, z.min), Math.min(z.max, 6));
    $('#zoom-val').textContent = `${Number(zr.value).toFixed(1)}×`;
    if (Number(zr.value) !== 1) cam.setZoom(Number(zr.value));
  }
  $('#fullres-field').hidden = !cam.imageCapture;
  $('#set-auto').checked = settings.autoCapture;
  $('#set-timer').value = String(settings.timer);
  $('#set-fullres').checked = settings.fullRes;
  const v = cam.video;
  $('#cam-info').textContent = `${cam.label || 'Camera'} · ${v.videoWidth}×${v.videoHeight}`;
}

$('#cap-back').addEventListener('click', () => {
  if (parseHash().side === 'back' && session.front) go('review', 'front'); else go('home');
});
$('#cap-settings').addEventListener('click', () => { $('#cam-sheet').hidden = !$('#cam-sheet').hidden; });
$('#sheet-close').addEventListener('click', () => { $('#cam-sheet').hidden = true; });
$('#set-camera').addEventListener('change', async (e) => {
  settings.deviceId = e.target.value;
  saveSettings(settings);
  live.running = false;
  try { await cam.start(settings.deviceId); await setupCameraControls(); startLive(); } catch (err) { setMsg(cameraErrorText(err)); }
});
$('#set-zoom').addEventListener('input', (e) => {
  const v = Number(e.target.value);
  $('#zoom-val').textContent = `${v.toFixed(1)}×`;
  settings.zoom = v; saveSettings(settings);
  cam.setZoom(v);
});
$('#set-auto').addEventListener('change', (e) => { settings.autoCapture = e.target.checked; saveSettings(settings); });
$('#set-timer').addEventListener('change', (e) => { settings.timer = Number(e.target.value); saveSettings(settings); });
$('#set-fullres').addEventListener('change', (e) => { settings.fullRes = e.target.checked; saveSettings(settings); });
$('#btn-torch').addEventListener('click', async () => {
  await cam.setTorch(!cam.torch);
  $('#btn-torch').classList.toggle('on', cam.torch);
});
$('#shutter').addEventListener('click', () => {
  if (live.busy) return;
  if (live.countdown) { cancelCountdown(); return; }
  if (settings.timer > 0) startCountdown(settings.timer); else capture();
});

function startLive() {
  live.running = true;
  live.quads = [];
  live.stableSince = 0;
  live.autoStart = 0;
  requestAnimationFrame(liveTick);
}

function liveTick(t) {
  if (!live.running) return;
  if (t - live.lastTick > 140 && !live.busy && cam.video.readyState >= 2 && cam.video.videoWidth) {
    live.lastTick = t;
    const g = guideBox(cam.video.videoWidth, cam.video.videoHeight);
    let res = null;
    try { res = liveAnalyze(cam.video, smallCtx, cropCtx, g); } catch (err) { console.warn(err); }
    live.last = res;
    const st = liveStatus(res, t);
    updateHud(st);
    drawOverlay(res, g, st);
    autoCapture(st, t);
  }
  requestAnimationFrame(liveTick);
}

function liveStatus(res, t) {
  const st = { card: 'bad', focus: 'none', glare: 'none', steady: 'none', ready: false, msg: '' };
  if (!res || !res.quad) {
    live.quads = [];
    live.stableSince = 0;
    st.msg = 'Place the card inside the frame on a dark background';
    return st;
  }
  st.card = res.inFrame ? 'good' : 'warn';
  if (res.rise != null) st.focus = res.rise < 3.6 ? 'good' : res.rise < 5.5 ? 'warn' : 'bad';
  st.glare = res.glare < 0.002 ? 'good' : res.glare < 0.012 ? 'warn' : 'bad';
  // Steadiness: corner movement between consecutive frames (fraction of the frame).
  const prev = live.quads[live.quads.length - 1];
  let move = 1;
  if (prev) move = Math.max(...res.quad.map((p, i) => Math.hypot(p[0] - prev[i][0], p[1] - prev[i][1])));
  live.quads.push(res.quad);
  if (live.quads.length > 8) live.quads.shift();
  if (move < 0.004) { if (!live.stableSince) live.stableSince = t; } else live.stableSince = 0;
  const steadyMs = live.stableSince ? t - live.stableSince : 0;
  st.steady = steadyMs > 600 ? 'good' : move < 0.01 ? 'warn' : 'bad';
  if (!res.inFrame) st.msg = 'Move the camera so the whole card is visible';
  else if (st.glare === 'bad') st.msg = 'Glare on the card — move the light to the side';
  else if (st.focus === 'bad') st.msg = 'Out of focus — raise the phone or tap to refocus';
  else if (st.steady !== 'good') st.msg = 'Hold still…';
  else st.msg = settings.autoCapture ? 'Looks good — capturing…' : 'Looks good — tap the shutter';
  st.ready = st.card === 'good' && st.steady === 'good' && st.glare !== 'bad' && st.focus !== 'bad';
  return st;
}

function updateHud(st) {
  const set = (id, s) => { $(id).className = 'chip ' + (s === 'none' ? '' : s); };
  set('#chip-card', st.card); set('#chip-focus', st.focus); set('#chip-glare', st.glare); set('#chip-steady', st.steady);
  if (!live.countdown && !live.busy) setMsg(st.msg);
}

function drawOverlay(res, g, st) {
  const v = cam.video;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.round(overlay.clientWidth * dpr), H = Math.round(overlay.clientHeight * dpr);
  if (overlay.width !== W || overlay.height !== H) { overlay.width = W; overlay.height = H; }
  const ctx = overlay.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  const cr = contentRect(overlay, v.videoWidth, v.videoHeight);
  const X = (fx) => (cr.x + fx * cr.w) * dpr, Y = (fy) => (cr.y + fy * cr.h) * dpr;
  // Dim everything outside the guide.
  const gx = X(g.x0), gy = Y(g.y0), gw = X(g.x1) - gx, gh = Y(g.y1) - gy, rr = gw * 0.05;
  const guidePath = new Path2D();
  guidePath.moveTo(gx + rr, gy);
  guidePath.arcTo(gx, gy, gx, gy + rr, rr); guidePath.arcTo(gx, gy + gh, gx + rr, gy + gh, rr);
  guidePath.arcTo(gx + gw, gy + gh, gx + gw, gy + gh - rr, rr); guidePath.arcTo(gx + gw, gy, gx + gw - rr, gy, rr);
  guidePath.closePath();
  const dim = new Path2D();
  dim.rect(0, 0, W, H);
  dim.addPath(guidePath);
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fill(dim, 'evenodd');
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 1.5 * dpr;
  ctx.setLineDash([8 * dpr, 6 * dpr]);
  ctx.stroke(guidePath);
  ctx.setLineDash([]);
  if (res && res.quad) {
    ctx.strokeStyle = st.ready ? '#3ddc84' : '#ffb020';
    ctx.lineWidth = 3 * dpr;
    ctx.beginPath();
    res.quad.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
    ctx.closePath();
    ctx.stroke();
  }
}

function autoCapture(st, t) {
  const ring = $('#auto-ring');
  const C = 251.3;
  if (!settings.autoCapture || !st.ready || live.countdown || live.busy) {
    live.autoStart = 0;
    ring.style.strokeDashoffset = C;
    return;
  }
  if (!live.autoStart) live.autoStart = t;
  const p = Math.min(1, (t - live.autoStart) / 900);
  ring.style.strokeDashoffset = C * (1 - p);
  if (p >= 1) { live.autoStart = 0; ring.style.strokeDashoffset = C; capture(); }
}

function startCountdown(n) {
  const el = $('#countdown');
  let left = n;
  el.hidden = false;
  el.textContent = left;
  live.countdown = setInterval(() => {
    left--;
    if (left <= 0) { cancelCountdown(); capture(); } else el.textContent = left;
  }, 1000);
}

function cancelCountdown() {
  if (live.countdown) clearInterval(live.countdown);
  live.countdown = null;
  $('#countdown').hidden = true;
}

async function capture() {
  if (live.busy || !cam.active) return;
  live.busy = true;
  const side = parseHash().side;
  try {
    let img = null, expect = null;
    if (settings.fullRes && cam.imageCapture) {
      setMsg('Taking full-resolution photo…');
      try { img = await cam.takePhoto(); } catch (err) { console.warn('takePhoto failed', err); img = null; }
    }
    if (!img) {
      img = cam.grabFrame();
      expect = guideBox(img.width, img.height);
    }
    overlay.animate?.([{ background: 'rgba(255,255,255,0.7)' }, { background: 'transparent' }], { duration: 250 });
    await analyzeAndReview(img, side, expect);
  } finally {
    live.busy = false;
  }
}

// ---------------------------------------------------------------- review
const rv = { side: 'front', canvas: $('#rv-canvas'), drag: null, active: null, dpr: 1 };

function enterReview(side) {
  rv.side = side;
  $('#rv-title').textContent = side === 'front' ? 'Check the front' : 'Check the back';
  $('#rv-accept').textContent = side === 'front' ? (session.back ? 'Next: check the back' : 'Next: the back') : (session.checklistDone ? 'See the grade' : 'Continue');
  requestAnimationFrame(drawReview);
  renderReviewInfo();
}

function currentWidths() {
  return widthsOf(session[rv.side], session.overrides[rv.side]);
}

function drawReview() {
  const a = session[rv.side];
  if (!a) return;
  rv.dpr = Math.min(2, window.devicePixelRatio || 1);
  const c = rv.canvas;
  const cssW = $('#rv-wrap').clientWidth || 340;
  c.width = Math.round(cssW * rv.dpr);
  drawCardView(c, a, { widths: currentWidths(), dpr: rv.dpr, active: rv.active });
}

function renderReviewInfo() {
  const a = session[rv.side];
  if (!a) return;
  const w = currentWidths();
  const lr = w.left != null && w.right != null ? ratioOf(w.left, w.right) : null;
  const tb = w.top != null && w.bottom != null ? ratioOf(w.top, w.bottom) : null;
  const heavyLR = lr == null ? '' : w.left >= w.right ? ' (left wider)' : ' (right wider)';
  const heavyTB = tb == null ? '' : w.top >= w.bottom ? ' (top wider)' : ' (bottom wider)';
  $('#rv-stats').innerHTML = `
    <div class="stat"><b>${fmtRatio(lr)}</b><span>Left / right${heavyLR}</span></div>
    <div class="stat"><b>${fmtRatio(tb)}</b><span>Top / bottom${heavyTB}</span></div>
    <div class="stat"><b>${a.quality.score}</b><span>Photo quality /100</span></div>
    <div class="stat"><b>${a.srcPpm.toFixed(1)}</b><span>pixels per mm</span></div>`;
  const notes = [...a.quality.notes];
  for (const k of SIDE_KEYS) {
    const s = a.centering.sides[k];
    if (!s.ok && session.overrides[rv.side][k] == null) notes.push({ level: 'warn', text: `The inner edge of the ${k} border wasn't found reliably — drag the ${k} line onto it.` });
  }
  if (!notes.length) notes.push({ level: 'good', text: 'Sharp, well-lit photo. Check that the dashed lines sit on the inner edge of the border.' });
  $('#rv-notes').innerHTML = notes.map((n) => `<li class="${n.level}">${esc(n.text)}</li>`).join('');
}

function reviewPointer(e) {
  const a = session[rv.side];
  const rect = rv.canvas.getBoundingClientRect();
  const s = rect.width / a.rect.width; // css px per rect px
  return { x: (e.clientX - rect.left) / s, y: (e.clientY - rect.top) / s, s };
}

rv.canvas.addEventListener('pointerdown', (e) => {
  const a = session[rv.side];
  if (!a) return;
  const p = reviewPointer(e);
  const L = innerLines(a.rect, currentWidths());
  let best = null, bestD = 22 / p.s; // 22 css px hit radius
  for (const k of SIDE_KEYS) {
    if (L[k] == null) continue;
    const d = k === 'left' || k === 'right' ? Math.abs(p.x - L[k]) : Math.abs(p.y - L[k]);
    if (d < bestD) { bestD = d; best = k; }
  }
  if (!best) return;
  rv.drag = best;
  rv.active = best;
  try { rv.canvas.setPointerCapture(e.pointerId); } catch { /* pointer already released */ }
  e.preventDefault();
  drawReview();
});
rv.canvas.addEventListener('pointermove', (e) => {
  if (!rv.drag) return;
  const a = session[rv.side];
  const p = reviewPointer(e);
  const F = cardFrame(a.rect), ppm = a.rect.ppm;
  let mm;
  if (rv.drag === 'left') mm = (p.x - F.x0) / ppm;
  else if (rv.drag === 'right') mm = (F.x1 - p.x) / ppm;
  else if (rv.drag === 'top') mm = (p.y - F.y0) / ppm;
  else mm = (F.y1 - p.y) / ppm;
  session.overrides[rv.side][rv.drag] = Math.max(0.1, Math.min(15, mm));
  session.result = null;
  drawReview();
  renderReviewInfo();
});
const endDrag = () => { if (rv.drag) { rv.drag = null; rv.active = null; drawReview(); } };
rv.canvas.addEventListener('pointerup', endDrag);
rv.canvas.addEventListener('pointercancel', endDrag);
window.addEventListener('resize', () => { if (parseHash().screen === 'review') drawReview(); });

$('#rv-back').addEventListener('click', () => go('home'));
$('#rv-retake').addEventListener('click', () => {
  if (uploadMode) { const inp = $(rv.side === 'front' ? '#file-front' : '#file-back'); inp.value = ''; inp.click(); }
  else go('capture', rv.side);
});
$('#rv-reset').addEventListener('click', () => { session.overrides[rv.side] = {}; session.result = null; drawReview(); renderReviewInfo(); });
$('#rv-accept').addEventListener('click', () => {
  if (rv.side === 'front') {
    if (session.back) { go('review', 'back'); return; }
    if (uploadMode) { $('#file-back').value = ''; $('#file-back').click(); }
    else go('capture', 'back');
    return;
  }
  go(session.checklistDone ? 'results' : 'checklist');
});

// ---------------------------------------------------------------- checklist
function enterChecklist() {
  const ans = session.checklist || {};
  $('#ck-form').innerHTML = CHECKLIST.map((item) => `
    <fieldset class="q" style="border:0;margin:0;padding:14px 0">
      <legend><h3 style="margin:0">${esc(item.q)}</h3></legend>
      <p>${esc(item.hint)}</p>
      <div class="pills">${item.options.map(([v, label]) => `
        <label class="pill"><input type="radio" name="${item.id}" value="${v}"${ans[item.id] === v ? ' checked' : ''}><span>${esc(label)}</span></label>`).join('')}
      </div>
    </fieldset>`).join('');
}
$('#ck-back').addEventListener('click', () => history.back());
$('#ck-skip').addEventListener('click', () => { session.checklistDone = true; session.result = null; go('results'); });
$('#ck-done').addEventListener('click', () => {
  const fd = new FormData($('#ck-form'));
  const ans = {};
  for (const item of CHECKLIST) { const v = fd.get(item.id); if (v) ans[item.id] = v; }
  session.checklist = Object.keys(ans).length ? ans : null;
  session.checklistDone = true;
  session.result = null;
  go('results');
});

// ---------------------------------------------------------------- results
function computeResult() {
  if (!session.result) {
    session.result = gradeCard({ front: session.front, back: session.back, checklist: session.checklist, overrides: session.overrides });
  }
  return session.result;
}

function enterResults() {
  const result = computeResult();
  renderResults($('#results-page'), session, result, {
    home: () => go('home'),
    new: () => { session = newSession(); uploadMode = false; go('capture', 'front'); },
    checklist: () => go('checklist'),
    adjust: () => go('review', session.front ? 'front' : 'back'),
    save: (btn) => {
      const fr = session.front ? centeringSummary(session.front, session.overrides.front) : null;
      const ok = saveHistoryEntry({
        id: session.id, date: Date.now(), name: (session.name || '').trim(),
        grade: result.grade, certainty: result.certainty, p10: result.p10,
        dist: result.distribution.slice(0, 5).map((d) => [d.grade, Math.round(d.p * 100)]),
        subgrades: Object.fromEntries(Object.entries(result.subgrades).map(([k, v]) => [k, Math.round(v * 10) / 10])),
        centering: fr, thumb: session.front ? thumbnail(session.front) : session.back ? thumbnail(session.back) : null,
        actual: null,
      });
      session.saved = ok;
      btn.textContent = ok ? 'Saved ✓' : 'Storage full';
    },
  });
}

function centeringSummary(a, ov) {
  const w = widthsOf(a, ov);
  const lr = w.left != null && w.right != null ? fmtRatio(ratioOf(w.left, w.right)) : '–';
  const tb = w.top != null && w.bottom != null ? fmtRatio(ratioOf(w.top, w.bottom)) : '–';
  return `${lr} L/R · ${tb} T/B`;
}

// ---------------------------------------------------------------- history
function enterHistory() {
  renderHistory($('#hist-list'), $('#hist-stats'), loadHistory(), {
    actual: (id, v) => { updateHistoryEntry(id, { actual: v }); enterHistory(); },
    del: (id) => { deleteHistoryEntry(id); enterHistory(); },
  });
}

// ---------------------------------------------------------------- boot
document.addEventListener('visibilitychange', () => {
  if (document.hidden && cam.active) leaveCapture();
  else if (!document.hidden && parseHash().screen === 'capture') enterCapture(parseHash().side);
});
route();
