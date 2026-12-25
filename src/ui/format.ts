const plain = new Intl.NumberFormat('en', { maximumSignificantDigits: 5 });
const whole = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });

export const count = (value: number) => whole.format(value);

export function number(value: number | undefined): string {
  if (value === undefined || Number.isNaN(value)) return 'Not defined';
  if (!Number.isFinite(value)) return value > 0 ? '∞' : '−∞';
  const size = Math.abs(value);
  if (size !== 0 && (size < 1e-4 || size >= 1e12)) return value.toExponential(2);
  return size >= 1e5 ? whole.format(value) : plain.format(value);
}

/** For effect sizes and similar, where further digits would suggest false precision. */
export const short = (value: number) => number(Number(value.toPrecision(3)));

/** Never rounds a small share down to 0% or a nearly full one up to 100%. */
export function percent(part: number, total = 1): string {
  if (total === 0) return '0%';
  const share = (100 * part) / total;
  if (share > 0 && share < 0.1) return '<0.1%';
  if (share < 100 && share > 99.9) return '>99.9%';
  return `${share < 10 ? Number(share.toFixed(1)) : Math.round(share) === 100 && share < 100 ? 99.9 : Math.round(share)}%`;
}

export function pValue(p: number): string {
  return p < 0.001 ? '< 0.001' : p.toFixed(3);
}

export function bytes(value: number): string {
  if (value < 1e3) return `${value} bytes`;
  if (value < 1e6) return `${plain.format(Math.round(value / 100) / 10)} KB`;
  return value < 1e9 ? `${plain.format(Math.round(value / 1e5) / 10)} MB` : `${(value / 1e9).toFixed(1)} GB`;
}

export const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
