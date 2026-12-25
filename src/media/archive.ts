import { AppError } from '@/core/errors';
import type { Source } from './types';

const maximumEntry = 1_000_000_000;

/** Reads the files of a zip archive. Contents are unpacked only when asked for. */
export async function zipEntries(zip: Blob): Promise<{ path: string; read: () => Promise<Blob> }[]> {
  const damaged = () => new AppError('invalid-input', 'This zip archive is damaged or uses an unsupported form.');
  const tailAt = Math.max(0, zip.size - 65_557);
  const tail = new DataView(await zip.slice(tailAt).arrayBuffer());
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw damaged();
  const total = tail.getUint16(end + 10, true);
  const size = tail.getUint32(end + 12, true);
  const start = tail.getUint32(end + 16, true);
  if (total === 0xffff || start === 0xffffffff) throw new AppError('unsupported', 'Archives with more than 65,534 files or above 4 GB cannot be read. Unpack it and choose the folder instead.');
  const directory = new DataView(await zip.slice(start, start + size).arrayBuffer());
  const entries: { path: string; read: () => Promise<Blob> }[] = [];
  for (let i = 0, at = 0; i < total; i++) {
    if (at + 46 > directory.byteLength || directory.getUint32(at, true) !== 0x02014b50) throw damaged();
    const [flags, method] = [directory.getUint16(at + 8, true), directory.getUint16(at + 10, true)];
    const [packed, unpacked] = [directory.getUint32(at + 20, true), directory.getUint32(at + 24, true)];
    const [nameSize, extraSize, noteSize] = [directory.getUint16(at + 28, true), directory.getUint16(at + 30, true), directory.getUint16(at + 32, true)];
    const local = directory.getUint32(at + 42, true);
    const path = new TextDecoder().decode(new Uint8Array(directory.buffer, at + 46, nameSize)).replaceAll('\\', '/');
    at += 46 + nameSize + extraSize + noteSize;
    if (path.endsWith('/')) continue;
    entries.push({
      path,
      read: async () => {
        if (flags & 1) throw new AppError('unsupported', 'The archive is protected with a password.');
        if (method !== 0 && method !== 8) throw new AppError('unsupported', `"${path}" is packed with a method browsers cannot read.`);
        if (unpacked > maximumEntry) throw new AppError('resource-limit', `"${path}" is too large to unpack in a browser tab.`);
        const head = new DataView(await zip.slice(local, local + 30).arrayBuffer());
        if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50) throw damaged();
        const from = local + 30 + head.getUint16(26, true) + head.getUint16(28, true);
        const body = zip.slice(from, from + packed);
        return method === 0 ? body : inflate(body, unpacked);
      },
    });
  }
  return entries;
}

/** Stops as soon as more arrives than was announced, so a manipulated archive cannot fill the memory. */
async function inflate(body: Blob, expected: number): Promise<Blob> {
  const reader = (body.stream()).pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > expected) {
      await reader.cancel();
      throw new AppError('invalid-input', 'The archive holds more data than it says.');
    }
    parts.push(value);
  }
  return new Blob(parts);
}

const hidden = /(^|\/)(__MACOSX|\.[^/]*|Thumbs\.db|desktop\.ini)(\/|$)/i;
export const extension = (path: string) => /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '';

export interface Entry {
  path: string;
  read: () => Promise<Blob>;
}

/** All files, with zip archives opened and system files left out. */
export async function listEntries(files: Source[]): Promise<Entry[]> {
  const entries: Entry[] = [];
  for (const { path, blob } of files) {
    if (extension(path) === 'zip') entries.push(...(await zipEntries(blob)));
    else entries.push({ path, read: () => Promise.resolve(blob) });
  }
  return entries.filter((e) => !hidden.test(e.path)).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
