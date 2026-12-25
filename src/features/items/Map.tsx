import { Minus, Plus, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Pack } from '@/media/pack';
import { paletteOf } from '@/ui/chart/options';
import { count } from '@/ui/format';
import { Panel } from '@/ui/Panel';
import { useTheme } from '@/ui/theme';

interface Camera {
  x: number;
  y: number;
  zoom: number;
}
const start: Camera = { x: 0, y: 0, zoom: 1 };

/** Similar items lie close together. Images are drawn as themselves, everything else as dots. */
export function MapView({ pack, labels, onOpen }: { pack: Pack; labels: Record<string, string>; onOpen: (item: number) => void }) {
  const { health, items, kind } = pack.header;
  const theme = useTheme((s) => s.theme);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pictures = useRef(new Map<number, ImageBitmap>());
  const camera = useRef<Camera>({ ...start });
  const redraw = useRef<() => void>(() => undefined);
  const [near, setNear] = useState<number | null>(null);
  const colours = paletteOf(theme);
  const named = health.labels.slice(0, colours.series.length).map((l) => l.label);
  const colourOf = (item: number) => {
    const at = named.indexOf(labels[String(item)] ?? items[item]!.label);
    return at < 0 ? colours.muted : colours.series[at]!;
  };
  const latest = useRef(colourOf);
  useEffect(() => {
    latest.current = colourOf;
    redraw.current();
  });

  useEffect(() => {
    if (kind !== 'images') return;
    let live = true;
    const kept = pictures.current;
    void (async () => {
      for (const [n, [item]] of health.map.entries()) {
        if (!live) return;
        const bitmap = await createImageBitmap(pack.preview(item)).catch(() => null);
        if (bitmap) kept.set(item, bitmap);
        if (n % 40 === 0) redraw.current();
      }
      redraw.current();
    })();
    return () => {
      live = false;
      for (const bitmap of kept.values()) bitmap.close();
      kept.clear();
    };
  }, [pack, kind, health.map]);

  useEffect(() => {
    const area = canvas.current!;
    const pen = area.getContext('2d')!;
    const xs = health.map.map((m) => m[1]);
    const ys = health.map.map((m) => m[2]);
    const middle = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2] as const;
    const span = [Math.max(...xs) - Math.min(...xs) || 1, Math.max(...ys) - Math.min(...ys) || 1] as const;
    let frame = 0;
    let hovered: number | null = null;
    const place = (x: number, y: number) => {
      const { clientWidth: w, clientHeight: h } = area;
      const { x: cx, y: cy, zoom } = camera.current;
      const fit = Math.min((w - 70) / span[0], (h - 70) / span[1]) * zoom;
      return [w / 2 + (x - middle[0]) * fit + cx, h / 2 + (y - middle[1]) * fit + cy] as const;
    };
    const side = () => (kind === 'images' ? 24 : 7) * Math.max(1, camera.current.zoom ** 0.75) * (health.map.length > 600 ? 0.8 : 1);
    const draw = () => {
      frame = 0;
      const ratio = devicePixelRatio;
      const { clientWidth: w, clientHeight: h } = area;
      area.width = Math.round(w * ratio);
      area.height = Math.round(h * ratio);
      pen.scale(ratio, ratio);
      const size = side();
      const one = (item: number, x: number, y: number, grown: number) => {
        const [px, py] = place(x, y);
        const s = size * grown;
        if (px < -s || py < -s || px > w + s || py > h + s) return;
        const picture = pictures.current.get(item);
        pen.fillStyle = latest.current(item);
        if (picture) {
          const scale = s / Math.max(picture.width, picture.height);
          const [pw, ph] = [picture.width * scale, picture.height * scale];
          pen.fillRect(px - pw / 2 - 2, py - ph / 2 - 2, pw + 4, ph + 4);
          pen.imageSmoothingEnabled = picture.width > 32;
          pen.drawImage(picture, px - pw / 2, py - ph / 2, pw, ph);
        } else {
          pen.strokeStyle = colours.surface;
          pen.lineWidth = 1.5;
          pen.beginPath();
          pen.arc(px, py, kind === 'images' ? 4 : s / 2 + 1, 0, 7);
          pen.fill();
          pen.stroke();
        }
      };
      let top: (typeof health.map)[number] | null = null;
      for (const entry of health.map) {
        if (entry[0] === hovered) top = entry;
        else one(entry[0], entry[1], entry[2], 1);
      }
      if (top) one(top[0], top[1], top[2], kind === 'images' ? 2.6 : 1.8);
    };
    const ask = () => (frame ||= requestAnimationFrame(draw));
    redraw.current = ask;
    const at = (event: MouseEvent) => {
      const box = area.getBoundingClientRect();
      return [event.clientX - box.x, event.clientY - box.y] as const;
    };
    const find = (event: MouseEvent) => {
      const [x, y] = at(event);
      let [best, found] = [Math.max(14, side() * 0.8), null as number | null];
      for (const [item, mx, my] of health.map) {
        const [px, py] = place(mx, my);
        const d = Math.hypot(px - x, py - y);
        if (d < best) [best, found] = [d, item];
      }
      return found;
    };
    let drag: { x: number; y: number; moved: boolean } | null = null;
    const down = (event: PointerEvent) => {
      drag = { x: event.clientX, y: event.clientY, moved: false };
      area.setPointerCapture(event.pointerId);
    };
    const move = (event: PointerEvent) => {
      if (drag) {
        const [dx, dy] = [event.clientX - drag.x, event.clientY - drag.y];
        if (!drag.moved && Math.hypot(dx, dy) < 4) return;
        camera.current.x += dx;
        camera.current.y += dy;
        drag = { x: event.clientX, y: event.clientY, moved: true };
        ask();
        return;
      }
      const found = find(event);
      if (found !== hovered) {
        hovered = found;
        setNear(found);
        area.style.cursor = found === null ? 'grab' : 'pointer';
        ask();
      }
    };
    const up = (event: PointerEvent) => {
      const clicked = drag && !drag.moved ? find(event) : null;
      drag = null;
      if (clicked !== null) onOpen(clicked);
    };
    const wheel = (event: WheelEvent) => {
      // The page keeps scrolling unless the wheel is clearly meant for the map.
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const [x, y] = at(event);
      const c = camera.current;
      const zoom = Math.min(12, Math.max(0.7, c.zoom * Math.exp(-event.deltaY / 300)));
      const [ox, oy] = [x - area.clientWidth / 2, y - area.clientHeight / 2];
      camera.current = { zoom, x: ox - ((ox - c.x) * zoom) / c.zoom, y: oy - ((oy - c.y) * zoom) / c.zoom };
      ask();
    };
    const watcher = new ResizeObserver(ask);
    watcher.observe(area);
    area.addEventListener('pointerdown', down);
    area.addEventListener('pointermove', move);
    area.addEventListener('pointerup', up);
    // The browser takes over when a touch turns out to be a scroll.
    const cancel = () => (drag = null);
    area.addEventListener('pointercancel', cancel);
    area.addEventListener('wheel', wheel, { passive: false });
    return () => {
      cancelAnimationFrame(frame);
      watcher.disconnect();
      area.removeEventListener('pointerdown', down);
      area.removeEventListener('pointermove', move);
      area.removeEventListener('pointerup', up);
      area.removeEventListener('pointercancel', cancel);
      area.removeEventListener('wheel', wheel);
    };
  }, [health, kind, onOpen, colours.surface]);

  const zoomBy = (factor: number) => {
    const c = camera.current;
    const zoom = Math.min(12, Math.max(0.7, c.zoom * factor));
    camera.current = factor === 0 ? { ...start } : { zoom, x: (c.x * zoom) / c.zoom, y: (c.y * zoom) / c.zoom };
    redraw.current();
  };
  const tool = 'rounded-md border border-line bg-surface p-2 text-muted hover:text-ink';
  const more = health.labels.length > named.length;
  return (
    <Panel title="Map of similar items" description={`${health.map.length < items.length ? `A random sample of ${count(health.map.length)} items.` : `All ${count(items.length)} items.`} Items that resemble each other lie close together. An item inside a cloud of another colour deserves a look.`}>
      {named.length > 0 && (
        <ul className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {[...named, ...(more ? ['Other labels'] : [])].map((name, i) => (
            <li key={name} className="flex items-center gap-2">
              <span aria-hidden className="size-3 rounded-sm" style={{ background: i < named.length ? colours.series[i] : colours.muted }} />
              {name}
            </li>
          ))}
        </ul>
      )}
      <div className="relative overflow-hidden rounded-md border border-line bg-canvas">
        <canvas ref={canvas} role="img" aria-label={`Map of ${count(health.map.length)} items by similarity. The Gallery and Health views list the same items.`} className="block h-[min(70vh,42rem)] w-full cursor-grab touch-pan-y" />
        <div className="absolute top-3 right-3 grid gap-1.5">
          <button type="button" aria-label="Zoom in" className={tool} onClick={() => zoomBy(1.5)}>
            <Plus size={16} aria-hidden />
          </button>
          <button type="button" aria-label="Zoom out" className={tool} onClick={() => zoomBy(1 / 1.5)}>
            <Minus size={16} aria-hidden />
          </button>
          <button type="button" aria-label="Show everything" className={tool} onClick={() => zoomBy(0)}>
            <RotateCcw size={16} aria-hidden />
          </button>
        </div>
        <p className="pointer-events-none absolute bottom-3 left-3 max-w-[80%] truncate rounded-md border border-line bg-surface px-2.5 py-1 text-xs">
          {near === null ? 'Drag to move. Ctrl and wheel to zoom. Click an item to open it.' : `${labels[String(near)] ?? (items[near]!.label || 'No label')} · ${items[near]!.name.split('/').at(-1)!}`}
        </p>
      </div>
      <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted">Made with t-SNE. Only closeness has a meaning: the directions, the size of a cloud and the distance between far clouds do not.</p>
    </Panel>
  );
}
