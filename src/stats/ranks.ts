/** Average ranks starting at 1, plus the sum of t^3 - t over groups of ties. */
export function rank(values: Float64Array): { ranks: Float64Array; tieSum: number; tied: boolean } {
  const n = values.length;
  // Sorting values and looking positions up avoids a slow comparator sort of indices.
  const sorted = Float64Array.from(values).sort();
  const averages = new Float64Array(n);
  let tieSum = 0;
  for (let i = 0; i < n; ) {
    let j = i;
    while (j + 1 < n && sorted[j + 1] === sorted[i]) j++;
    const size = j - i + 1;
    tieSum += size ** 3 - size;
    averages[i] = (i + j) / 2 + 1;
    i = j + 1;
  }
  const ranks = values.map((value) => {
    let low = 0;
    let high = n;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (sorted[middle]! < value) low = middle + 1;
      else high = middle;
    }
    return averages[low]!;
  });
  return { ranks, tieSum, tied: tieSum > 0 };
}
