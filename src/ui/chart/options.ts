import type { ChartData, Shape } from '@/engine/chart';
import type { Theme } from '@/ui/theme';
import type { EChartsCoreOption } from 'echarts/core';
import type { CustomSeriesRenderItemAPI, CustomSeriesRenderItemParams, CustomSeriesRenderItemReturn } from 'echarts';
import { count, date, number } from '@/ui/format';
import { specialSeries } from './special';

/** Colours checked with a contrast and colour-blindness validator on each theme's surface. Their order matters. */
const palettes = {
  light: {
    series: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'],
    ramp: ['#ffffff', '#cce3fd', '#84b9f3', '#338ced', '#1b64be', '#0e3d7e'],
    surface: '#ffffff',
    ink: '#14181b',
    muted: '#525c64',
    line: '#d2d8dc',
    tile: '#1b64be',
  },
  dark: {
    series: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23'],
    ramp: ['#16191c', '#0e3d7e', '#1b64be', '#338ced', '#84b9f3', '#cce3fd'],
    surface: '#16191c',
    ink: '#eef1f2',
    muted: '#a4adb5',
    line: '#2e343a',
    tile: '#338ced',
  },
};
export const paletteOf = (theme: Theme) => palettes[theme];

type Row = [name: string, value: string];
/** Built from text nodes, so labels from a dataset can never become markup. */
function tip(title: string, rows: Row[]): HTMLElement {
  const box = document.createElement('div');
  const head = box.appendChild(document.createElement('div'));
  head.textContent = title;
  head.style.fontWeight = '600';
  for (const [name, value] of rows) {
    const row = box.appendChild(document.createElement('div'));
    row.style.cssText = 'display:flex;justify-content:space-between;gap:16px';
    row.appendChild(document.createElement('span')).textContent = name;
    row.appendChild(document.createElement('span')).textContent = value;
  }
  return box;
}
interface Hit {
  seriesName?: string;
  seriesIndex?: number;
  dataIndex: number;
  value: unknown;
  axisValue?: unknown;
}

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 });
const tick = (value: number) => (Math.abs(value) >= 10_000 ? compact.format(value) : number(value));
const cut = (text: string, length = 18) => (text.length > length ? `${text.slice(0, length - 1)}…` : text);

export function chartOption(chart: ChartData, theme: Theme, { forFile = false, animate = true, zoom = false, size = null as { width: number; height: number } | null } = {}): EChartsCoreOption {
  const c = palettes[theme];
  const { shape } = chart;
  const several = 'series' in shape && (shape.series.length > 1 || ('band' in shape && !!shape.band));
  const text = { color: c.muted, fontFamily: "'IBM Plex Sans', system-ui, sans-serif", fontSize: 12 };
  const axis = {
    axisLine: { onZero: shape.kind === 'bars', lineStyle: { color: c.line } },
    axisTick: { show: false },
    axisLabel: { ...text, hideOverlap: true },
    splitLine: { show: false },
    nameTextStyle: text,
  };
  const names = categories(shape);
  const time = 'time' in shape && shape.time;
  const crowded = names !== null && (names.length > 6 || names.some((n) => n.length > 12));
  const xAxis = {
    ...axis,
    name: chart.xLabel,
    nameLocation: 'middle',
    nameGap: crowded ? 78 : 32,
    ...(names
      ? { type: 'category', data: names, axisLabel: { ...axis.axisLabel, formatter: (v: string) => cut(v, 14), rotate: crowded ? 45 : 0, interval: names.length > 30 ? 'auto' : 0, hideOverlap: names.length > 30 } }
      : { type: time ? 'time' : 'value', scale: true, axisLabel: { ...axis.axisLabel, ...(time ? {} : { formatter: tick }), ...(shape.kind === 'bins' ? { showMinLabel: false, showMaxLabel: false } : {}) }, ...(shape.kind === 'bins' ? { min: shape.edges[0], max: shape.edges.at(-1) } : {}) }),
  };
  const yAxis = {
    ...axis,
    name: chart.yLabel,
    nameLocation: 'end',
    nameTextStyle: { ...text, align: 'left' },
    ...(shape.kind === 'cells'
      ? { type: 'category', data: shape.y, axisLabel: { ...axis.axisLabel, formatter: (v: string) => cut(v) } }
      : // Lengths and areas are only comparable from zero; positions may use the range of the data.
        { type: 'value', scale: !(shape.kind === 'bars' || shape.kind === 'bins' || (shape.kind === 'lines' && shape.area)), splitLine: { lineStyle: { color: c.line } }, axisLabel: { ...axis.axisLabel, formatter: tick } }),
  };
  const header = forFile ? 34 : 0;
  const footer = forFile && chart.notes.length ? 18 * chart.notes.length + 10 : 0;
  const legend = several ? { legend: { top: header, left: 0, icon: 'roundRect', itemWidth: 12, itemHeight: 12, textStyle: { ...text, color: c.ink }, formatter: (n: string) => cut(n, 28) } } : {};
  const zooming = zoom && canZoom(shape);
  const frame = {
    useUTC: true, // Dates are stored without a time zone, so none may be applied.
    animation: animate && !forFile,
    animationDuration: 600,
    animationEasing: 'cubicOut' as const,
    color: c.series,
    ...(forFile ? { backgroundColor: c.surface } : {}),
    textStyle: text,
    ...(forFile
      ? {
          title: [
            { text: chart.title, left: 12, top: 8, textStyle: { color: c.ink, fontSize: 15, fontWeight: 600, fontFamily: text.fontFamily } },
            { text: chart.notes.join('\n'), left: 12, bottom: 4, textStyle: { ...text, fontSize: 11, lineHeight: 16, fontWeight: 400 } },
          ],
        }
      : {}),
    ...legend,
  };
  const tooltipStyle = { confine: true, backgroundColor: c.surface, borderColor: c.line, textStyle: { ...text, color: c.ink } };
  if (shape.kind === 'parts' || shape.kind === 'columns') {
    const special = specialSeries(shape, { c, text, tick, cut, tip, top: header + (several ? 30 : 4), bottom: footer });
    return { ...frame, ...special, tooltip: { ...tooltipStyle, trigger: 'item', ...(special['tooltip'] as object) } };
  }
  return {
    ...frame,
    grid: { left: 12, right: 24, top: 34 + (several ? 28 : 0) + header, bottom: 30 + footer + (shape.kind === 'cells' ? 48 : 0) + (zooming ? 40 : 0), containLabel: true },
    ...(zooming ? { dataZoom: [{ type: 'slider', xAxisIndex: 0, filterMode: 'none', bottom: 4, height: 22, borderColor: c.line, fillerColor: `${c.series[0]!}22`, handleStyle: { color: c.series[0]!, borderColor: c.series[0]! }, moveHandleStyle: { color: c.muted }, textStyle: text, showDataShadow: false }] } : {}),
    tooltip: {
      ...tooltipStyle,
      ...(shape.kind === 'lines' || shape.kind === 'bars' ? { trigger: 'axis', axisPointer: { type: shape.kind === 'bars' ? 'shadow' : 'line', lineStyle: { color: c.muted, type: 'solid' }, shadowStyle: { color: c.muted, opacity: 0.12 } } } : { trigger: 'item' }),
      formatter: tooltip(chart),
    },
    ...(shape.kind === 'points' && shape.geo && size ? geoAxes(shape, size, xAxis, yAxis) : { xAxis, yAxis }),
    ...(shape.kind === 'cells'
      ? {
          visualMap: {
            min: 0,
            max: Math.max(1, ...shape.counts.flat()),
            calculable: false,
            orient: 'horizontal',
            left: 'center',
            bottom: footer,
            itemHeight: 140,
            itemWidth: 10,
            text: [count(Math.max(...shape.counts.flat())), '0 rows'],
            textStyle: text,
            inRange: { color: c.ramp },
          },
        }
      : {}),
    series: series(shape, c),
  };
}

/** Zooming follows the horizontal axis, so it needs one with many positions. */
export const canZoom = (shape: Shape) => (shape.kind === 'points' && !shape.geo) || shape.kind === 'bins' || (shape.kind === 'lines' && shape.series.some((s) => s.points.length > 20)) || ((categories(shape)?.length ?? 0) > 12 && shape.kind !== 'cells');

/** One degree north covers the same distance as one degree east at the middle latitude, so shapes are not stretched. */
function geoAxes(shape: Extract<Shape, { kind: 'points' }>, size: { width: number; height: number }, xAxis: object, yAxis: object) {
  const all = shape.series.flatMap((s) => s.points);
  const range = (i: 0 | 1) => {
    const [low, high] = all.reduce(([a, b], p) => [Math.min(a, p[i]), Math.max(b, p[i])], [Infinity, -Infinity]);
    return { middle: (low + high) / 2, half: Math.max(0.005, ((high - low) / 2) * 1.08) };
  };
  const [x, y] = [range(0), range(1)];
  const shrink = Math.max(0.05, Math.cos((y.middle * Math.PI) / 180));
  const [width, height] = [Math.max(100, size.width - 90), Math.max(100, size.height - 110)];
  const degree = Math.min(width / (2 * x.half * shrink), height / (2 * y.half));
  const span = (middle: number, half: number) => ({ min: Number((middle - half).toFixed(4)), max: Number((middle + half).toFixed(4)) });
  const label = { showMinLabel: false, showMaxLabel: false };
  const add = (axis: object, limits: object) => ({ ...axis, ...limits, axisLabel: { ...(axis as { axisLabel: object }).axisLabel, ...label } });
  return { xAxis: add(xAxis, span(x.middle, width / (2 * degree * shrink))), yAxis: add(yAxis, span(y.middle, height / (2 * degree))) };
}

function categories(shape: Shape): string[] | null {
  if (shape.kind === 'bars') return shape.labels;
  if (shape.kind === 'boxes' || shape.kind === 'violins') return shape.groups.map((g) => g.name);
  return shape.kind === 'cells' ? shape.x : null;
}

function tooltip({ shape, xLabel, yLabel }: ChartData): (input: Hit | Hit[]) => HTMLElement | string {
  const across = (value: number) => ('time' in shape && shape.time ? date(value) : number(value));
  return (input) => {
    const hits = Array.isArray(input) ? input : [input];
    const [first] = hits;
    if (!first) return '';
    const i = first.dataIndex;
    switch (shape.kind) {
      case 'bars':
        return tip(shape.labels[i]!, shape.series.map((s) => [s.name, s.values[i] == null ? 'No rows' : number(s.values[i])]));
      case 'lines': {
        const at = (first.value as number[])[0]!;
        const value = (h: Hit) => {
          const [, a, b] = h.value as (number | null)[];
          return a == null ? 'No rows' : b == null ? number(a) : `${number(a)} to ${number(b)}`;
        };
        return tip(`${xLabel}: ${across(at)}`, hits.map((h) => [h.seriesName ?? '', value(h)]));
      }
      case 'points': {
        const [x, y, size] = first.value as [number, number, number?];
        return tip(shape.series.length > 1 ? (first.seriesName ?? '') : 'One row', [[xLabel, across(x)], [yLabel, number(y)], ...(shape.size ? [[shape.size.label, number(size)] as Row] : [])]);
      }
      case 'bins':
        return tip(`${across(shape.edges[i]!)} to ${across(shape.edges[i + 1]!)}`, [['Rows', count(shape.counts[i]!)]]);
      case 'boxes': {
        if (first.seriesIndex === 1) {
          const [group, value] = first.value as [number, number];
          return tip(shape.groups[group]!.name, [[yLabel, number(value)]]);
        }
        const g = shape.groups[i]!;
        return tip(g.name, [['Rows', count(g.n)], ['Upper quartile', number(g.q3)], ['Median', number(g.median)], ['Lower quartile', number(g.q1)]]);
      }
      case 'violins': {
        const g = shape.groups[i]!;
        return tip(g.name, [['Rows', count(g.n)], ['Upper quartile', number(g.q3)], ['Median', number(g.median)], ['Lower quartile', number(g.q1)]]);
      }
      case 'cells': {
        const [x, y, n] = first.value as [number, number, number];
        return tip(`${count(n)} rows`, [[xLabel, shape.x[x]!], [yLabel, shape.y[y]!]]);
      }
      default:
        return '';
    }
  };
}

export type Colors = (typeof palettes)[Theme];
type Render = (params: CustomSeriesRenderItemParams, api: CustomSeriesRenderItemAPI) => CustomSeriesRenderItemReturn;

function series(shape: Exclude<Shape, { kind: 'parts' | 'columns' }>, c: Colors): unknown[] {
  switch (shape.kind) {
    case 'bars':
      return shape.series.map((s, i) => ({
        name: s.name,
        type: 'bar',
        ...(shape.stacked ? { stack: 'all' } : {}),
        data: s.values,
        barMaxWidth: 24,
        barGap: '8%',
        itemStyle: shape.stacked ? { borderColor: c.surface, borderWidth: 1, borderRadius: i === shape.series.length - 1 ? [4, 4, 0, 0] : 0 } : { borderRadius: [4, 4, 0, 0] },
      }));
    case 'lines': {
      const { band, marks } = shape;
      const lines: unknown[] = shape.series.map((s, i) => ({
        name: s.name,
        type: 'line',
        ...(shape.stacked ? { stack: 'all' } : {}),
        data: s.points,
        lineStyle: { width: s.dots ? 0 : 2, cap: 'round', join: 'round', ...(s.dashed ? { type: [6, 4] } : {}) },
        symbol: 'circle',
        showAllSymbol: true,
        // A point with gaps on both sides would be invisible without its marker.
        symbolSize: (_: unknown, { dataIndex: i }: { dataIndex: number }) =>
          s.dots ||
          !shape.area && s.points.length <= 30 || (s.points[i - 1]?.[1] == null && s.points[i + 1]?.[1] == null) ? 8 : 0,
        itemStyle: { borderColor: c.surface, borderWidth: 1 },
        ...(shape.area ? { areaStyle: { opacity: shape.stacked ? 0.55 : 0.1 } } : {}),
        ...(i === 0 && marks?.length
          ? {
              markLine: {
                silent: true,
                symbol: 'none',
                lineStyle: { color: c.muted, width: 1.5, type: [4, 4] },
                label: { color: c.ink, fontSize: 11, formatter: ({ name }: { name: string }) => name },
                data: marks.map((m) => ({ xAxis: m.x, name: m.label })),
              },
            }
          : {}),
      }));
      if (!band) return lines;
      const renderItem: Render = (params, api) => {
        if (params.dataIndex > 0) return null;
        const at = (x: number, y: number) => api.coord([x, y]) as [number, number];
        return {
          type: 'polygon',
          shape: { points: [...band.points.map(([x, low]) => at(x, low)), ...band.points.toReversed().map(([x, , high]) => at(x, high))] },
          style: { fill: c.series[1]!, opacity: 0.18 },
          silent: true,
        };
      };
      // The limits are encoded so that the axis covers the whole band.
      return [...lines, { name: band.name, type: 'custom', renderItem, clip: true, z: 1, itemStyle: { color: c.series[1]!, opacity: 0.35 }, encode: { x: 0, y: [1, 2] }, data: band.points }];
    }
    case 'points': {
      const total = shape.series.reduce((n, s) => n + s.points.length, 0);
      const { line, size } = shape;
      return shape.series.map((s, i) => ({
        name: s.name,
        type: 'scatter',
        data: s.points,
        // The area, not the width, is proportional to the value.
        symbolSize: size ? (value: number[]) => Math.max(3, 44 * Math.sqrt((value[2] ?? 0) / (size.max || 1))) : total > 1000 ? 5 : 8,
        itemStyle: { opacity: size ? 0.55 : total > 1000 ? 0.45 : 0.8, borderColor: c.surface, borderWidth: total > 1000 ? 0 : 1 },
        ...(line && i === 0
          ? {
              markLine: {
                silent: true,
                symbol: 'none',
                label: { show: false },
                lineStyle: { color: c.muted, width: 1.5, type: [6, 4] },
                data: [[line.from, line.to].map((x) => ({ coord: [x, line.intercept + line.slope * x] }))],
              },
            }
          : {}),
      }));
    }
    case 'bins': {
      const renderItem: Render = (_, api) => {
        const [left, top] = api.coord([api.value(0), api.value(2)]) as [number, number];
        const [right, bottom] = api.coord([api.value(1), 0]) as [number, number];
        const gap = right - left > 6 ? 1 : 0;
        return { type: 'rect', shape: { x: left + gap, y: top, width: Math.max(1, right - left - 2 * gap), height: bottom - top, r: right - left > 10 ? [3, 3, 0, 0] : 0 }, style: { fill: c.series[0]! } };
      };
      return [{ type: 'custom', renderItem, encode: { x: [0, 1], y: 2 }, data: shape.counts.map((n, i) => [shape.edges[i], shape.edges[i + 1], n]) }];
    }
    case 'boxes':
      return [
        {
          type: 'boxplot',
          boxWidth: [8, 40],
          itemStyle: { color: `${c.series[0]!}33`, borderColor: c.series[0]!, borderWidth: 2 },
          data: shape.groups.map((g) => [g.low, g.q1, g.median, g.q3, g.high]),
        },
        { type: 'scatter', symbolSize: 5, itemStyle: { color: c.series[0]!, opacity: 0.6 }, data: shape.groups.flatMap((g, i) => g.outliers.map((v) => [i, v])) },
      ];
    case 'violins': {
      const renderItem: Render = (params, api) => {
        const g = shape.groups[params.dataIndex]!;
        const peak = Math.max(...g.y);
        const half = Math.min(60, (api.size!([1, 0]) as number[])[0]! * 0.42);
        const at = (value: number) => api.coord([params.dataIndex, value]) as [number, number];
        const side = (sign: number) => g.x.map((value, i): [number, number] => [at(value)[0] + (sign * half * g.y[i]!) / peak, at(value)[1]]);
        const [centre, q1] = at(g.q1);
        const q3 = at(g.q3)[1];
        return {
          type: 'group',
          children: [
            { type: 'polygon', shape: { points: [...side(-1), ...side(1).reverse()] }, style: { fill: `${c.series[0]!}33`, stroke: c.series[0]!, lineWidth: 2 } },
            { type: 'rect', shape: { x: centre - 3, y: q3, width: 6, height: Math.max(1, q1 - q3), r: 3 }, style: { fill: c.series[0]! } },
            { type: 'circle', shape: { cx: centre, cy: at(g.median)[1], r: 5 }, style: { fill: c.surface, stroke: c.series[0]!, lineWidth: 2 } },
          ],
        };
      };
      // The extremes are encoded so that the axis covers the whole shape.
      return [{ type: 'custom', renderItem, encode: { x: 0, y: [1, 2] }, data: shape.groups.map((g, i) => [i, g.x[0], g.x.at(-1)]) }];
    }
    case 'cells':
      return [
        {
          type: 'heatmap',
          data: shape.counts.flatMap((r, y) =>
            r.map((n, x) => ({ value: [x, y, n], label: { color: n > 0.6 * Math.max(...shape.counts.flat()) ? c.surface : c.ink } })),
          ),
          label: { show: shape.x.length * shape.y.length <= 64, formatter: ({ value }: { value: number[] }) => count(value[2]!) },
          itemStyle: { borderColor: c.surface, borderWidth: 1 },
          emphasis: { itemStyle: { borderColor: c.ink } },
        },
      ];
  }
}
