import { AppError } from '@/core/errors';
import { seededRandom } from '@/core/random';
import { byteSize, createDataset, filterRows, sortRows, type Column, type NumberColumn } from '@/data/column';
import { moments } from '@/stats/moments';
import type { StoreBenchmark } from './contracts';
import type { Context } from './protocol';

const NUMERIC = 16;
const CATEGORICAL = 4;

export async function benchmark(
  { rows, seed }: { rows: number; seed: number },
  { report, checkpoint }: Context,
): Promise<StoreBenchmark> {
  if (!Number.isInteger(rows) || rows < 1 || rows > 5_000_000) {
    throw new AppError('invalid-input', 'Rows must be between 1 and 5,000,000.');
  }
  const random = seededRandom(seed);
  const total = NUMERIC + CATEGORICAL;
  const columns: Column[] = [];

  let start = performance.now();
  for (let c = 0; c < total; c++) {
    report({ fraction: c / (total + 3), label: `Building column ${c + 1} of ${total}` });
    await checkpoint();
    const valid = new Uint8Array(rows);
    for (let i = 0; i < rows; i++) valid[i] = random() < 0.05 ? 0 : 1;
    if (c < NUMERIC) {
      const values = new Float64Array(rows);
      for (let i = 0; i < rows; i++) values[i] = random() * 1000;
      columns.push({ kind: 'number', name: `n${c}`, values, valid });
    } else {
      const codes = new Int32Array(rows);
      for (let i = 0; i < rows; i++) codes[i] = Math.floor(random() * 50);
      const dictionary = Array.from({ length: 50 }, (_, i) => `group ${i}`);
      columns.push({ kind: 'category', name: `c${c}`, codes, dictionary, valid });
    }
  }
  const dataset = createDataset(columns);
  const buildMs = performance.now() - start;
  const numeric = columns.filter((c): c is NumberColumn => c.kind === 'number');

  report({ fraction: total / (total + 3), label: 'Summarising' });
  await checkpoint();
  start = performance.now();
  for (const column of numeric) moments(column.values, column.valid);
  const summariseMs = performance.now() - start;

  report({ fraction: (total + 1) / (total + 3), label: 'Filtering' });
  await checkpoint();
  start = performance.now();
  filterRows(numeric[0]!, (value) => value > 500);
  const filterMs = performance.now() - start;

  report({ fraction: (total + 2) / (total + 3), label: 'Sorting' });
  await checkpoint();
  start = performance.now();
  sortRows(numeric[0]!);
  const sortMs = performance.now() - start;

  return { rows, columns: total, bytes: byteSize(dataset), buildMs, summariseMs, filterMs, sortMs };
}
