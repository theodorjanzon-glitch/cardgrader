// Promise-based wrapper around the analysis worker, with a main-thread fallback for browsers
// that cannot run module workers.

let worker = null;
let workerBroken = false;
let seq = 0;
const pending = new Map();

function getWorker() {
  if (workerBroken) return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const { id, type } = e.data;
      const p = pending.get(id);
      if (!p) return;
      if (type === 'progress') p.onProgress?.(e.data.stage, e.data.pct);
      else if (type === 'result') { pending.delete(id); p.resolve(e.data.result); }
      else if (type === 'error') { pending.delete(id); p.reject(new Error(e.data.error)); }
    };
    worker.onerror = (e) => {
      // Module workers unsupported or failed to load: fall back for everything pending.
      workerBroken = true;
      worker = null;
      for (const [id, p] of pending) { pending.delete(id); p.fallback(); }
      e.preventDefault?.();
    };
  } catch {
    workerBroken = true;
    worker = null;
  }
  return worker;
}

async function runOnMainThread(imageData, options, onProgress) {
  const { analyzeSide } = await import('./core/analyze.js');
  await new Promise((r) => setTimeout(r, 30));
  return analyzeSide({ width: imageData.width, height: imageData.height, data: imageData.data }, options, onProgress);
}

/** imageData: ImageData (its buffer is transferred to the worker). */
export function analyzeImage(imageData, options = {}, onProgress) {
  const w = getWorker();
  if (!w) return runOnMainThread(imageData, options, onProgress);
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const copy = new Uint8ClampedArray(imageData.data); // keep the caller's ImageData usable for the fallback
    pending.set(id, {
      resolve, reject, onProgress,
      fallback: () => runOnMainThread(imageData, options, onProgress).then(resolve, reject),
    });
    w.postMessage({ id, image: { width: imageData.width, height: imageData.height, buffer: copy.buffer }, options }, [copy.buffer]);
  });
}
