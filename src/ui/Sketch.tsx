import { paletteOf } from './chart/options';
import { useTheme } from './theme';

export type SketchData = { type: string; lines?: (number | null)[][]; points?: number[][]; values?: (number | null)[] };

/** A small drawing of a dataset, for recognising it. Decorative: the text beside it says what it is. */
export function Sketch({ data }: { data: SketchData }) {
  const colours = paletteOf(useTheme((s) => s.theme)).series;
  const [w, h, pad] = [300, 130, 10];
  const x = (v: number) => pad + v * (w - 2 * pad);
  const y = (v: number) => h - pad - v * (h - 2 * pad);
  return (
    <svg aria-hidden viewBox={`0 0 ${w} ${h}`} className="block h-full w-full">
      {data.lines?.map((line, i) => (
        <path
          key={i}
          fill="none"
          stroke={colours[i]}
          strokeWidth={2}
          strokeLinejoin="round"
          d={line.map((v, k) => (v === null ? '' : `${k > 0 && line[k - 1] !== null ? 'L' : 'M'}${x(k / (line.length - 1)).toFixed(1)} ${y(v).toFixed(1)}`)).join('')}
        />
      ))}
      {data.points?.map(([a, b, g], i) => <circle key={i} cx={x(a!)} cy={y(b!)} r={2.6} fill={colours[g! % colours.length]} fillOpacity={0.75} />)}
      {data.values?.map((v, i, all) => {
        const width = (w - 2 * pad) / all.length;
        return <rect key={i} x={pad + i * width + 2} width={width - 4} y={y(v ?? 0)} height={Math.max(1, h - pad - y(v ?? 0))} rx={3} fill={colours[0]} />;
      })}
    </svg>
  );
}
