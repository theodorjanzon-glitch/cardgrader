// Small numeric helpers shared by the analysis code (no DOM access - safe inside a Web Worker).

export const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export function sortedCopy(arr) {
  const s = Float64Array.from(arr);
  s.sort();
  return s;
}

export function quantileSorted(s, q) {
  const n = s.length;
  if (!n) return NaN;
  const pos = (n - 1) * clamp(q, 0, 1);
  const i = Math.floor(pos);
  const f = pos - i;
  return i + 1 < n ? s[i] + (s[i + 1] - s[i]) * f : s[i];
}

export const quantile = (arr, q) => quantileSorted(sortedCopy(arr), q);
export const median = (arr) => quantile(arr, 0.5);

export function mean(arr) {
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i];
  return arr.length ? s / arr.length : NaN;
}

export function std(arr) {
  const m = mean(arr);
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += (arr[i] - m) ** 2;
  return arr.length > 1 ? Math.sqrt(s / (arr.length - 1)) : 0;
}

/** Median absolute deviation scaled to be a consistent estimator of the standard deviation. */
export function robustSigma(arr) {
  if (!arr.length) return 0;
  const m = median(arr);
  const dev = new Float64Array(arr.length);
  for (let i = 0; i < arr.length; i++) dev[i] = Math.abs(arr[i] - m);
  return 1.4826 * median(dev);
}

/** Piecewise-linear interpolation through [[x, y], ...] sorted by x. Clamps at both ends. */
export function interp(table, x) {
  if (x <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    if (x <= table[i][0]) {
      const [x0, y0] = table[i - 1];
      const [x1, y1] = table[i];
      return x1 === x0 ? y1 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return table[table.length - 1][1];
}

/** Deterministic PRNG (mulberry32) so repeated analyses give identical certainty numbers. */
export function rng32(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal generator (Marsaglia polar method) driven by a uniform RNG. */
export function gaussian(rand) {
  let spare = null;
  return () => {
    if (spare !== null) {
      const s = spare;
      spare = null;
      return s;
    }
    let u, v, s;
    do {
      u = rand() * 2 - 1;
      v = rand() * 2 - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const m = Math.sqrt((-2 * Math.log(s)) / s);
    spare = v * m;
    return u * m;
  };
}

export const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export function round(x, digits = 0) {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}
