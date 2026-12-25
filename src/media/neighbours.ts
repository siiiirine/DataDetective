import { seededRandom } from '@/core/random';

type Pause = (fraction: number) => Promise<void>;

/** The k nearest items by squared distance, found by comparing all pairs. Skips those that "skip" rules out. */
export async function nearest(vectors: Float32Array[], k: number, pause: Pause, against = vectors, skip: (i: number, j: number) => boolean = (i, j) => i === j) {
  const found: { index: number; distance: number }[][] = [];
  let since = performance.now();
  for (let i = 0; i < vectors.length; i++) {
    const a = vectors[i]!;
    const best: { index: number; distance: number }[] = [];
    let limit = Infinity;
    for (let j = 0; j < against.length; j++) {
      if (skip(i, j)) continue;
      const b = against[j]!;
      let d = 0;
      for (let c = 0; c < a.length && d < limit; c++) d += (a[c]! - b[c]!) ** 2;
      if (d >= limit) continue;
      let at = best.length;
      while (at > 0 && best[at - 1]!.distance > d) at--;
      best.splice(at, 0, { index: j, distance: d });
      if (best.length > k) best.pop();
      if (best.length === k) limit = best[k - 1]!.distance;
    }
    found.push(best);
    if (performance.now() - since > 60) {
      await pause(i / vectors.length);
      since = performance.now();
    }
  }
  return found;
}

/** Two directions of greatest variation, by repeated multiplication. */
export function principal(vectors: Float32Array[], dims = 2): Float64Array[] {
  const n = vectors.length;
  const width = vectors[0]?.length ?? 0;
  const mean = new Float64Array(width);
  for (const v of vectors) for (let c = 0; c < width; c++) mean[c]! += v[c]! / n;
  const random = seededRandom(5);
  const axes: Float64Array[] = [];
  const scores: Float64Array[] = [];
  for (let d = 0; d < dims; d++) {
    let axis = Float64Array.from({ length: width }, () => random() - 0.5);
    let score = new Float64Array(n);
    for (let round = 0; round < 30; round++) {
      score = Float64Array.from(vectors, (v) => {
        let s = 0;
        for (let c = 0; c < width; c++) s += (v[c]! - mean[c]!) * axis[c]!;
        return s;
      });
      const next = new Float64Array(width);
      vectors.forEach((v, i) => {
        for (let c = 0; c < width; c++) next[c]! += score[i]! * (v[c]! - mean[c]!);
      });
      for (const other of axes) {
        let s = 0;
        for (let c = 0; c < width; c++) s += next[c]! * other[c]!;
        for (let c = 0; c < width; c++) next[c]! -= s * other[c]!;
      }
      const size = Math.hypot(...next) || 1;
      axis = next.map((v) => v / size);
    }
    axes.push(axis);
    scores.push(score);
  }
  return scores;
}

/**
 * Exact t-SNE (van der Maaten and Hinton, 2008) in two dimensions, started from the principal components so that the
 * same data always gives the same map. Cost grows with the square of the number of items: keep it below about 1,500.
 */
export async function tsne(vectors: Float32Array[], pause: Pause, { perplexity = 30, rounds = 350 } = {}): Promise<[number, number][]> {
  const n = vectors.length;
  if (n < 4) return vectors.map((_, i) => [i, 0]);
  const target = Math.log(Math.min(perplexity, (n - 1) / 3));
  const P = new Float32Array(n * n);
  const d = new Float64Array(n);
  let since = performance.now();
  for (let i = 0; i < n; i++) {
    const a = vectors[i]!;
    let least = Infinity;
    for (let j = 0; j < n; j++) {
      let s = 0;
      const b = vectors[j]!;
      for (let c = 0; c < a.length; c++) s += (a[c]! - b[c]!) ** 2;
      d[j] = s;
      if (j !== i && s < least) least = s;
    }
    let [beta, low, high] = [1, 0, Infinity];
    for (let round = 0; round < 60; round++) {
      let [sum, weighted] = [0, 0];
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const p = Math.exp(-beta * (d[j]! - least));
        sum += p;
        weighted += p * (d[j]! - least);
      }
      const entropy = Math.log(sum) + (beta * weighted) / sum;
      if (Math.abs(entropy - target) < 1e-4) break;
      if (entropy > target) [low, beta] = [beta, high === Infinity ? beta * 2 : (beta + high) / 2];
      else [high, beta] = [beta, (beta + low) / 2];
    }
    let sum = 0;
    for (let j = 0; j < n; j++) if (j !== i) sum += P[i * n + j] = Math.exp(-beta * (d[j]! - least));
    for (let j = 0; j < n; j++) P[i * n + j]! /= sum;
    if (performance.now() - since > 60) {
      await pause((0.2 * i) / n);
      since = performance.now();
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) P[i * n + j] = P[j * n + i] = Math.max((P[i * n + j]! + P[j * n + i]!) / (2 * n), 1e-12);
  }
  const start = principal(vectors);
  const scale = Math.sqrt(start[0]!.reduce((s, v) => s + v * v, 0) / n) || 1;
  const y = Float64Array.from({ length: 2 * n }, (_, i) => (1e-2 * start[i % 2]![i >> 1]!) / scale);
  const speed = new Float64Array(2 * n);
  const gain = new Float64Array(2 * n).fill(1);
  const force = new Float64Array(2 * n);
  const Q = new Float32Array(n * n);
  const rate = Math.max(50, n / 6);
  for (let round = 0; round < rounds; round++) {
    const stress = round < 100 ? 12 : 1;
    let total = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const q = 1 / (1 + (y[2 * i]! - y[2 * j]!) ** 2 + (y[2 * i + 1]! - y[2 * j + 1]!) ** 2);
        Q[i * n + j] = q;
        total += 2 * q;
      }
    }
    force.fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const q = Q[i * n + j]!;
        const pull = (stress * P[i * n + j]! - q / total) * q;
        const dx = pull * (y[2 * i]! - y[2 * j]!);
        const dy = pull * (y[2 * i + 1]! - y[2 * j + 1]!);
        force[2 * i]! += dx;
        force[2 * i + 1]! += dy;
        force[2 * j]! -= dx;
        force[2 * j + 1]! -= dy;
      }
    }
    const momentum = round < 100 ? 0.5 : 0.8;
    for (let c = 0; c < 2 * n; c++) {
      gain[c] = Math.max(0.01, Math.sign(force[c]!) === Math.sign(speed[c]!) ? gain[c]! * 0.8 : gain[c]! + 0.2);
      speed[c] = momentum * speed[c]! - rate * gain[c]! * 4 * force[c]!;
      y[c]! += speed[c]!;
    }
    if (performance.now() - since > 60) {
      await pause(0.2 + (0.8 * round) / rounds);
      since = performance.now();
    }
  }
  return Array.from({ length: n }, (_, i) => [y[2 * i]!, y[2 * i + 1]!]);
}
