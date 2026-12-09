// Web Worker: runs the heavy image analysis off the UI thread.
import { analyzeSide } from './core/analyze.js';

self.onmessage = (e) => {
  const { id, image, options } = e.data;
  try {
    const img = { width: image.width, height: image.height, data: new Uint8ClampedArray(image.buffer) };
    const res = analyzeSide(img, options, (stage, pct) => self.postMessage({ id, type: 'progress', stage, pct }));
    const transfer = res.ok ? [res.rect.data.buffer] : [];
    self.postMessage({ id, type: 'result', result: res }, transfer);
  } catch (err) {
    self.postMessage({ id, type: 'error', error: String((err && err.stack) || err) });
  }
};
