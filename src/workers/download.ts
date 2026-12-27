import { AppError } from '@/core/errors';

/** Keeps downloaded files between visits. */
export interface Shelf {
  get(name: string): Promise<ArrayBuffer | null>;
  put(name: string, data: ArrayBuffer): Promise<void>;
}

export interface Patience {
  /** Milliseconds without a single byte before an attempt is given up. */
  stall: number;
  /** Milliseconds to wait before each further attempt. */
  waits: number[];
}
const patience: Patience = { stall: 20_000, waits: [1000, 2000, 5000, 10_000] };

export interface Transfer {
  /** Bytes that arrived, and bytes needed from the network in total. */
  done: number;
  total: number;
  retrying: boolean;
}

/** Waits, but not longer than until the connection is back. */
const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    const go = () => {
      clearTimeout(timer);
      globalThis.removeEventListener?.('online', go);
      resolve();
    };
    const timer = setTimeout(go, ms);
    globalThis.addEventListener?.('online', go, { once: true });
  });

async function attempt(url: string, size: number, stall: number, onBytes: (count: number) => void): Promise<ArrayBuffer> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), stall);
  };
  alive();
  try {
    const response = await fetch(url, { signal: controller.signal, cache: 'no-cache' });
    if (response.status === 404) throw new AppError('internal', `A file of the Python runtime is missing: ${url.split('/').at(-1)}`);
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    const data = new Uint8Array(size);
    const reader = response.body.getReader();
    let at = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      alive();
      if (at + value.length > size) throw new Error('The file is longer than expected.');
      data.set(value, at);
      at += value.length;
      onBytes(value.length);
    }
    if (at !== size) throw new Error('The file is incomplete.');
    return data.buffer;
  } finally {
    clearTimeout(timer);
  }
}

/** Repeats attempts that fail or fall silent. */
async function persist<T>(run: () => Promise<T>, { waits }: Patience, onRetry: () => void): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await run();
    } catch (error) {
      if (error instanceof AppError) throw error;
      const wait = waits[i];
      if (wait === undefined) throw new AppError('connection', 'The download stopped because the connection is too weak or was lost.', { cause: error });
      onRetry();
      await pause(wait);
    }
  }
}

/** Gets files of known sizes, from the shelf where possible, a few at a time. */
export async function collect(
  base: string, files: { name: string; size: number }[], shelf: Shelf, report: (transfer: Transfer) => void, given: Patience = patience,
): Promise<Map<string, ArrayBuffer>> {
  const found = new Map<string, ArrayBuffer>();
  const missing: typeof files = [];
  for (const file of files) {
    const saved = await shelf.get(file.name);
    if (saved?.byteLength === file.size) found.set(file.name, saved);
    else missing.push(file);
  }
  if (!missing.length) return found;

  const total = missing.reduce((sum, file) => sum + file.size, 0);
  let done = 0;
  const waiting = new Set<string>();
  const tell = () => report({ done, total, retrying: waiting.size > 0 });
  tell();
  const queue = [...missing];
  const work = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      const { name, size } = file;
      let own = 0;
      const data = await persist(
        () => {
          done -= own;
          own = 0;
          return attempt(base + name, size, given.stall, (count) => {
            own += count;
            done += count;
            waiting.delete(name);
            tell();
          });
        },
        given,
        () => {
          waiting.add(name);
          tell();
        },
      );
      found.set(name, data);
      await shelf.put(name, data);
    }
  };
  await Promise.all([work(), work(), work()]);
  return found;
}

/** A small text file that must be current, or the saved copy when there is no connection. */
export async function current(url: string, name: string, shelf: Shelf, given: Patience = patience): Promise<string> {
  const read = async () => {
    const response = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(given.stall) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.arrayBuffer();
  };
  const saved = await shelf.get(name);
  const data = saved ? await read().catch(() => saved) : await persist(read, given, () => undefined);
  if (data !== saved) await shelf.put(name, data);
  return new TextDecoder().decode(data);
}

/** The browser's own store. Without it, for example in some private windows, files are fetched every time. */
export function browserShelf(cacheName: string): Shelf {
  const address = (name: string) => `${globalThis.location.origin}/${cacheName}/${name}`;
  const opened = Promise.resolve().then(() => caches.open(cacheName)).catch(() => null);
  return {
    get: async (name) => {
      try {
        const saved = await (await opened)?.match(address(name));
        return saved ? await saved.arrayBuffer() : null;
      } catch {
        return null;
      }
    },
    put: async (name, data) => {
      try {
        await (await opened)?.put(address(name), new Response(data));
      } catch {
        // A full store only means downloading again next time.
      }
    },
  };
}
