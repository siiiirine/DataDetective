import type { Finding } from '@/core/finding';
import { seededRandom } from '@/core/random';
import { quantile } from '@/stats/describe';
import { moments } from '@/stats/moments';
import { sampleRows, type Measure } from './variables';

const limits = { rows: 1500, columns: 8, smallest: 100 };
/** Rows compared with each row, and how much emptier its surroundings must be than theirs. Ordinary clouds stay below 2.8. */
const neighbours = 20;
const oddness = 3;

interface Points {
  names: string[];
  /** Standardised values, one row after the other. */
  z: Float64Array;
  raw: Float64Array[];
  n: number;
  d: number;
}

/** Looks at all number columns together for separate groups, and for rows that are only unusual as a combination. */
export function findStructure(measures: Measure[], total: number, seed: number, version: string, base: { sampledWithSeed?: number; part?: 'explore' | 'confirm' }): Finding[] {
  const used = measures.slice(0, limits.columns);
  if (used.length < 2) return [];
  const length = used[0]!.ok.length;
  const complete = Uint32Array.from({ length }, (_, i) => i).filter((row) => used.every((m) => m.ok[row] === 1));
  if (complete.length < limits.smallest) return [];
  const random = seededRandom(seed);
  const sampled = complete.length > limits.rows;
  const rows = sampled ? sampleRows(complete.length, limits.rows, random).map((i) => complete[i]!) : complete;
  const points = standardise(used, rows);
  const near = distances(points);
  const scope: Finding['scope'] = {
    rowsUsed: rows.length,
    rowsTotal: total,
    excludedMissing: length - complete.length,
    ...base,
    ...(sampled ? { sampledWithSeed: seed } : {}),
  };
  const common = { scope, kind: 'heuristic' as const, assumptions: [], nextActions: [{ label: 'See the chart', actionId: 'chart' }], datasetVersion: version };
  const findings: Finding[] = [];

  const groups = separateGroups(points, near, random);
  if (groups) {
    const names = groups.spread.slice(0, 2).map((j) => points.names[j]!);
    findings.push({
      ...common,
      id: 'structure:groups',
      type: 'groups',
      title: `The rows form ${groups.k} separate groups`,
      variables: names,
      method: { id: 'k-means', version: '1', parameters: { how: `K-means on ${points.d} number columns, brought to the same scale. Groups are only reported if there is a thinly filled gap between every two of them.` } },
      evidence: [
        ...groups.sizes.map((size, g) => ({ label: `Group ${g + 1}, ${describeGroup(points, groups.of, g)}`, value: `${size} rows` })),
        { label: 'Separation (silhouette, 1 is perfect)', value: Number(groups.silhouette.toFixed(2)) },
      ],
      importance: 0.5,
      limitations: ['The chart shows the two columns that separate the groups most. Other columns may matter too.', 'Groups are a description of these rows. Whether they mean anything has to be judged from outside the data. Under Model, "Groups and odd rows" assigns every row to a group.'],
    });
  }
  const odd = oddRows(points, near);
  if (odd) {
    findings.push({
      ...common,
      id: 'structure:odd',
      type: 'odd-rows',
      title: `${odd.rows.length} ${odd.rows.length === 1 ? 'row combines' : 'rows combine'} ordinary values in an unusual way`,
      variables: odd.pair.map((j) => points.names[j]!),
      method: { id: 'local-outlier-factor', version: '1', parameters: { how: `Local outlier factor above ${oddness}: the ${neighbours} nearest neighbours of these rows are much further away than usual for their surroundings, across ${points.d} number columns brought to the same scale. Rows with an extreme value in a single column are left out, because they are listed under Clean.` } },
      evidence: [
        { label: 'Rows', value: odd.rows.length },
        { label: 'Examples', value: odd.rows.slice(0, 3).map((i) => odd.pair.map((j) => `${points.names[j]!} ${Number(points.raw[j]![i]!.toPrecision(4))}`).join(', ')).join('; ') },
      ],
      importance: 0.35,
      limitations: ['An unusual combination is not necessarily an error. It may be the most interesting part of the data.', 'The chart shows the two columns in which these rows stand out most.'],
    });
  }
  return findings;
}

function standardise(measures: Measure[], rows: Uint32Array): Points {
  const [n, d] = [rows.length, measures.length];
  const z = new Float64Array(n * d);
  const raw = measures.map((m) => Float64Array.from(rows, (row) => m.values[row]!));
  raw.forEach((values, j) => {
    const { mean, variance } = moments(values);
    const sd = Math.sqrt(variance) || 1;
    values.forEach((v, i) => (z[i * d + j] = (v - mean) / sd));
  });
  return { names: measures.map((m) => m.column), z, raw, n, d };
}

function distances({ z, n, d }: Points): Float32Array {
  const all = new Float32Array(n * n);
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      let sum = 0;
      for (let j = 0; j < d; j++) sum += (z[a * d + j]! - z[b * d + j]!) ** 2;
      all[a * n + b] = all[b * n + a] = Math.sqrt(sum);
    }
  }
  return all;
}

function kMeans({ z, n, d }: Points, k: number, random: () => number): { of: Uint8Array; centres: Float64Array; error: number } {
  const centres = new Float64Array(k * d);
  const gap = (i: number, c: number) => {
    let sum = 0;
    for (let j = 0; j < d; j++) sum += (z[i * d + j]! - centres[c * d + j]!) ** 2;
    return sum;
  };
  const place = (c: number, i: number) => centres.set(z.subarray(i * d, i * d + d), c * d);
  place(0, Math.floor(random() * n));
  const closest = new Float64Array(n).fill(Infinity);
  for (let c = 1; c < k; c++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += closest[i] = Math.min(closest[i]!, gap(i, c - 1));
    let left = random() * sum;
    let chosen = 0;
    while (chosen < n - 1 && (left -= closest[chosen]!) > 0) chosen++;
    place(c, chosen);
  }
  const of = new Uint8Array(n);
  let error = Infinity;
  for (let round = 0; round < 50; round++) {
    let next = 0;
    for (let i = 0; i < n; i++) {
      let best = Infinity;
      for (let c = 0; c < k; c++) {
        const g = gap(i, c);
        if (g < best) [best, of[i]] = [g, c];
      }
      next += best;
    }
    if (!(next < error - 1e-9)) break;
    error = next;
    const counts = new Float64Array(k);
    const sums = new Float64Array(k * d);
    for (let i = 0; i < n; i++) {
      counts[of[i]!]!++;
      for (let j = 0; j < d; j++) sums[of[i]! * d + j]! += z[i * d + j]!;
    }
    for (let c = 0; c < k; c++) if (counts[c]! > 0) for (let j = 0; j < d; j++) centres[c * d + j] = sums[c * d + j]! / counts[c]!;
  }
  return { of, centres, error };
}

export function silhouette(of: Uint8Array, k: number, near: Float32Array): number {
  const n = of.length;
  const sizes = new Float64Array(k);
  of.forEach((c) => sizes[c]!++);
  let sum = 0;
  const to = new Float64Array(k);
  for (let i = 0; i < n; i++) {
    to.fill(0);
    for (let other = 0; other < n; other++) to[of[other]!]! += near[i * n + other]!;
    const own = of[i]!;
    if (sizes[own]! < 2) continue;
    const inside = to[own]! / (sizes[own]! - 1);
    let outside = Infinity;
    for (let c = 0; c < k; c++) if (c !== own && sizes[c]! > 0) outside = Math.min(outside, to[c]! / sizes[c]!);
    sum += (outside - inside) / Math.max(inside, outside);
  }
  return sum / n;
}

/** K-means always returns groups, even when it cuts one cloud in two. A real gap has few rows halfway between the centres. */
function hasGaps({ z, d }: Points, of: Uint8Array, centres: Float64Array, k: number): boolean {
  for (let a = 0; a < k; a++) {
    for (let b = a + 1; b < k; b++) {
      const axis = Array.from({ length: d }, (_, j) => centres[b * d + j]! - centres[a * d + j]!);
      const length = axis.reduce((sum, v) => sum + v * v, 0);
      const counts = [0, 0, 0]; // around the first centre, halfway, around the second
      of.forEach((c, i) => {
        if (c !== a && c !== b) return;
        const t = axis.reduce((sum, v, j) => sum + v * (z[i * d + j]! - centres[a * d + j]!), 0) / length;
        if (Math.abs(t) < 0.15) counts[0]!++;
        else if (Math.abs(t - 0.5) < 0.15) counts[1]!++;
        else if (Math.abs(t - 1) < 0.15) counts[2]!++;
      });
      if (counts[1]! > 0.4 * Math.min(counts[0]!, counts[2]!)) return false;
    }
  }
  return true;
}

function separateGroups(points: Points, near: Float32Array, random: () => number) {
  const { z, n, d } = points;
  let found: { k: number; of: Uint8Array; silhouette: number } | null = null;
  for (let k = 2; k <= 6; k++) {
    const best = Array.from({ length: 6 }, () => kMeans(points, k, random)).reduce((a, b) => (b.error < a.error ? b : a));
    const sizes = Array.from({ length: k }, (_, c) => best.of.filter((x) => x === c).length);
    if (Math.min(...sizes) < Math.max(10, 0.03 * n) || !hasGaps(points, best.of, best.centres, k)) continue;
    const score = silhouette(best.of, k, near);
    if (score >= 0.4 && score > (found?.silhouette ?? 0)) found = { k, of: best.of, silhouette: score };
  }
  if (!found) return null;
  // Largest group first.
  const { k } = found;
  const sizes = Array.from({ length: k }, (_, c) => found.of.filter((x) => x === c).length);
  const order = sizes.map((_, c) => c).sort((a, b) => sizes[b]! - sizes[a]!);
  const of = found.of.map((c) => order.indexOf(c));
  // Share of each column's variance that lies between the groups.
  const between = points.names.map((_, j) => {
    const sums = new Float64Array(k);
    for (let i = 0; i < n; i++) sums[of[i]!]! += z[i * d + j]!;
    return sums.reduce((sum, s, c) => sum + (s * s) / sizes[order[c]!]!, 0) / n;
  });
  return { ...found, of, sizes: order.map((c) => sizes[c]!), spread: between.map((_, j) => j).sort((a, b) => between[b]! - between[a]!) };
}

function describeGroup({ z, n, d, names }: Points, of: Uint8Array, group: number): string {
  const sums = new Float64Array(d);
  let size = 0;
  for (let i = 0; i < n; i++) {
    if (of[i] !== group) continue;
    size++;
    for (let j = 0; j < d; j++) sums[j]! += z[i * d + j]!;
  }
  const strongest = [...sums.keys()].sort((a, b) => Math.abs(sums[b]!) - Math.abs(sums[a]!)).slice(0, 2);
  return strongest.map((j) => `${sums[j]! / size > 0 ? 'high' : 'low'} ${names[j]!}`).join(', ');
}

/** Breunig and others (2000): how sparse the surroundings of a row are, relative to those of its neighbours. About 1 is ordinary. */
export function localOutlierFactor(near: Float32Array, n: number, k = neighbours): Float64Array {
  const nearest = Array.from({ length: n }, (_, i) => {
    const row = near.subarray(i * n, i * n + n);
    return Uint32Array.from({ length: n }, (__, o) => o).filter((o) => o !== i).sort((a, b) => row[a]! - row[b]!).slice(0, k);
  });
  const reach = nearest.map((list, i) => near[i * n + list.at(-1)!]!);
  const density = nearest.map((list, i) => k / Math.max(1e-9, list.reduce((sum, o) => sum + Math.max(reach[o]!, near[i * n + o]!), 0)));
  return Float64Array.from(nearest, (list, i) => list.reduce((sum, o) => sum + density[o]!, 0) / k / density[i]!);
}

function oddRows(points: Points, near: Float32Array): { rows: number[]; pair: [number, number] } | null {
  const { raw, n, d, z } = points;
  const fence = (values: Float64Array, times: number) => {
    const sorted = values.slice().sort();
    const [q1, q3] = [quantile(sorted, 0.25), quantile(sorted, 0.75)];
    return { low: q1 - times * (q3 - q1), high: q3 + times * (q3 - q1) };
  };
  const factor = localOutlierFactor(near, n);
  const single = raw.map((values) => fence(values, 3)); // the limit used under Clean
  const rows = [...factor.keys()].filter((i) => factor[i]! > oddness && raw.every((values, j) => values[i]! >= single[j]!.low && values[i]! <= single[j]!.high));
  if (rows.length === 0 || rows.length > Math.max(3, 0.03 * n)) return null;
  let pair: [number, number] = [0, 1];
  let most = 0;
  for (let a = 0; a < d; a++) {
    for (let b = a + 1; b < d; b++) {
      const score = rows.slice(0, 30).reduce((sum, i) => {
        const away = Float64Array.from({ length: n }, (_, o) => Math.hypot(z[i * d + a]! - z[o * d + a]!, z[i * d + b]! - z[o * d + b]!)).sort();
        return sum + away[neighbours]!; // the first is the row itself
      }, 0);
      if (score > most) [most, pair] = [score, [a, b]];
    }
  }
  return { rows, pair };
}
