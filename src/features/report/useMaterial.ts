import type { Finding } from '@/core/finding';
import { chartFor, chartForTest } from '@/engine/chartFor';
import type { ChartSpec } from '@/engine/chart';
import { reportDiscoveries } from '@/engine/report';
import { forecastChart } from '@/engine/seriesCharts';
import { usePart, useSession } from '@/session/session';
import { limitsNow } from '@/session/settings';
import { chartSvg } from '@/ui/chart/ChartView';
import { useQuery } from '@/ui/useQuery';
import { dataWorker } from '@/workers/clients';
import type { CallOptions } from '@/workers/protocol';

const chartSize = { width: 780, height: 400 };

/** Everything the report and the slides are made of: results, and one drawing for each. */
export function useMaterial() {
  const { project, overview } = useSession((s) => s.open!);
  const part = usePart();
  const tests = project.investigations.flatMap((i) => i.entries).filter((entry) => entry.type === 'test' && entry.finding.datasetVersion === overview.version);

  const forecasts = project.forecasts.filter((f) => f.datasetVersion === overview.version);

  return useQuery(JSON.stringify([overview.version, part, tests.map((t) => t.id), forecasts.map((f) => f.id), project.charts.map((c) => c.id)]), async (options) => {
    const [profiles, quality, totals, exploration] = await Promise.all([
      dataWorker.call('profile', null, options),
      dataWorker.call('quality', null, options),
      dataWorker.call('totals', null, options),
      dataWorker.call('explore', { seed: 1, part, ...limitsNow() }, options),
    ]);
    const charts = new Map<string, string>();
    const draw = async (id: string, finding: Finding, spec: ChartSpec) => {
      const use = finding.scope.part ?? 'explore';
      const chart = await dataWorker.call('chart', { spec, part: part && { ...part, use } }, options as CallOptions);
      charts.set(id, chartSvg(chart, 'light', chartSize));
    };
    for (const id of exploration.discoveries.slice(0, reportDiscoveries)) {
      const finding = exploration.findings.find((f) => f.id === id)!;
      await draw(id, finding, chartFor(finding, overview.columns));
    }
    for (const entry of tests) if (entry.type === 'test') await draw(entry.id, entry.finding, chartForTest(entry.finding, overview.columns));
    for (const f of forecasts) charts.set(f.id, chartSvg(forecastChart(await dataWorker.call('series', { request: { ...f.request, step: f.step }, part }, options), f), 'light', chartSize));
    for (const { id, spec } of project.charts) {
      // A kept chart may use a column that was removed later. It then says so where it was made.
      const names = [spec.x, spec.y, spec.color, spec.size, ...(spec.columns ?? []), ...(spec.filters ?? []).map((f) => f.column)];
      if (!names.every((n) => n == null || overview.columns.some((c) => c.name === n))) continue;
      const chart = await dataWorker.call('chart', { spec, part }, options).catch(() => null);
      if (chart) charts.set(id, chartSvg(chart, 'light', chart.shape.kind === 'columns' ? { width: 780, height: 700 } : chartSize));
    }
    return { profiles, quality, totals, exploration, charts };
  });
}
