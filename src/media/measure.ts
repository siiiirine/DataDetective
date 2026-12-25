/** Measurements of single items. Pure functions, so they can be tested without a browser. */

const unit = (v: Float32Array, weight = 1) => {
  let sum = 0;
  for (const x of v) sum += x * x;
  const scale = sum > 1e-12 ? weight / Math.sqrt(sum) : 0;
  return v.map((x) => x * scale);
};
const joined = (parts: Float32Array[]) => {
  const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
};

export const imageMeasures = ['brightness', 'contrast', 'saturation', 'sharpness'] as const;

/** From the pixels of an image reduced to at most 256 pixels a side. */
export function measureImage(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number) {
  const n = width * height;
  const luma = new Float32Array(n);
  // Plain variables: this loop runs for every pixel of every image.
  let red = 0;
  let red2 = 0;
  let green = 0;
  let green2 = 0;
  let blue = 0;
  let blue2 = 0;
  let saturation = 0;
  let coloured = 0;
  let transparent = 0;
  let total = 0;
  let squares = 0;
  for (let i = 0; i < n; i++) {
    const r = rgba[4 * i]! / 255;
    const g = rgba[4 * i + 1]! / 255;
    const b = rgba[4 * i + 2]! / 255;
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    luma[i] = y;
    total += y;
    squares += y * y;
    red += r;
    red2 += r * r;
    green += g;
    green2 += g * g;
    blue += b;
    blue2 += b * b;
    const high = Math.max(r, g, b);
    const spread = high - Math.min(r, g, b);
    if (high > 0) saturation += spread / high;
    // Compression alone moves the channels of a grey photograph apart a little.
    if (spread > 0.06) coloured++;
    if (rgba[4 * i + 3]! < 250) transparent++;
  }
  const mean = total / n;

  // Sharpness: variance of the Laplacian, relative to nothing but the 0 to 255 scale, as in common practice.
  let lap = 0;
  let lap2 = 0;
  let inner = 0;
  const hog = new Float32Array(4 * 4 * 8);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const v = 255 * (luma[i - 1]! + luma[i + 1]! + luma[i - width]! + luma[i + width]! - 4 * luma[i]!);
      lap += v;
      lap2 += v * v;
      inner++;
      const dx = luma[i + 1]! - luma[i - 1]!;
      const dy = luma[i + width]! - luma[i - width]!;
      const size = Math.sqrt(dx * dx + dy * dy);
      if (size > 0.02) {
        // Direction without sign: a dark shape on light ground resembles its inverse.
        const turn = ((Math.atan2(dy, dx) + Math.PI) / Math.PI) % 1;
        const cell = Math.floor((4 * y) / height) * 4 + Math.floor((4 * x) / width);
        hog[cell * 8 + (Math.floor(turn * 8) % 8)]! += size;
      }
    }
  }
  /** Averages over size × size cells, of every step-th value from the given offset. */
  const grid = (size: number, values: ArrayLike<number>, step = 1, offset = 0) => {
    const cells = new Float32Array(size * size);
    for (let cy = 0; cy < size; cy++) {
      for (let cx = 0; cx < size; cx++) {
        const [x0, x1] = [Math.floor((cx * width) / size), Math.max(Math.floor((cx * width) / size) + 1, Math.floor(((cx + 1) * width) / size))];
        const [y0, y1] = [Math.floor((cy * height) / size), Math.max(Math.floor((cy * height) / size) + 1, Math.floor(((cy + 1) * height) / size))];
        let sum = 0;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += values[(y * width + x) * step + offset]!;
        cells[cy * size + cx] = sum / ((x1 - x0) * (y1 - y0));
      }
    }
    return cells;
  };
  const colour = joined([0, 1, 2].map((c) => grid(4, rgba, 4, c).map((v) => v / 255)));
  const shape = grid(8, luma).map((v) => v - mean);
  return {
    values: [mean, Math.sqrt(Math.max(0, squares / n - mean * mean)), saturation / n, inner ? lap2 / inner - (lap / inner) ** 2 : 0],
    grey: coloured / n < 0.005,
    transparent: transparent / n > 0.001,
    descriptor: joined([unit(hog.map(Math.sqrt)), unit(shape, 0.8), unit(colour, 0.7)]),
    tiny: Uint8Array.from(grid(16, luma), (v) => Math.round(255 * v)),
    sums: [n, red, red2, n, green, green2, n, blue, blue2],
  };
}

export const signalMeasures = ['average', 'spread', 'lowest', 'highest', 'missing share', 'flat share', 'padding', 'roughness', 'main period'] as const;

/** Strength of the lags of a series, up to half its length. Longer series are thinned first. */
export function mainPeriod(x: Float32Array): number | null {
  const step = Math.max(1, Math.floor(x.length / 1024));
  const n = Math.floor(x.length / step);
  if (n < 12) return null;
  const v = new Float64Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) mean += (v[i] = Number.isFinite(x[i * step]!) ? x[i * step]! : 0) / n;
  let power = 0;
  for (let i = 0; i < n; i++) power += (v[i]! -= mean) ** 2;
  if (power < 1e-12) return null;
  const r: number[] = [1];
  for (let lag = 1; lag <= n / 2; lag++) {
    let sum = 0;
    for (let i = lag; i < n; i++) sum += v[i]! * v[i - lag]!;
    r.push((sum / power) * (n / (n - lag)));
  }
  // The first peak that is nearly as high as the highest, after the series has first turned against itself.
  let from = r.findIndex((value) => value < 0);
  if (from < 0) return null;
  let best = 0;
  for (let lag = from; lag < r.length - 1; lag++) best = Math.max(best, r[lag]!);
  if (best < 0.3) return null;
  for (; from < r.length - 1; from++) if (r[from]! >= 0.85 * best && r[from]! >= r[from - 1]! && r[from]! >= r[from + 1]!) return from * step;
  return null;
}

export function measureSignal(channels: Float32Array[], hasRate: number | null) {
  const length = channels[0]?.length ?? 0;
  let [count, sum, squares, low, high, flat, steps, travel] = [0, 0, 0, Infinity, -Infinity, 0, 0, 0];
  const sums: number[] = [];
  for (const x of channels) {
    let [n, s, q] = [0, 0, 0];
    for (let i = 0; i < x.length; i++) {
      const v = x[i]!;
      if (!Number.isFinite(v)) continue;
      n++;
      s += v;
      q += v * v;
      if (v < low) low = v;
      if (v > high) high = v;
      const before = i ? x[i - 1]! : NaN;
      if (Number.isFinite(before)) {
        steps++;
        travel += Math.abs(v - before);
        if (v === before) flat++;
      }
    }
    sums.push(n, s, q);
    count += n;
    sum += s;
    squares += q;
  }
  let padding = 0;
  while (padding < length && channels.every((x) => x[length - 1 - padding] === 0)) padding++;
  const mean = count ? sum / count : NaN;
  const spread = count ? Math.sqrt(Math.max(0, squares / count - mean * mean)) : NaN;
  const period = channels[0] ? mainPeriod(channels[0]) : null;
  const all = length * channels.length;
  const given = (v: number) => (Number.isFinite(v) ? v : null);
  return {
    values: [given(mean), given(spread), given(low), given(high), all ? 1 - count / all : null, steps ? flat / steps : null, padding, spread > 0 && steps ? travel / steps / spread : null, period === null ? null : hasRate ? period / hasRate : period],
    descriptor: describeSignal(channels),
    sums,
  };
}

const waves = new Map<number, { cos: Float64Array; sin: Float64Array }>();
function waveOf(m: number) {
  let wave = waves.get(m);
  if (!wave) {
    wave = { cos: Float64Array.from({ length: m }, (_, i) => Math.cos((2 * Math.PI * i) / m)), sin: Float64Array.from({ length: m }, (_, i) => Math.sin((2 * Math.PI * i) / m)) };
    waves.set(m, wave);
  }
  return wave;
}

/** Shape over time, spectrum by bands, and level, for the first four channels. */
function describeSignal(channels: Float32Array[]): Float32Array {
  const parts: Float32Array[] = [];
  for (let c = 0; c < 4; c++) {
    const x = channels[c];
    const [shape, bands, level] = [new Float32Array(32), new Float32Array(16), new Float32Array(3)];
    if (x?.length) {
      const pick = (i: number) => (Number.isFinite(x[i]!) ? x[i]! : 0);
      const m = Math.min(256, x.length);
      const v = Float64Array.from({ length: m }, (_, i) => pick(Math.floor((i * x.length) / m)));
      const mean = v.reduce((a, b) => a + b, 0) / m;
      const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / m);
      for (let i = 0; i < 32; i++) {
        const [from, to] = [Math.floor((i * m) / 32), Math.max(Math.floor((i * m) / 32) + 1, Math.floor(((i + 1) * m) / 32))];
        let sum = 0;
        for (let k = from; k < Math.min(to, m); k++) sum += v[k]! - mean;
        shape[i] = sum / (to - from);
      }
      // Bands of equal width on a logarithmic frequency scale.
      const most = Math.floor(m / 2);
      const wave = waveOf(m);
      for (let k = 1; k <= most; k++) {
        let [re, im] = [0, 0];
        for (let i = 0; i < m; i++) {
          const turn = (k * i) % m;
          re += (v[i]! - mean) * wave.cos[turn]!;
          im += (v[i]! - mean) * wave.sin[turn]!;
        }
        bands[Math.min(15, Math.floor((16 * Math.log(k)) / Math.log(most + 1)))]! += (re * re + im * im) / m;
      }
      level.set([Math.sign(mean) * Math.log1p(Math.abs(mean)), Math.log1p(sd), 1]);
    }
    parts.push(unit(shape, 0.7), unit(bands.map(Math.sqrt), 1), unit(level, 0.5));
  }
  return joined(parts);
}

/** Lowest and highest value per slot, so that a short preview still shows every peak. */
export function signalPreview(channels: Float32Array[]): Uint8Array<ArrayBuffer> {
  const shown = channels.slice(0, 8);
  const length = shown[0]?.length ?? 0;
  const slots = Math.min(length, 300);
  const out = new Float32Array(2 + shown.length * slots * 2);
  out[0] = shown.length;
  out[1] = slots;
  shown.forEach((x, c) => {
    for (let s = 0; s < slots; s++) {
      let [low, high] = [NaN, NaN];
      for (let i = Math.floor((s * length) / slots); i < Math.floor(((s + 1) * length) / slots); i++) {
        const v = x[i]!;
        if (!Number.isFinite(v)) continue;
        if (!(low <= v)) low = v;
        if (!(high >= v)) high = v;
      }
      out[2 + 2 * (c * slots + s)] = low;
      out[3 + 2 * (c * slots + s)] = high;
    }
  });
  return new Uint8Array(out.buffer);
}

export const textMeasures = ['characters', 'words', 'sentences', 'distinct share', 'word length', 'capitals share', 'symbols share'] as const;
export const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu) ?? [];

export function measureText(text: string) {
  const words = wordsOf(text);
  const characters = [...text].length;
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const descriptor = new Float32Array(256);
  for (const word of words) {
    let hash = 2166136261;
    for (let i = 0; i < word.length; i++) hash = Math.imul(hash ^ word.charCodeAt(i), 16777619);
    // The sign makes words that share a slot cancel rather than add up.
    descriptor[(hash >>> 1) & 255]! += hash & 1 ? 1 : -1;
  }
  return {
    values: [
      characters,
      words.length,
      words.length ? Math.max(1, text.match(/[.!?…。！？]+(?=\s|$)/gu)?.length ?? 0) : 0,
      words.length ? new Set(words).size / words.length : null,
      words.length ? words.reduce((n, w) => n + w.length, 0) / words.length : null,
      letters ? (text.match(/\p{Lu}/gu)?.length ?? 0) / letters : null,
      characters ? (text.match(/[^\p{L}\p{N}\s]/gu)?.length ?? 0) / characters : null,
    ],
    descriptor: unit(descriptor.map((v) => Math.sign(v) * Math.log1p(Math.abs(v)))),
    sums: [],
  };
}
