/** Benjamini-Hochberg: limits the expected share of false discoveries among those reported. */
export function benjaminiHochberg(pValues: readonly number[]): number[] {
  const m = pValues.length;
  const order = pValues.map((_, i) => i).sort((a, b) => pValues[b]! - pValues[a]!);
  const adjusted = new Array<number>(m);
  let smallest = 1;
  order.forEach((index, position) => {
    smallest = Math.min(smallest, (pValues[index]! * m) / (m - position));
    adjusted[index] = smallest;
  });
  return adjusted;
}

/** Holm: limits the chance of even one false positive. Stricter than Benjamini-Hochberg. */
export function holm(pValues: readonly number[]): number[] {
  const m = pValues.length;
  const order = pValues.map((_, i) => i).sort((a, b) => pValues[a]! - pValues[b]!);
  const adjusted = new Array<number>(m);
  let largest = 0;
  order.forEach((index, position) => {
    largest = Math.max(largest, Math.min(1, pValues[index]! * (m - position)));
    adjusted[index] = largest;
  });
  return adjusted;
}
