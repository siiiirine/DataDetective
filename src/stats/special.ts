/** Natural log of the gamma function (Lanczos approximation, about 15 correct digits). */
const lanczos = [
  0.9999999999999971, 57.15623566586292, -59.59796035547549, 14.136097974741746, -0.4919138160976202,
  0.00003399464998481189, 0.00004652362892704858, -0.00009837447530487956, 0.0001580887032249125, -0.00021026444172410488,
  0.00021743961811521265, -0.0001643181065367639, 0.00008441822398385275, -0.000026190838401581408, 0.0000036899182659531625,
];
export function logGamma(x: number): number {
  let sum = lanczos[0]!;
  for (let i = 1; i < lanczos.length; i++) sum += lanczos[i]! / (x + i);
  const t = x + 607 / 128 + 0.5;
  return (x + 0.5) * Math.log(t) - t + Math.log((Math.sqrt(2 * Math.PI) * sum) / x);
}

/** Remainder of Stirling's series, for x of at least 10. */
function stirling(x: number): number {
  const r = 1 / (x * x);
  return (1 / 12 - r * (1 / 360 - r * (1 / 1260 - r * (1 / 1680 - r * (1 / 1188 - (r * 691) / 360360))))) / x;
}

/**
 * log( x^a y^b / B(a, b) ) with y = 1 - x.
 * Large parameters are combined first, because subtracting large log-gammas would lose digits.
 */
function logBetaPrefix(a: number, b: number, x: number, y: number): number {
  const logX = y < 0.5 ? Math.log1p(-y) : Math.log(x);
  const logY = x < 0.5 ? Math.log1p(-x) : Math.log(y);
  if (a >= 10 && b >= 10) {
    const n = a + b;
    const shift = (value: number, centre: number, log: number) => {
      const relative = (value - centre) / centre;
      return Math.abs(relative) < 0.5 ? Math.log1p(relative) : log - Math.log(centre);
    };
    return (
      0.5 * Math.log((a * b) / (2 * Math.PI * n)) +
      stirling(n) - stirling(a) - stirling(b) +
      a * shift(x, a / n, logX) + b * shift(y, b / n, logY)
    );
  }
  const large = Math.max(a, b);
  const small = Math.min(a, b);
  const ratio =
    large >= 10
      ? (large - 0.5) * Math.log1p(small / large) + small * Math.log(large + small) - small + stirling(large + small) - stirling(large)
      : logGamma(a + b) - logGamma(large);
  return ratio - logGamma(small) + a * logX + b * logY;
}

/** Regularised incomplete beta function I_x(a, b). Pass y = 1 - x separately to keep precision near x = 1. */
export function incompleteBeta(a: number, b: number, x: number, y = 1 - x): number {
  if (x <= 0) return 0;
  if (y <= 0) return 1;
  return x < (a + 1) / (a + b + 2) ? betaFraction(a, b, x, y) : 1 - betaFraction(b, a, y, x);
}

function betaFraction(a: number, b: number, x: number, y: number): number {
  const tiny = 1e-300;
  const guard = (v: number) => (Math.abs(v) < tiny ? tiny : v);
  let c = 1;
  let d = 1 / guard(1 - ((a + b) * x) / (a + 1));
  let h = d;
  for (let m = 1; m < 100_000; m++) {
    let term = (m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m));
    d = 1 / guard(1 + term * d);
    c = guard(1 + term / c);
    h *= d * c;
    term = (-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1));
    d = 1 / guard(1 + term * d);
    c = guard(1 + term / c);
    const change = d * c;
    h *= change;
    if (Math.abs(change - 1) < 1e-15) break;
  }
  return (Math.exp(logBetaPrefix(a, b, x, y)) * h) / a;
}

/** Regularised upper incomplete gamma function Q(a, x). */
export function upperGamma(a: number, x: number): number {
  if (x <= 0) return 1;
  const prefix =
    a >= 10
      ? 0.5 * Math.log(a / (2 * Math.PI)) - stirling(a) + a * (Math.abs(x / a - 1) < 0.5 ? Math.log1p((x - a) / a) : Math.log(x / a)) + (a - x)
      : a * Math.log(x) - x - logGamma(a);
  if (x < a + 1) {
    let term = 1 / a;
    let sum = term;
    for (let n = 1; n < 100_000; n++) {
      term *= x / (a + n);
      sum += term;
      if (term < sum * 1e-17) break;
    }
    return 1 - sum * Math.exp(prefix);
  }
  const tiny = 1e-300;
  let b = x + 1 - a;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 100_000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    d = 1 / (Math.abs(d) < tiny ? tiny : d);
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    const change = d * c;
    h *= change;
    if (Math.abs(change - 1) < 1e-15) break;
  }
  return Math.exp(prefix) * h;
}
