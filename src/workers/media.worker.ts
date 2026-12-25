import { AppError, toAppError } from '@/core/errors';
import { importFile } from '@/data/parse';
import { fromTable, gather, type Content, type Gathered, type RawItem } from '@/media/gather';
import { findings, judge, pick } from '@/media/judge';
import { imageMeasures, measureImage, measureSignal, measureText, signalMeasures, signalPreview, textMeasures } from '@/media/measure';
import { writePack } from '@/media/pack';
import type { Measured, MediaKind } from '@/media/types';
import type { MediaContract, MediaResult } from './contracts';
import { serve, type Context } from './protocol';

export const itemLimit = 50_000;
const previewSide = 224;
let opened: Gathered | null = null;

const shape: Record<MediaKind, string[]> = { images: ['width', 'height', 'shape ratio', 'colours', 'format', 'kilobytes'], signals: ['steps', 'channels', 'seconds'], texts: [] };
const measures: Record<MediaKind, readonly string[]> = { images: imageMeasures, signals: signalMeasures, texts: textMeasures };

async function digest(bytes: ArrayBuffer | Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash.subarray(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
}

function canvas(width: number, height: number) {
  if (typeof OffscreenCanvas === 'undefined') throw new AppError('unsupported', 'This browser cannot process images in the background. Use a current version of Chrome, Edge, Firefox or Safari.');
  const area = new OffscreenCanvas(width, height);
  const pen = area.getContext('2d', { willReadFrequently: true });
  if (!pen) throw new AppError('unsupported', 'This browser cannot process images in the background.');
  return { area, pen };
}
const formats = [['PNG', /^\x89PNG/], ['JPEG', /^\xff\xd8\xff/], ['GIF', /^GIF8/], ['WebP', /^RIFF[^]{4}WEBP/], ['BMP', /^BM/], ['AVIF', /^[^]{4}ftypavi/]] as const;

async function measureOne(item: RawItem, content: Content): Promise<Measured> {
  const base = { name: item.name, label: item.label.slice(0, 200), split: item.split.slice(0, 100) };
  if (content.type === 'text') {
    const m = measureText(content.text);
    const cut = [...content.text.slice(0, 4000)].slice(0, 2000).join('');
    const same = content.text.toLowerCase().replace(/\s+/g, ' ').trim();
    return { ...base, ...m, shape: [m.values[0]!, m.values[1]!], texts: [], tiny: null, preview: new TextEncoder().encode(cut), hash: await digest(new TextEncoder().encode(same)) };
  }
  if (content.type === 'signal') {
    const m = measureSignal(content.channels, content.rate);
    const length = content.channels[0]?.length ?? 0;
    const bytes = await new Blob(content.channels.map((c) => c as Float32Array<ArrayBuffer>)).arrayBuffer();
    return { ...base, ...m, shape: [length, content.channels.length], texts: [String(length), String(content.channels.length), content.rate ? String(Number((length / content.rate).toPrecision(6))) : ''], tiny: null, preview: signalPreview(content.channels), hash: await digest(bytes) };
  }
  let source: ImageBitmap | OffscreenCanvas;
  let format = 'Array';
  let kilobytes: number;
  let bytes: ArrayBuffer | Uint8Array<ArrayBuffer>;
  if (content.type === 'pixels') {
    const { area, pen } = canvas(content.width, content.height);
    pen.putImageData(new ImageData(content.rgba, content.width, content.height), 0, 0);
    source = area;
    bytes = new Uint8Array(content.rgba.buffer);
    kilobytes = bytes.length / 1000;
  } else {
    bytes = await content.blob.arrayBuffer();
    const head = String.fromCharCode(...new Uint8Array(bytes).subarray(0, 16));
    format = formats.find(([, test]) => test.test(head))?.[0] ?? 'Other';
    kilobytes = bytes.byteLength / 1000;
    source = await createImageBitmap(new Blob([bytes])).catch(() => {
      throw new AppError('invalid-input', format === 'Other' ? 'Not an image this browser can open' : 'Damaged or cut off');
    });
  }
  const { width, height } = source;
  const reduce = (side: number) => {
    const scale = Math.min(1, side / Math.max(width, height));
    const { area, pen } = canvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    pen.imageSmoothingQuality = 'high';
    pen.drawImage(source, 0, 0, area.width, area.height);
    return { area, pen };
  };
  const small = reduce(256);
  const m = measureImage(small.pen.getImageData(0, 0, small.area.width, small.area.height).data, small.area.width, small.area.height);
  // Small images stay exact; large ones become small photographs.
  const exact = Math.max(width, height) <= 96 || m.transparent;
  const preview = await reduce(previewSide).area.convertToBlob(exact ? { type: 'image/png' } : { type: 'image/jpeg', quality: 0.82 });
  if ('close' in source) source.close();
  return {
    ...base,
    shape: [width, height],
    values: m.values,
    texts: [String(width), String(height), String(Number((width / height).toPrecision(4))), m.grey ? 'grey' : 'colour', format, String(Number(kilobytes.toPrecision(4)))],
    descriptor: m.descriptor,
    tiny: m.tiny,
    sums: m.sums,
    preview: new Uint8Array(await preview.arrayBuffer()),
    hash: await digest(bytes),
  };
}

const quote = (cell: string) => (/[",\r\n]|^\s|\s$/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);

async function measureAll(source: Gathered, reading: string, size: number, { report, checkpoint }: Context): Promise<MediaResult> {
  const kind: MediaKind = /pixels|grey/.test(reading) ? 'images' : reading ? 'signals' : (source.plan.kind as MediaKind);
  const all = source.items(reading, size);
  if (all.length < 2) throw new AppError('invalid-input', all.length ? 'A dataset needs at least two items.' : 'With these choices there is nothing to measure.');
  const chosen = pick(all.length, itemLimit).map((i) => all[i]!);
  const notices = [...source.plan.notes];
  if (chosen.length < all.length) notices.push(`Only a random sample of ${itemLimit.toLocaleString('en')} of ${all.length.toLocaleString('en')} items was read, to fit this browser tab.`);
  const results: (Measured | null)[] = chosen.map(() => null);
  const unreadable: { name: string; reason: string }[] = [];
  let next = 0;
  let done = 0;
  let stopped: unknown = null;
  const lane = async () => {
    while (next < chosen.length && !stopped) {
      const i = next++;
      try {
        results[i] = await measureOne(chosen[i]!, await chosen[i]!.load());
      } catch (error) {
        const problem = toAppError(error);
        if (problem.code === 'resource-limit' || (problem.code === 'unsupported' && /browser/.test(problem.message))) throw problem;
        unreadable.push({ name: chosen[i]!.name, reason: problem.message });
      }
      done++;
      if (i % 24 === 0) {
        report({ label: `Measuring ${done.toLocaleString('en')} of ${chosen.length.toLocaleString('en')}`, fraction: (0.75 * done) / chosen.length });
        await checkpoint();
      }
    }
  };
  await Promise.all(Array.from({ length: 8 }, () => lane().catch((error: unknown) => {
    stopped = error;
    throw error;
  })));
  const items = results.filter((m) => m !== null);
  if (items.length < 2) throw new AppError('invalid-input', `Almost none of the files could be read. ${unreadable[0]?.reason ?? ''}`);
  const names = [...measures[kind]];
  const health = await judge(kind, items, names, async (label, fraction) => {
    report({ label, fraction: fraction === null ? null : 0.75 + 0.25 * fraction });
    await checkpoint();
  });

  const [labelled, divided, timed] = [items.some((m) => m.label), items.some((m) => m.split), kind === 'signals' && items.every((m) => m.texts[2])];
  const keep = shape[kind].map((name) => name !== 'seconds' || timed);
  const repeated = new Set(health.copies.flatMap((c) => c.items));
  const header = ['file', ...(labelled ? ['label'] : []), ...(divided ? ['split'] : []), ...shape[kind].filter((_, i) => keep[i]), ...names, 'has a copy'];
  const lines = items.map((m, i) => [m.name, ...(labelled ? [m.label] : []), ...(divided ? [m.split] : []), ...m.texts.filter((_, k) => keep[k]), ...m.values.map((v) => (v === null ? '' : String(Number(v.toPrecision(6))))), repeated.has(i) ? 'yes' : 'no'].map(quote).join(','));

  let at = 0;
  const channels = Math.max(...items.map((m) => m.sums.length / 3));
  const head = {
    version: 1 as const,
    kind,
    measures: names,
    channels: kind === 'images' ? ['red', 'green', 'blue'] : Array.from({ length: channels }, (_, c) => source.channels[c] ?? `channel ${c + 1}`),
    rate: null,
    items: items.map((m) => {
      const item = { name: m.name, label: m.label, split: m.split, values: m.values.map((v) => (v === null ? null : Number(v.toPrecision(6)))), at, size: m.preview.length, shape: m.shape };
      at += m.preview.length;
      return item;
    }),
    sums: items.map((m) => m.sums),
    health: { ...health, unreadable, notices },
  };
  return {
    csv: `${header.map(quote).join(',')}\r\n${lines.join('\r\n')}\r\n`,
    pack: writePack(head, items.map((m) => m.preview)),
    labelled,
    summary: { kind, items: items.length, findings: findings(head).map((f) => `${f.title}. ${f.detail}`) },
  };
}

serve<MediaContract>(self, {
  async inspect({ files }) {
    opened = await gather(files);
    return { plan: opened.plan, table: opened.table ? { name: opened.table.path.split('/').at(-1)!, blob: await opened.table.read() } : null };
  },
  measure({ reading, size }, context) {
    if (!opened) throw new AppError('invalid-input', 'Choose the files again.');
    return measureAll(opened, reading, size, context);
  },
  async fromTable({ fileName, buffer, settings, use }, context) {
    const { dataset } = await importFile(fileName, buffer, settings);
    return measureAll(fromTable(dataset, use), '', 0, context);
  },
});
