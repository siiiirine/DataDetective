import { forecastMethods, seriesMeasures, steps, type Forecast, type Series, type Step } from '@/core/series';
import type { ChartData } from './chart';
const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);

type Line = Extract<ChartData['shape'], { kind: 'lines' }>;

export const moment = (at: number, step: Step) => {
  const text = new Date(at).toISOString();
  if (step === 'hour') return text.slice(0, 16).replace('T', ' ');
  if (step === 'quarter') return `${text.slice(0, 4)} Q${Math.floor(new Date(at).getUTCMonth() / 3) + 1}`;
  return step === 'year' ? text.slice(0, 4) : step === 'month' ? text.slice(0, 7) : date(at);
};
export const figureName = (s: Pick<Series, 'request'>) => (s.request.measure === 'count' ? seriesMeasures.count : `${seriesMeasures[s.request.measure]} of ${s.request.value}`);

export function timeChart(series: Series, title: string, shape: Omit<Line, 'kind' | 'time' | 'area'>, notes: string[] = [], yLabel = figureName(series)): ChartData {
  const all = [...new Set(shape.series.flatMap((s) => s.points.map((p) => p[0])))].sort((a, b) => a - b);
  const lookup = shape.series.map((s) => new Map(s.points));
  const band = new Map(shape.band?.points.map(([x, low, high]) => [x, `${low.toPrecision(5)} to ${high.toPrecision(5)}`]));
  return {
    title,
    xLabel: steps[series.step].name,
    yLabel,
    shape: { kind: 'lines', time: true, area: false, ...shape },
    notes,
    rowsUsed: series.rows,
    rowsTotal: series.rowsTotal,
    table: {
      columns: [steps[series.step].name, ...shape.series.map((s) => s.name), ...(shape.band ? [shape.band.name] : [])],
      rows: all.map((x) => [moment(x, series.step), ...lookup.map((l) => l.get(x) ?? null), ...(shape.band ? [band.get(x) ?? null] : [])]),
    },
  };
}

export const pointsOf = (series: Series, values: (number | null)[] = series.values) => values.map((v, i): [number, number | null] => [series.starts[i]!, v]);

export function forecastChart(series: Series, forecast: Pick<Forecast, 'points' | 'method' | 'level'>): ChartData {
  const { points, method, level } = forecast;
  // Enough of the past to judge the forecast by eye, without squeezing it into the margin.
  const past = pointsOf(series).slice(-Math.max(60, 5 * points.length));
  const known = past.findLast((p): p is [number, number] => p[1] !== null)!;
  return timeChart(
    series,
    `${figureName(series)}, with a forecast`,
    {
      series: [
        { name: 'Observed', points: past },
        { name: forecastMethods[method].name, points: [known, ...points.map((p): [number, number] => [p.at, p.value])], dashed: true },
      ],
      band: { name: `${Math.round(100 * level)}% interval`, points: [[known[0], known[1], known[1]], ...points.map((p): [number, number, number] => [p.at, p.low, p.high])] },
    },
    [`The interval should hold ${Math.round(100 * level)}% of future values, if the future behaves like the past.`, ...(past.length < series.values.length ? [`The latest ${past.length} of ${series.values.length} periods are drawn.`] : [])],
  );
}
