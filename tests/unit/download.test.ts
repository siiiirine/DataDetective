import { afterEach, describe, expect, it, vi } from 'vitest';
import { collect, current, type Shelf, type Transfer } from '@/workers/download';

const quick = { stall: 60, waits: [1, 1, 1] };
const bytes = (n: number, fill = 7) => new Uint8Array(n).fill(fill);
function memory(): Shelf & { kept: Map<string, ArrayBuffer> } {
  const kept = new Map<string, ArrayBuffer>();
  return { kept, get: (name) => Promise.resolve(kept.get(name) ?? null), put: (name, data) => Promise.resolve(void kept.set(name, data)) };
}
/** Sends the given parts, then ends, breaks or falls silent. */
function answer(parts: Uint8Array[], ending: 'end' | 'break' | 'silence' = 'end') {
  return (signal: AbortSignal | null | undefined) =>
    new Response(
      new ReadableStream({
        async start(controller) {
          for (const part of parts) {
            controller.enqueue(part);
            await new Promise((resolve) => setTimeout(resolve, 1));
          }
          if (ending === 'end') controller.close();
          else if (ending === 'break') controller.error(new TypeError('network'));
          else signal?.addEventListener('abort', () => controller.error(signal.reason));
        },
      }),
    );
}
function network(replies: Record<string, ReturnType<typeof answer>[]>) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    const name = url.split('/').at(-1)!;
    calls.push(name);
    const next = replies[name]?.shift();
    return next ? Promise.resolve(next(init?.signal)) : Promise.reject(new TypeError('offline'));
  });
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

describe('downloading the Python files', () => {
  it('survives a broken, a silent and a shortened answer', async () => {
    const calls = network({ a: [answer([bytes(4)], 'break'), answer([bytes(4)], 'silence'), answer([bytes(9)]), answer([bytes(4), bytes(6)])], b: [answer([bytes(5)])] });
    const seen: Transfer[] = [];
    const shelf = memory();
    const found = await collect('x/', [{ name: 'a', size: 10 }, { name: 'b', size: 5 }], shelf, (t) => seen.push({ ...t }), quick);
    expect(new Uint8Array(found.get('a')!)).toEqual(bytes(10));
    expect(calls.filter((c) => c === 'a')).toHaveLength(4);
    expect(seen.some((t) => t.retrying)).toBe(true);
    // Bytes of failed attempts are not counted twice.
    expect(Math.max(...seen.map((t) => t.done))).toBe(15);
    expect(seen.at(-1)).toEqual({ done: 15, total: 15, retrying: false });
    expect([...shelf.kept.keys()].sort()).toEqual(['a', 'b']);
  });

  it('gives up with a clear reason, and continues from what has arrived', async () => {
    const shelf = memory();
    const files = [{ name: 'a', size: 3 }, { name: 'b', size: 4 }];
    network({ a: [answer([bytes(3)])] });
    await expect(collect('x/', files, shelf, () => undefined, quick)).rejects.toMatchObject({ code: 'connection' });
    const calls = network({ b: [answer([bytes(4)])] });
    const seen: Transfer[] = [];
    expect((await collect('x/', files, shelf, (t) => seen.push(t), quick)).size).toBe(2);
    expect(calls).toEqual(['b']);
    expect(seen[0]).toMatchObject({ total: 4 });
  });

  it('replaces a saved file of the wrong size, and does not repeat a request for a file that is not there', async () => {
    const shelf = memory();
    shelf.kept.set('a', bytes(2).buffer);
    network({ a: [answer([bytes(3)])] });
    expect((await collect('x/', [{ name: 'a', size: 3 }], shelf, () => undefined, quick)).get('a')!.byteLength).toBe(3);
    const calls = network({ gone: [() => new Response('', { status: 404 })] });
    await expect(collect('x/', [{ name: 'gone', size: 3 }], memory(), () => undefined, quick)).rejects.toMatchObject({ code: 'internal' });
    expect(calls).toHaveLength(1);
  });

  it('uses the saved list of files without a connection, and the current one with it', async () => {
    const shelf = memory();
    network({ list: [answer([new TextEncoder().encode('one')])] });
    expect(await current('x/list', 'list', shelf, quick)).toBe('one');
    expect(await current('x/list', 'list', shelf, quick)).toBe('one');
    network({ list: [answer([new TextEncoder().encode('two')])] });
    expect(await current('x/list', 'list', shelf, quick)).toBe('two');
  });
});
