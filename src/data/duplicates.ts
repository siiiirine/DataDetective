import type { Column, Dataset } from './column';

/** A small integer per cell, equal exactly when two cells hold the same thing. Missing is 0. */
function cellCodes(column: Column): Int32Array {
  const codes = new Int32Array(column.valid.length);
  const lookup = new Map<number | string, number>();
  const code = (key: number | string) => {
    let known = lookup.get(key);
    if (known === undefined) lookup.set(key, (known = lookup.size + 1));
    return known;
  };
  for (let i = 0; i < codes.length; i++) {
    if (column.valid[i] === 1) codes[i] = code('codes' in column ? column.codes[i]! : column.values[i]!);
  }
  column.unreadable?.rows.forEach((row, i) => (codes[row] = code(`text:${column.unreadable!.texts[i]}`)));
  return codes;
}

/** For each row, the position of the first identical row (itself when it is the first). */
export function firstOccurrences(dataset: Dataset): Uint32Array {
  let group = new Int32Array(dataset.rowCount);
  for (const column of dataset.columns) {
    const codes = cellCodes(column);
    const lookup = new Map<number, number>();
    const next = new Int32Array(dataset.rowCount);
    // Both parts stay far below 2^26, so the combined key is an exact integer.
    for (let i = 0; i < next.length; i++) {
      const key = group[i]! * 67_108_864 + codes[i]!;
      let known = lookup.get(key);
      if (known === undefined) lookup.set(key, (known = lookup.size));
      next[i] = known;
    }
    group = next;
  }
  const first = new Map<number, number>();
  return Uint32Array.from(group, (id, row) => {
    const known = first.get(id);
    if (known !== undefined) return known;
    first.set(id, row);
    return row;
  });
}

export function sameContent(a: Column, b: Column): boolean {
  if (a.kind !== b.kind || a.unreadable || b.unreadable) return false;
  const [x, y] = [cellCodes(a), cellCodes(b)];
  if (!x.every((code, i) => code === y[i])) return false;
  // Codes only show the same pattern; the values must match too.
  if ('codes' in a && 'codes' in b) return a.codes.every((code, i) => a.valid[i] !== 1 || a.dictionary[code] === b.dictionary[b.codes[i]!]);
  return 'values' in a && 'values' in b && a.values.every((value, i) => a.valid[i] !== 1 || value === b.values[i]);
}
