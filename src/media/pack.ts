import { AppError } from '@/core/errors';
import { packHeaderSchema, type PackHeader } from './types';

const mark = 'DDMEDIA1';

/** One file: a mark, the size of the header, the header as JSON, then the previews one after another. */
export function writePack(header: PackHeader, previews: Uint8Array<ArrayBuffer>[]): Blob {
  const json = new TextEncoder().encode(JSON.stringify(header));
  const start = new Uint8Array(12);
  start.set(new TextEncoder().encode(mark));
  new DataView(start.buffer).setUint32(8, json.length, true);
  return new Blob([start, json, ...previews]);
}

export interface Pack {
  header: PackHeader;
  /** The preview of one item, read only when it is shown. */
  preview: (item: number) => Blob;
}

export async function readPack(blob: Blob): Promise<Pack> {
  const damaged = (cause?: unknown) => new AppError('invalid-input', 'The saved previews of this project are damaged.', { cause });
  const start = await blob.slice(0, 12).arrayBuffer();
  if (start.byteLength < 12 || new TextDecoder().decode(start.slice(0, 8)) !== mark) throw damaged();
  const size = new DataView(start).getUint32(8, true);
  let header: PackHeader;
  try {
    header = packHeaderSchema.parse(JSON.parse(await blob.slice(12, 12 + size).text()));
  } catch (error) {
    throw damaged(error);
  }
  const from = 12 + size;
  const items = header.items.length;
  const refs = [...header.health.copies.flatMap((c) => c.items), ...header.health.doubts.map((d) => d.item), ...header.health.unusual.map((u) => u.item), ...header.health.map.map((m) => m[0])];
  if (refs.some((i) => i >= items) || header.items.some((i) => from + i.at + i.size > blob.size)) throw damaged();
  return { header, preview: (i) => blob.slice(from + header.items[i]!.at, from + header.items[i]!.at + header.items[i]!.size) };
}
