import { BarChart, BoxplotChart, CustomChart, HeatmapChart, LineChart, ParallelChart, PieChart, ScatterChart, TreemapChart } from 'echarts/charts';
import { DataZoomSliderComponent, GridComponent, LegendComponent, MarkLineComponent, ParallelComponent, TitleComponent, TooltipComponent, VisualMapComponent } from 'echarts/components';
import * as echarts from 'echarts/core';
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers';
import { useEffect, useRef, useState } from 'react';
import type { ChartData } from '@/engine/chart';
import { Button } from '@/ui/Button';
import { download } from '@/ui/download';
import { count, number, plural } from '@/ui/format';
import { useTheme, type Theme } from '@/ui/theme';
import { canZoom, chartOption } from './options';
import { tallHeight } from './special';

echarts.use([
  BarChart, BoxplotChart, CustomChart, HeatmapChart, LineChart, ParallelChart, PieChart, ScatterChart, TreemapChart,
  DataZoomSliderComponent, ParallelComponent, GridComponent, LegendComponent, MarkLineComponent, TitleComponent, TooltipComponent, VisualMapComponent,
  CanvasRenderer, SVGRenderer,
]);

const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** "onPick" receives the name of a bar, box, slice or similar that was clicked. */
export function ChartView({ chart, height: wanted = 400, onPick, compact = false }: { chart: ChartData; height?: number; onPick?: ((name: string) => void) | undefined; /** Only the drawing and its table, where a heading beside it already says what it shows. */ compact?: boolean }) {
  const { theme } = useTheme();
  const [zoom, setZoom] = useState(false);
  const height = tall(chart) ? tallHeight : wanted;
  const pick = useRef(onPick);
  useEffect(() => void (pick.current = onPick), [onPick]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const view = echarts.init(box.current, null, { renderer: 'canvas' });
    const size = () => ({ width: box.current!.clientWidth, height });
    view.setOption(chartOption(chart, theme, { animate: !reduceMotion(), zoom, size: size() }));
    view.on('click', (hit) => {
      const { shape } = chart;
      if (['bars', 'boxes', 'violins', 'parts'].includes(shape.kind)) {
        const name = shape.kind === 'bars' ? shape.labels[hit.dataIndex] : shape.kind === 'boxes' || shape.kind === 'violins' ? shape.groups[hit.dataIndex]?.name : hit.name;
        if (name) pick.current?.(name);
      }
    });
    const observer = new ResizeObserver(() => {
      view.resize();
      if (chart.shape.kind === 'points' && chart.shape.geo) view.setOption(chartOption(chart, theme, { animate: false, size: size() }));
    });
    observer.observe(box.current!);
    return () => {
      observer.disconnect();
      view.dispose();
    };
  }, [chart, theme, zoom, height]);

  return (
    <figure className="min-w-0">
      <figcaption className={compact ? 'sr-only' : 'font-medium'}>{chart.title}</figcaption>
      {/* The drawing has a fixed width until it is redrawn. Clipping it keeps the page from growing sideways meanwhile. */}
      <div ref={box} role="img" aria-label={`${chart.title}. The same data is available as a table below.`} className="mt-3 w-full overflow-x-clip" style={{ height }} />
      <div className="mt-3 grid gap-1 text-xs leading-relaxed text-muted">
        {chart.rowsTotal > 0 && !compact && <p>
          {chart.rowsUsed === chart.rowsTotal ? `All ${plural(chart.rowsTotal, 'row')}.` : `${count(chart.rowsUsed)} of ${plural(chart.rowsTotal, 'row')}.`}
        </p>}
        {(compact ? (chart.warning ? [chart.warning] : []) : chart.notes).map((note) => (
          <p key={note}>{note}</p>
        ))}
      </div>
      <ChartTable chart={chart} notes={compact ? chart.notes : []} />
      {!compact && <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => savePng(chart, theme)}>
          Save as PNG
        </Button>
        <Button variant="secondary" onClick={() => download(`${chart.title}.svg`, chartSvg(chart, theme), 'image/svg+xml')}>
          Save as SVG
        </Button>
        <Button variant="secondary" onClick={() => download(`${chart.title}.html`, chartPage(chart, theme), 'text/html')}>
          Save as HTML
        </Button>
        {canZoom(chart.shape) && (
          <Button variant="secondary" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>
            {zoom ? 'Show everything' : 'Zoom'}
          </Button>
        )}
      </div>}
    </figure>
  );
}

function ChartTable({ chart: { table, title }, notes }: { chart: ChartData; notes: string[] }) {
  const rows = table.rows.slice(0, 200);
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer text-muted hover:text-ink">{notes.length ? 'Notes and table' : 'Show as a table'}</summary>
      {notes.length > 0 && (
        <div className="mt-2 grid gap-1 text-xs leading-relaxed text-muted">
          {notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </div>
      )}
      <div role="region" aria-label={`Table for ${title}`} tabIndex={0} className="mt-2 max-h-80 overflow-auto rounded border border-line">
        <table className="w-full text-left">
          <thead className="sticky top-0 bg-raised">
            <tr>
              {table.columns.map((name, i) => (
                <th key={i} className="px-3 py-1.5 font-medium whitespace-nowrap">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="border-t border-line">
                {row.map((cell, j) => (
                  <td key={j} className={`px-3 py-1 whitespace-nowrap ${typeof cell === 'number' ? 'font-mono tabular-nums' : ''}`}>
                    {cell === null ? 'No rows' : typeof cell === 'number' ? number(cell) : cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length < table.rows.length && <p className="mt-1 text-xs text-muted">First {rows.length} of {count(table.rows.length)} rows.</p>}
    </details>
  );
}

const tall = (chart: ChartData) => chart.shape.kind === 'columns' && chart.shape.as === 'pairs';
const sizeOf = (chart: ChartData) => ({ width: 960, height: tall(chart) ? 860 : 560 });

const escape = (value: string | number | null) => String(value ?? 'No rows').replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
/** The drawing with its table in one page that needs nothing else. */
function chartPage(chart: ChartData, theme: Theme): string {
  const { columns, rows } = chart.table;
  const c = theme === 'dark' ? ['#0f1422', '#e8ecf5', '#2c364d'] : ['#ffffff', '#161c2c', '#d3d9e6'];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(chart.title)}</title><style>body{max-width:960px;margin:2rem auto;padding:0 1rem;font:15px system-ui,sans-serif;background:${c[0]};color:${c[1]}}svg{max-width:100%;height:auto}table{border-collapse:collapse;margin-top:1.5rem}td,th{border:1px solid ${c[2]};padding:.3rem .7rem;text-align:left}</style></head><body>${chartSvg(chart, theme)}<table><caption>${escape(chart.title)}</caption><thead><tr>${columns.map((x) => `<th>${escape(x)}</th>`).join('')}</tr></thead><tbody>${rows.slice(0, 1000).map((r) => `<tr>${r.map((x) => `<td>${escape(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></body></html>`;
}

/** Draws at a fixed size with the title and notes, so the file stands on its own. */
function savePng(chart: ChartData, theme: Theme) {
  const box = document.createElement('div');
  const view = echarts.init(box, null, { renderer: 'canvas', ...sizeOf(chart) });
  view.setOption(chartOption(chart, theme, { forFile: true, size: sizeOf(chart) }));
  const data = atob(view.getDataURL({ type: 'png', pixelRatio: 2 }).split(',')[1]!);
  view.dispose();
  download(`${chart.title}.png`, Uint8Array.from(data, (ch) => ch.charCodeAt(0)), 'image/png');
}

/** A standalone drawing, for files and reports. */
export function chartSvg(chart: ChartData, theme: Theme, size = sizeOf(chart)): string {
  const view = echarts.init(null, null, { renderer: 'svg', ssr: true, ...size });
  view.setOption(chartOption(chart, theme, { forFile: true, size }));
  const svg = view.renderToSVGString();
  view.dispose();
  return svg;
}
