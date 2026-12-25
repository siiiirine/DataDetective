import { describe, expect, it, vi } from 'vitest';
import { AppError } from '@/core/errors';
import { serve, WorkerClient, type Handlers, type Progress } from '@/workers/protocol';

type Demo = {
  double: { input: number; output: number };
  loop: { input: number; output: number };
  fail: { input: AppError | Error; output: never };
  hang: { input: null; output: never };
};

/** An in-process worker: messages are cloned and delivered asynchronously, as in a browser. */
function harness(cancelMode: 'cooperative' | 'terminate') {
  let steps = 0;
  let crash = () => {};
  const handlers: Handlers<Demo> = {
    double: (n) => n * 2,
    loop: async (n, context) => {
      for (let i = 0; i < n; i++) {
        context.report({ fraction: i / n, label: `step ${i}` });
        await context.checkpoint();
        steps++;
      }
      return n;
    },
    fail: () => {
      throw new AppError('resource-limit', 'too big');
    },
    hang: () => new Promise<never>(() => {}),
  };
  const create = vi.fn(() => {
    const toClient: ((e: MessageEvent) => void)[] = [];
    const toWorker: ((e: MessageEvent) => void)[] = [];
    const errors: ((e: ErrorEvent) => void)[] = [];
    let alive = true;
    const deliver = (targets: typeof toClient, data: unknown) => {
      const copy: unknown = structuredClone(data);
      setTimeout(() => alive && targets.forEach((f) => f({ data: copy } as MessageEvent)), 0);
    };
    serve<Demo>({ postMessage: (m) => deliver(toClient, m), addEventListener: (_, f) => void toWorker.push(f) }, handlers);
    crash = () => errors.forEach((f) => f({ message: 'boom' } as ErrorEvent));
    return {
      postMessage: (m: unknown) => deliver(toWorker, m),
      addEventListener: (type: string, f: never) => void (type === 'message' ? toClient : errors).push(f),
      terminate: vi.fn(() => (alive = false)),
    };
  });
  const client = new WorkerClient<Demo>(create, cancelMode);
  return { client, create, steps: () => steps, crash: () => crash() };
}

describe('worker protocol', () => {
  it('matches concurrent answers to their questions', async () => {
    const { client, create } = harness('cooperative');
    expect(await Promise.all([1, 2, 3].map((n) => client.call('double', n)))).toEqual([2, 4, 6]);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('reports progress in order', async () => {
    const seen: Progress[] = [];
    await harness('cooperative').client.call('loop', 3, { onProgress: (p) => seen.push(p) });
    expect(seen.map((p) => p.label)).toEqual(['step 0', 'step 1', 'step 2']);
  });

  it('keeps the error code across the worker boundary', async () => {
    await expect(harness('cooperative').client.call('fail', new Error())).rejects.toMatchObject({
      code: 'resource-limit',
      message: 'too big',
    });
  });

  it('rejects unknown and inherited method names', async () => {
    const { client } = harness('cooperative');
    await expect(client.call('toString' as 'double', 1)).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('cooperative cancel stops the work and keeps the worker', async () => {
    const { client, create, steps } = harness('cooperative');
    const controller = new AbortController();
    const job = client.call('loop', 100_000, { signal: controller.signal, onProgress: () => controller.abort() });
    await expect(job).rejects.toMatchObject({ code: 'cancelled' });
    expect(await client.call('double', 4)).toBe(8);
    const settled = steps();
    await new Promise((r) => setTimeout(r, 60));
    expect(steps()).toBe(settled);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('terminate cancel replaces a worker that cannot yield', async () => {
    const { client, create } = harness('terminate');
    const controller = new AbortController();
    const job = client.call('hang', null, { signal: controller.signal });
    controller.abort();
    await expect(job).rejects.toMatchObject({ code: 'cancelled' });
    expect(await client.call('double', 5)).toBe(10);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('does not start work for an already cancelled signal', async () => {
    const { client, create } = harness('cooperative');
    await expect(client.call('double', 1, { signal: AbortSignal.abort() })).rejects.toMatchObject({ code: 'cancelled' });
    expect(create).not.toHaveBeenCalled();
  });

  it('fails pending calls when the worker crashes, then recovers', async () => {
    const { client, crash } = harness('cooperative');
    const job = client.call('hang', null);
    crash();
    await expect(job).rejects.toMatchObject({ code: 'internal' });
    expect(await client.call('double', 2)).toBe(4);
  });
});
