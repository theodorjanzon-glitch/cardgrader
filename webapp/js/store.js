// Settings and graded-card history in localStorage (stays on this device).

const SETTINGS_KEY = 'cardgrader.settings.v1';
const HISTORY_KEY = 'cardgrader.history.v1';

const DEFAULT_SETTINGS = { autoCapture: true, timer: 2, fullRes: false, deviceId: '', zoom: 1 };

function read(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadSettings() {
  return { ...DEFAULT_SETTINGS, ...read(SETTINGS_KEY, {}) };
}

export function saveSettings(s) {
  write(SETTINGS_KEY, s);
}

export function loadHistory() {
  const h = read(HISTORY_KEY, []);
  return Array.isArray(h) ? h : [];
}

export function saveHistoryEntry(entry) {
  const h = loadHistory().filter((e) => e.id !== entry.id);
  h.unshift(entry);
  while (h.length > 60) h.pop();
  // Thumbnails are the bulk of the data; drop old ones first if storage is full.
  for (let tries = 0; tries < 10; tries++) {
    if (write(HISTORY_KEY, h)) return true;
    const victim = [...h].reverse().find((e) => e.thumb);
    if (!victim) break;
    victim.thumb = null;
  }
  return false;
}

export function updateHistoryEntry(id, patch) {
  const h = loadHistory();
  const e = h.find((x) => x.id === id);
  if (!e) return;
  Object.assign(e, patch);
  write(HISTORY_KEY, h);
}

export function deleteHistoryEntry(id) {
  write(HISTORY_KEY, loadHistory().filter((e) => e.id !== id));
}
