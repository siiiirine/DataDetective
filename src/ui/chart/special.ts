import type { EChartsCoreOption } from 'echarts/core';
import type { CustomSeriesRenderItemAPI } from 'echarts';
import type { Shape } from '@/engine/chart';
import { count, number } from '@/ui/format';
import type { Colors } from './options';

type Tip = (title: string, rows: [string, string][]) => HTMLElement;
interface Setting {
  c: Colors;
  text: { color: string; fontFamily: string; fontSize: number };
  tick: (value: number) => string;
  cut: (text: string, length?: number) => string;
  tip: Tip;
  top: number;
  bottom: number;
}

/** Charts without the usual pair of axes. */
export function specialSeries(shape: Extract<Shape, { kind: 'parts' | 'columns' }>, s: Setting): EChartsCoreOption {
  if (shape.kind === 'parts') return shape.as === 'pie' ? pie(shape, s) : treemap(shape, s);
  return shape.as === 'pairs' ? pairs(shape, s) : parallel(shape, s);
}
type Parts = Extract<Shape, { kind: 'parts' }>;
type Columns = Extract<Shape, { kind: 'columns' }>;
const percent = (value: number, total: number) => `${((100 * value) / total).toFixed(1)}%`;

const partTip = (shape: Parts, tip: Tip) => (hit: { dataIndex: number; name: string }) => {
  const item = shape.items.find((i) => i.name === hit.name);
  return item ? tip(item.name, [['Value', number(item.value)], ['Share', percent(item.value, shape.total)]]) : '';
};

function pie(shape: Parts, { c, text, cut, tip, top, bottom }: Setting): EChartsCoreOption {
  return {
    tooltip: { formatter: partTip(shape, tip) },
    series: [
      {
        type: 'pie',
        top,
        bottom,
        radius: ['0%', '72%'],
        startAngle: 90,
        itemStyle: { borderColor: c.surface, borderWidth: 2 },
        label: { ...text, color: c.ink, formatter: ({ name, value }: { name: string; value: number }) => `${cut(name)}\n${percent(value, shape.total)}` },
        labelLine: { lineStyle: { color: c.muted } },
        emphasis: { scaleSize: 4 },
        data: shape.items,
      },
    ],
  };
}

function treemap(shape: Parts, { c, text, cut, tip, top, bottom }: Setting): EChartsCoreOption {
  return {
    tooltip: { formatter: partTip(shape, tip) },
    series: [
      {
        type: 'treemap',
        top,
        bottom,
        left: 0,
        right: 0,
        roam: false,
        nodeClick: false,
        breadcrumb: { show: false },
        // One hue: the size carries the value and the label the name.
        itemStyle: { borderColor: c.surface, borderWidth: 0, gapWidth: 2 },
        label: { ...text, color: c.surface, formatter: ({ name, value }: { name: string; value: number }) => `${cut(name, 24)}\n${percent(value, shape.total)}` },
        data: shape.items.map((item) => ({ ...item, itemStyle: { color: c.tile } })),
      },
    ],
  };
}

function parallel(shape: Columns, { c, text, tick, cut, tip, top, bottom }: Setting): EChartsCoreOption {
  const total = shape.series.reduce((n, s) => n + s.rows.length, 0);
  return {
    parallel: { left: 40, right: 60, top: top + 34, bottom: bottom + 16 },
    parallelAxis: shape.columns.map((name, dim) => ({
      dim,
      name: cut(name, 16),
      scale: true,
      nameTextStyle: { ...text, color: c.ink },
      axisLine: { lineStyle: { color: c.muted } },
      axisTick: { show: false },
      axisLabel: { ...text, fontSize: 11, formatter: tick },
      areaSelectStyle: { width: 16, borderColor: c.ink, color: c.muted, opacity: 0.25 },
    })),
    tooltip: {
      formatter: (hit: { seriesName: string; value: number[] }) => tip(shape.series.length > 1 ? hit.seriesName : 'One row', shape.columns.map((name, i) => [name, number(hit.value[i])])),
    },
    series: shape.series.map((s, i) => ({
      name: s.name,
      type: 'parallel',
      data: s.rows,
      // The legend shows the full colour.
      itemStyle: { color: c.series[i]! },
      lineStyle: { color: c.series[i]!, width: 1.25, opacity: total > 150 ? 0.35 : 0.6 },
      inactiveOpacity: 0.04,
      activeOpacity: 0.8,
      emphasis: { lineStyle: { width: 2.5, opacity: 1 } },
    })),
  };
}

function pairs(shape: Columns, { c, text, tick, cut, tip, top, bottom }: Setting): EChartsCoreOption {
  const n = shape.columns.length;
  // Space for the legend, the axis names and the notes, as shares of the height.
  const [left, right, head, foot] = [9, 1.5, share(top) + 1, share(bottom) + 7];
  const [width, gap] = [(100 - left - right) / n, 1.6];
  const total = shape.series.reduce((sum, s) => sum + s.rows.length, 0);
  const cells = shape.columns.flatMap((_, row) => shape.columns.map((__, column) => ({ row, column, i: row * n + column })));
  const axis = { axisLine: { show: true, lineStyle: { color: c.line } }, axisTick: { show: false }, splitLine: { show: false }, nameTextStyle: { ...text, color: c.ink } };
  return {
    grid: cells.map(({ row, column }) => ({
      left: `${left + column * width}%`,
      width: `${width - gap}%`,
      top: `${head + (row * (100 - head - foot)) / n}%`,
      height: `${(100 - head - foot) / n - gap * 1.4}%`,
    })),
    xAxis: cells.map(({ row, column, i }) => ({
      ...axis,
      gridIndex: i,
      type: 'value',
      scale: true,
      ...(row === column ? { min: shape.histograms[column]!.edges[0], max: shape.histograms[column]!.edges.at(-1) } : {}),
      name: row === n - 1 ? cut(shape.columns[column]!, 20) : '',
      nameLocation: 'middle',
      nameGap: 26,
      axisLabel: { ...text, fontSize: 10, show: row === n - 1, hideOverlap: true, showMinLabel: false, showMaxLabel: false, formatter: tick },
      splitNumber: 3,
    })),
    yAxis: cells.map(({ row, column, i }) => ({
      ...axis,
      gridIndex: i,
      type: 'value',
      scale: row !== column,
      name: column === 0 ? cut(shape.columns[row]!, 16) : '',
      nameLocation: 'middle',
      nameGap: 42,
      // Heights on the diagonal are numbers of rows, not values of the column.
      axisLabel: { ...text, fontSize: 10, show: column === 0 && row !== 0, hideOverlap: true, showMinLabel: false, showMaxLabel: false, formatter: tick },
      splitNumber: 3,
    })),
    tooltip: {
      formatter: (hit: { seriesIndex: number; seriesName: string; dataIndex: number; value: number[] }) => {
        const cell = cells[Math.floor(hit.seriesIndex / shape.series.length)]!;
        if (cell.row === cell.column) {
          const { edges, counts } = shape.histograms[cell.row]!;
          return tip(`${number(edges[hit.dataIndex])} to ${number(edges[hit.dataIndex + 1])}`, [['Rows', count(counts[hit.dataIndex]!)]]);
        }
        return tip(shape.series.length > 1 ? hit.seriesName : 'One row', [[shape.columns[cell.column]!, number(hit.value[0])], [shape.columns[cell.row]!, number(hit.value[1])]]);
      },
    },
    series: cells.flatMap(({ row, column, i }) =>
      shape.series.map((s, k) =>
        row === column
          ? {
              name: s.name,
              type: 'custom',
              xAxisIndex: i,
              yAxisIndex: i,
              // The legend shows the colour of the group, while these bars hold all rows.
              itemStyle: { color: c.series[k]! },
              renderItem: (_: unknown, api: CustomSeriesRenderItemAPI) => {
                const [x0, y0] = api.coord([api.value(0), api.value(2)]) as [number, number];
                const [x1, y1] = api.coord([api.value(1), 0]) as [number, number];
                return { type: 'rect', shape: { x: x0 + 0.5, y: y0, width: Math.max(1, x1 - x0 - 1), height: y1 - y0 }, style: { fill: c.muted, opacity: 0.55 } };
              },
              encode: { x: [0, 1], y: 2 },
              data: k > 0 ? [] : shape.histograms[row]!.counts.map((v, b) => [shape.histograms[row]!.edges[b], shape.histograms[row]!.edges[b + 1], v]),
            }
          : {
              name: s.name,
              type: 'scatter',
              xAxisIndex: i,
              yAxisIndex: i,
              symbolSize: total > 300 ? 4 : 6,
              itemStyle: { color: c.series[k]!, opacity: total > 300 ? 0.5 : 0.75 },
              data: s.rows.map((r) => [r[column], r[row]]),
            },
      ),
    ),
  };
}

/** Charts of many small panels need more height. */
export const tallHeight = 680;
const share = (pixels: number) => (100 * pixels) / tallHeight;
