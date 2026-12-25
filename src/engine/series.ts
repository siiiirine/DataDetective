import { AppError } from '@/core/errors';
import { stepOrder, steps, type Series, type SeriesRequest, type Step } from '@/core/series';
import { findColumn, type Dataset } from '@/data/column';
import { quantile } from '@/stats/describe';

export const maxPeriods = 5000;
const comfortable = 2000;
const DAY = 86_400_000;

/** Position of a moment on an endless, even scale of periods. Weeks start on Monday. */
export function periodIndex(ms: number, step: Step): number {
  if (step === 'hour') return Math.floor(ms / 3_600_000);
  if (step === 'day') return Math.floor(ms / DAY);
  if (step === 'week') return Math.floor((ms / DAY + 3) / 7);
  const d = new Date(ms);
  const months = d.getUTCFullYear() * 12 + d.getUTCMonth();
  return Math.floor(months / { month: 1, quarter: 3, year: 12 }[step]);
}
export function periodStart(index: number, step: Step): number {
  if (step === 'hour') return index * 3_600_000;
  if (step === 'day') return index * DAY;
  if (step === 'week') return (index * 7 - 3) * DAY;
  const months = index * { month: 1, quarter: 3, year: 12 }[step];
  const d = new Date(0);
  d.setUTCFullYear(Math.floor(months / 12), ((months % 12) + 12) % 12, 1);
  return d.getTime();
}

/** The shortest period of which at least 60% contain a date, unless that gives very many periods. */
export function chooseStep(times: ArrayLike<number>): Step {
  for (const step of stepOrder) {
    const seen = new Set<number>();
    let [low, high] = [Infinity, -Infinity];
    for (let i = 0; i < times.length; i++) {
      const p = periodIndex(times[i]!, step);
      seen.add(p);
      if (p < low) low = p;
      if (p > high) high = p;
    }
    const span = high - low + 1;
    if (span <= comfortable && seen.size >= 0.6 * span) return step;
  }
  return 'year';
}

export function buildSeries(data: Dataset, request: SeriesRequest): Series {
  const time = findColumn(data, request.time);
  if (time.kind !== 'date') throw new AppError('invalid-input', `"${request.time}" is not a date column.`);
  const found = request.measure === 'count' || request.value === null ? null : findColumn(data, request.value);
  const value = found?.kind === 'number' ? found : null;
  if (request.measure !== 'count' && !value) throw new AppError('invalid-input', 'Choose a number column to follow over time.');
  const rows: number[] = [];
  for (let i = 0; i < data.rowCount; i++) if (time.valid[i] && (!value || (value.valid[i] && Number.isFinite(value.values[i])))) rows.push(i);
  if (rows.length < 3) throw new AppError('invalid-input', 'Fewer than three rows have both a date and a value.');

  const times = rows.map((i) => time.values[i]!);
  const step = request.step ?? chooseStep(times);
  let first = Infinity;
  let last = -Infinity;
  let [earliest, latest] = [Infinity, -Infinity];
  for (const t of times) {
    const p = periodIndex(t, step);
    first = Math.min(first, p);
    last = Math.max(last, p);
    earliest = Math.min(earliest, t);
    latest = Math.max(latest, t);
  }
  const span = last - first + 1;
  if (span > maxPeriods) throw new AppError('resource-limit', `This gives ${span.toLocaleString('en')} ${steps[step].many}. The limit is ${maxPeriods.toLocaleString('en')}, so choose a longer period.`);
  const groups: number[][] = Array.from({ length: span }, () => []);
  rows.forEach((row, i) => groups[periodIndex(times[i]!, step) - first]!.push(value ? value.values[row]! : 1));

  const notes: string[] = [];
  const total = request.measure === 'sum' || request.measure === 'count';
  let [from, to] = [0, span];
  if (total && span > 3) {
    // A total over half a month is not comparable with one over a whole month.
    const own = steps[chooseStep(times)].ms;
    const [startLate, endEarly] = [earliest - periodStart(first, step) >= 1.5 * own, periodStart(last + 1, step) - latest >= 2.5 * own];
    if (startLate) from = 1;
    if (endEarly) to = span - 1;
    if (startLate || endEarly) notes.push(`The ${[startLate && 'first', endEarly && 'last'].filter(Boolean).join(' and ')} ${steps[step].name.toLowerCase()} ${startLate && endEarly ? 'are' : 'is'} only partly covered by the data and left out.`);
  }
  const values = groups.slice(from, to).map((g) => {
    if (request.measure === 'count') return g.length;
    if (g.length === 0) return null;
    const sum = g.reduce((s, v) => s + v, 0);
    return request.measure === 'sum' ? sum : request.measure === 'mean' ? sum / g.length : quantile(Float64Array.from(g).sort(), 0.5);
  });
  const missing = values.filter((v) => v === null).length;
  const empty = request.measure === 'count' ? values.filter((v) => v === 0).length : 0;
  if (missing) notes.push(`${missing} of ${values.length} ${steps[step].many} have no value. They stay empty in the chart. Calculations that need every period fill them with a straight line between neighbours.`);
  if (empty) notes.push(`${empty} ${steps[step].many} have no rows and count as 0. If rows were not recorded then, this is wrong.`);
  if (data.rowCount > rows.length) notes.push(`${(data.rowCount - rows.length).toLocaleString('en')} rows without a date or value were left out.`);
  return { request, step, starts: values.map((_, i) => periodStart(first + from + i, step)), values, rows: rows.length, rowsTotal: data.rowCount, missing, notes };
}

/** Starts of the periods that follow the series. */
export function following(series: Series, count: number): number[] {
  const last = periodIndex(series.starts.at(-1)!, series.step);
  return Array.from({ length: count }, (_, i) => periodStart(last + 1 + i, series.step));
}
