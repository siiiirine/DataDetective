import { useMemo } from 'react';
import { steps, type Series } from '@/core/series';
import { ChartView } from '@/ui/chart/ChartView';
import { DataTable } from '@/ui/DataTable';
import { count, number, percent, short } from '@/ui/format';
import { figureName, moment, pointsOf, timeChart } from '@/engine/seriesCharts';

export interface Description {
  season: number;
  detected: boolean;
  trend: number[];
  seasonal: number[] | null;
  rest: number[];
  strength: { trend: number; season: number | null };
  slope: number;
  average: { window: number; values: (number | null)[] };
  changes: { at: number; size: number; p: number }[];
  unusual: { at: number; value: number; expected: number; score: number }[];
  similar: number[];
}

const words = (s: number) => (s > 0.8 ? 'very strong' : s > 0.6 ? 'strong' : s > 0.3 ? 'moderate' : 'weak');

export function readPattern(series: Series, d: Description): string[] {
  const { step, starts } = series;
  const unit = steps[step];
  const size = Math.abs(d.slope);
  const list = [
    d.strength.trend > 0.3
      ? `There is a ${words(d.strength.trend)} long-term movement. Typically it ${d.slope > 0 ? 'rises' : 'falls'} by ${short(size)} each ${unit.name.toLowerCase()}, though not necessarily evenly.`
      : 'There is no clear long-term movement.',
  ];
  if (d.seasonal) {
    const last = d.seasonal.slice(-d.season);
    const from = starts.length - d.season;
    const [high, low] = [last.indexOf(Math.max(...last)), last.indexOf(Math.min(...last))];
    const at = (i: number) => {
      const t = new Date(starts[from + i]!);
      if (step === 'hour' && d.season === 24) return `${t.getUTCHours()}:00`;
      if (step === 'day' && d.season === 7) return t.toLocaleDateString('en', { weekday: 'long', timeZone: 'UTC' });
      if (step === 'quarter' && d.season === 4) return `quarter ${Math.floor(t.getUTCMonth() / 3) + 1}`;
      if ((step === 'month' && d.season === 12) || (step === 'week' && d.season === 52) || (step === 'day' && d.season === 365)) return t.toLocaleDateString('en', { month: 'long', timeZone: 'UTC' });
      return `position ${i + 1}`;
    };
    list.push(`A ${words(d.strength.season!)} pattern repeats every ${d.season} ${unit.many}. It peaks at ${at(high)} (${short(last[high]!)} above the trend) and is lowest at ${at(low)} (${short(-last[low]!)} below).`);
  } else list.push(d.detected ? 'No repeating season was found among the usual lengths.' : 'No season is assumed.');
  for (const c of d.changes) list.push(`The level ${c.size > 0 ? 'jumped' : 'dropped'} by about ${short(Math.abs(c.size))} around ${moment(starts[c.at]!, step)} and stayed there.`);
  if (d.unusual.length) list.push(`${count(d.unusual.length)} ${d.unusual.length === 1 ? `${unit.name.toLowerCase()} lies` : `${unit.many} lie`} far from what the trend and season suggest.`);
  return list;
}

export function Pattern({ series, description: d }: { series: Series; description: Description }) {
  const { starts, step } = series;
  const at = (i: number) => starts[i]!;
  const main = useMemo(
    () =>
      timeChart(
        series,
        `${figureName(series)} over time`,
        {
          series: [
            { name: 'Observed', points: pointsOf(series) },
            { name: 'Trend', points: pointsOf(series, d.trend) },
            ...(d.unusual.length ? [{ name: 'Unusual', points: d.unusual.map((u): [number, number] => [series.starts[u.at]!, u.value]), dots: true }] : []),
          ],
          marks: d.changes.map((c) => ({ x: series.starts[c.at]!, label: moment(series.starts[c.at]!, series.step) })),
        },
        d.changes.length ? ['Vertical lines: lasting changes of level. The trend is smooth, so it spreads a sudden change over some periods.'] : [],
      ),
    [series, d],
  );
  const season = useMemo(() => {
    if (!d.seasonal) return null;
    const from = series.starts.length - d.season;
    return timeChart(series, 'One season', { series: [{ name: 'Above or below the trend', points: d.seasonal.slice(-d.season).map((v, i): [number, number] => [series.starts[from + i]!, v]) }] }, ['The latest season. Its shape may change slowly over the years.'], 'Above or below the trend');
  }, [series, d]);
  const smooth = useMemo(
    () => timeChart(series, `Moving average over ${d.average.window} ${steps[series.step].many}`, { series: [{ name: 'Moving average', points: pointsOf(series, d.average.values) }] }, ['Centred on each period, so the ends have no value.']),
    [series, d],
  );
  const rest = useMemo(() => timeChart(series, 'What trend and season leave unexplained', { series: [{ name: 'Remainder', points: pointsOf(series, d.rest.map((r, i) => (series.values[i] === null ? null : r))) }] }, ['Ideally this looks like noise. A visible pattern means something is not captured.'], 'Remainder'), [series, d]);
  const near = d.similar[0] ?? 0;

  return (
    <section aria-label="Pattern" className="grid grid-cols-[minmax(0,1fr)] gap-8 rounded-lg border border-line bg-surface p-5">
      <ul className="grid max-w-3xl gap-2">
        {readPattern(series, d).map((t) => (
          <li key={t} className="border-l-2 border-data pl-3 leading-relaxed">
            {t}
          </li>
        ))}
      </ul>
      <ChartView chart={main} height={380} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2">
        <ChartView chart={season ?? smooth} height={280} />
        <ChartView chart={season ? smooth : rest} height={280} />
        {season && <ChartView chart={rest} height={280} />}
      </div>
      {d.changes.length > 0 && <DataTable label="Lasting changes" columns={['First period after the change', 'Change of level', 'p-value']} rows={d.changes.map((c) => [moment(at(c.at), step), c.size, c.p <= 0.005 ? '0.005 or less' : c.p])} />}
      {d.unusual.length > 0 && (
        <DataTable label="Unusual periods" columns={['Period', 'Value', 'Expected', 'Distance']} rows={d.unusual.map((u) => [moment(at(u.at), step), u.value, Number(u.expected.toPrecision(5)), `${number(Number(Math.abs(u.score).toFixed(1)))} times the usual spread`])} />
      )}
      <details className="text-sm">
        <summary className="cursor-pointer font-medium">How this was calculated</summary>
        <div className="mt-2 grid max-w-3xl gap-2 leading-relaxed text-muted">
          <p>
            {d.seasonal ? `A robust seasonal decomposition (STL) separates trend and season. They explain ${percent(d.strength.trend)} and ${percent(d.strength.season!)} of the movement that is left without the other.` : 'A robust local regression (LOWESS) draws the trend.'} The rise or fall per period is the median slope of the trend (Theil-Sen).
          </p>
          <p>A season is accepted when it explains more than 10% of the movement around a moving average. Only the usual lengths for this kind of period are tried.</p>
          <p>
            A lasting change is reported when adding a step to a straight trend and season improves the fit more than in 99% of 199 simulated series that have the same dependence between neighbours but no step. Up to five are looked for. A date shows when something changed, not why.
          </p>
          <p>A period is unusual when its remainder is more than 4 robust standard deviations from the middle. It may be an error or a real event.</p>
          <p>
            Neighbouring periods are {near > 0.5 ? 'very much alike' : near > 0.2 ? 'somewhat alike' : 'hardly alike'} once the trend is removed (autocorrelation {short(near)}).{near > 0.2 && ' Tests that assume independent rows, such as those under Investigate, exaggerate certainty here.'}
          </p>
        </div>
      </details>
    </section>
  );
}
