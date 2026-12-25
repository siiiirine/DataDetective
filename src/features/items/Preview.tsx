import { useEffect, useRef } from 'react';
import type { Pack } from '@/media/pack';
import { paletteOf } from '@/ui/chart/options';
import { useTheme } from '@/ui/theme';
import { useQuery } from '@/ui/useQuery';

/** What an item looks like. The text beside it carries its name, so the picture itself is described only when asked. */
export function Preview({ pack, item, large = false, alt = '' }: { pack: Pack; item: number; large?: boolean; alt?: string }) {
  const { kind } = pack.header;
  if (kind === 'images') return <Picture pack={pack} item={item} alt={alt} large={large} />;
  if (kind === 'signals') return <Signal pack={pack} item={item} alt={alt} large={large} />;
  return <Words pack={pack} item={item} large={large} />;
}

function Picture({ pack, item, alt, large }: { pack: Pack; item: number; alt: string; large: boolean }) {
  const image = useRef<HTMLImageElement>(null);
  const small = Math.max(...pack.header.items[item]!.shape) <= 96;
  useEffect(() => {
    const url = URL.createObjectURL(pack.preview(item));
    const element = image.current;
    if (element) element.src = url;
    return () => URL.revokeObjectURL(url);
  }, [pack, item]);
  // Tiny images are shown with their real pixels instead of a blur.
  return <img ref={image} alt={alt} className={`size-full ${large ? 'max-h-[56vh] object-contain' : 'object-cover'}`} style={small ? { imageRendering: 'pixelated' } : undefined} />;
}

function Signal({ pack, item, alt, large }: { pack: Pack; item: number; alt: string; large: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = useTheme((s) => s.theme);
  useEffect(() => {
    let live = true;
    let values: Float32Array | null = null;
    const area = canvas.current!;
    const draw = () => {
      if (!values) return;
      const { clientWidth: w, clientHeight: h } = area;
      const ratio = devicePixelRatio;
      area.width = Math.round(w * ratio);
      area.height = Math.round(h * ratio);
      const pen = area.getContext('2d')!;
      pen.scale(ratio, ratio);
      const colours = paletteOf(theme).series;
      const [channels, slots] = [values[0]!, values[1]!];
      const at = (c: number, s: number, high: 0 | 1) => values![2 + 2 * (c * slots + s) + high]!;
      let [low, high] = [Infinity, -Infinity];
      for (let i = 2; i < values.length; i++) if (Number.isFinite(values[i]!)) [low, high] = [Math.min(low, values[i]!), Math.max(high, values[i]!)];
      const y = (v: number) => (high > low ? 6 + ((high - v) / (high - low)) * (h - 12) : h / 2);
      pen.lineWidth = large ? 1.75 : 1.4;
      pen.lineJoin = 'round';
      for (let c = 0; c < channels; c++) {
        pen.strokeStyle = colours[c % colours.length]!;
        pen.beginPath();
        let open = false;
        for (let s = 0; s < slots; s++) {
          const x = slots > 1 ? (s / (slots - 1)) * w : w / 2;
          const [a, b] = [at(c, s, 0), at(c, s, 1)];
          // A gap in the line shows where values are missing.
          if (!Number.isFinite(a)) {
            open = false;
            continue;
          }
          if (open) pen.lineTo(x, y(a));
          else pen.moveTo(x, y(a));
          if (b !== a) pen.lineTo(x, y(b));
          open = true;
        }
        pen.stroke();
      }
    };
    void pack
      .preview(item)
      .arrayBuffer()
      .then((buffer) => {
        if (!live) return;
        values = new Float32Array(buffer);
        draw();
      });
    const watcher = new ResizeObserver(draw);
    watcher.observe(area);
    return () => {
      live = false;
      watcher.disconnect();
    };
  }, [pack, item, theme, large]);
  return <canvas ref={canvas} {...(alt ? { role: 'img', 'aria-label': alt } : { 'aria-hidden': true })} className={`block w-full ${large ? 'h-72' : 'h-full'}`} />;
}

function Words({ pack, item, large }: { pack: Pack; item: number; large: boolean }) {
  const { data } = useQuery(String(item), () => pack.preview(item).text());
  return <p className={`text-left text-sm leading-relaxed break-words whitespace-pre-wrap ${large ? 'max-h-[56vh] overflow-auto' : 'line-clamp-6 p-3'}`}>{data ?? ''}</p>;
}
