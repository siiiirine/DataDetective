import { Pause, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { paletteOf } from '@/ui/chart/options';
import { useTheme } from '@/ui/theme';

interface Runner {
  age: number;
  woman: boolean;
  weekly: number;
  finish: number;
}
type Place = [x: number, y: number];
const views = [
  { name: 'Relationship', caption: 'More training goes with a faster finish.', x: 'weekly training', y: 'finish time' },
  { name: 'Distribution', caption: 'The middle half finish within 30 minutes of each other.', x: 'finish time', y: 'runners' },
  { name: 'Groups', caption: 'Women and men finish at much the same time here.', x: 'finish time', y: 'women above, men below' },
] as const;

const clock = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(Math.round(minutes % 60)).padStart(2, '0')} min`;
const smooth = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

/** Positions from 0 to 1 for each view, with y counted from the bottom. */
function arrange(runners: Runner[]): Place[][] {
  const between = (value: number, low: number, high: number) => Math.min(1, Math.max(0, (value - low) / (high - low)));
  const time = (r: Runner) => between(r.finish, 140, 330);
  const slots = 56;
  const stack = (from: number, height: number, side: 1 | -1, use: (r: Runner) => boolean, into: Place[]) => {
    const counts = new Array<number>(slots + 1).fill(0);
    const order = runners.map((r, i) => ({ r, i })).filter(({ r }) => use(r));
    for (const { r } of order) counts[Math.floor(time(r) * slots)]!++;
    const most = Math.max(...counts);
    counts.fill(0);
    for (const { r, i } of order) {
      const slot = Math.floor(time(r) * slots);
      into[i] = [(slot + 0.5) / (slots + 1), from + side * ((counts[slot]!++ + 0.5) / most) * height];
    }
  };
  const all: Place[] = [];
  const groups: Place[] = [];
  stack(0, 0.96, 1, () => true, all);
  stack(0.51, 0.47, 1, (r) => r.woman, groups);
  stack(0.49, 0.47, -1, (r) => !r.woman, groups);
  return [runners.map((r) => [between(r.weekly, 0, 112), time(r)]), all, groups];
}

/** The runners of a sample dataset, one dot each. The dots stay the same while the question changes. */
export function Field() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [runners, setRunners] = useState<Runner[] | null>(null);
  const [view, setView] = useState(0);
  const [playing, setPlaying] = useState(() => !matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [near, setNear] = useState<Runner | null>(null);
  const theme = useTheme((s) => s.theme);
  const scene = useRef<{ from: Place[]; to: Place[]; now: Place[]; start: number; pointer: Place | null; frame: number }>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${import.meta.env.BASE_URL}gallery/marathon.csv`, { signal: controller.signal })
      .then((response) => response.text())
      .then((text) => {
        const rows = text.trim().split('\n').slice(1).map((line) => line.split(','));
        setRunners(rows.map((c) => ({ age: Number(c[1]), woman: c[2] === 'women', weekly: Number(c[3]), finish: Number(c[5]) })));
      })
      // The picture is an extra: without it the page works as before.
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => document.visibilityState === 'visible' && setView((v) => (v + 1) % views.length), 6000);
    return () => clearInterval(timer);
  }, [playing]);

  useEffect(() => {
    const area = canvas.current;
    if (!area || !runners) return;
    const pen = area.getContext('2d')!;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const colours = paletteOf(theme);
    const to = arrange(runners)[view]!;
    const before = scene.current;
    const state = { from: before?.now ?? to.map(([x]): Place => [x, 0]), to, now: before?.now ?? to, start: performance.now(), pointer: before?.pointer ?? null, frame: 0 };
    scene.current = state;
    const draw = (time: number) => {
      state.frame = 0;
      const ratio = devicePixelRatio;
      const { clientWidth: w, clientHeight: h } = area;
      if (area.width !== Math.round(w * ratio) || area.height !== Math.round(h * ratio)) {
        area.width = Math.round(w * ratio);
        area.height = Math.round(h * ratio);
      }
      pen.setTransform(ratio, 0, 0, ratio, 0, 0);
      pen.clearRect(0, 0, w, h);
      const pad = 14;
      const passed = still ? Infinity : time - state.start;
      const lens = 84;
      state.now = state.to.map((end, i) => {
        // Each dot leaves a little later than the one before, from left to right.
        const t = smooth(Math.min(1, Math.max(0, (passed - 500 * state.from[i]![0]) / 900)));
        const start = state.from[i]!;
        return [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t];
      });
      const size = Math.max(1.6, Math.min(3, w / 260));
      const split = view === 2;
      state.now.forEach(([x, y], i) => {
        let px = pad + x * (w - 2 * pad);
        let py = h - pad - y * (h - 2 * pad);
        let r = size;
        if (state.pointer) {
          const [dx, dy] = [px - state.pointer[0], py - state.pointer[1]];
          const d = Math.hypot(dx, dy);
          if (d < lens) {
            const pull = 1 - d / lens;
            // Dots under the lens spread out and grow, as under glass.
            px += dx * 0.55 * pull;
            py += dy * 0.55 * pull;
            r += 3 * pull;
          }
        }
        pen.globalAlpha = 0.78;
        pen.fillStyle = colours.series[split && !runners[i]!.woman ? 1 : 0]!;
        pen.beginPath();
        pen.arc(px, py, r, 0, 7);
        pen.fill();
      });
      pen.globalAlpha = 1;
      if (state.pointer) {
        const [x, y] = state.pointer;
        pen.strokeStyle = colours.ink;
        pen.lineWidth = 2.5;
        pen.beginPath();
        pen.arc(x, y, lens, 0, 7);
        pen.moveTo(x + lens * 0.71, y + lens * 0.71);
        pen.lineTo(x + lens * 1.05, y + lens * 1.05);
        pen.stroke();
      }
      if (passed < 1500) ask();
    };
    const ask = () => (state.frame ||= requestAnimationFrame(draw));
    const move = (event: PointerEvent) => {
      const box = area.getBoundingClientRect();
      const pointer: Place = [event.clientX - box.x, event.clientY - box.y];
      state.pointer = pointer;
      let [best, found] = [30, null as Runner | null];
      state.now.forEach(([x, y], i) => {
        const d = Math.hypot(14 + x * (box.width - 28) - pointer[0], box.height - 14 - y * (box.height - 28) - pointer[1]);
        if (d < best) [best, found] = [d, runners[i]!];
      });
      setNear(found);
      ask();
    };
    const leave = () => {
      state.pointer = null;
      setNear(null);
      ask();
    };
    const watcher = new ResizeObserver(ask);
    watcher.observe(area);
    area.addEventListener('pointermove', move);
    area.addEventListener('pointerleave', leave);
    ask();
    return () => {
      cancelAnimationFrame(state.frame);
      watcher.disconnect();
      area.removeEventListener('pointermove', move);
      area.removeEventListener('pointerleave', leave);
    };
  }, [runners, view, theme]);

  const { caption, x, y } = views[view]!;
  return (
    <figure className="min-w-0" aria-label="Example: 1,200 marathon runners">
      <p className="text-xs text-muted">{y}</p>
      <canvas ref={canvas} role="img" aria-label={`One dot for each of 1,200 runners. ${caption}`} className="mt-1 block h-72 w-full border-b border-l border-line sm:h-96" />
      <p className="mt-1 text-right text-xs text-muted">{x}</p>
      <figcaption className="mt-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-h-12 min-w-0 flex-1 basis-64 text-sm leading-relaxed">
          <p className="font-medium">{caption}</p>
          <p className="text-muted">
            {near ? `${near.woman ? 'Woman' : 'Man'}, ${near.age}, ${Math.round(near.weekly)} km a week, finished in ${clock(near.finish)}` : 'The same 1,200 runners each time, from practice data invented for this project.'}
          </p>
        </div>
        <div className="flex items-center gap-1" role="group" aria-label="View of the example">
          {views.map(({ name }, i) => (
            <button
              key={name}
              type="button"
              aria-pressed={i === view}
              onClick={() => {
                setPlaying(false);
                setView(i);
              }}
              className="min-h-8 rounded-md px-2.5 text-xs font-medium text-muted hover:text-ink aria-pressed:bg-raised aria-pressed:text-ink"
            >
              {name}
            </button>
          ))}
          <button type="button" aria-label={playing ? 'Pause' : 'Play'} onClick={() => setPlaying(!playing)} className="rounded-md p-2 text-muted hover:bg-raised hover:text-ink">
            {playing ? <Pause size={14} aria-hidden /> : <Play size={14} aria-hidden />}
          </button>
        </div>
      </figcaption>
    </figure>
  );
}
