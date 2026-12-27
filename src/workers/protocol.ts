import { AppError, toAppError, type ErrorCode } from '@/core/errors';

/** Maps each method name to its input and output, shared by both sides of a worker. */
export type Contract = Record<string, { input: unknown; output: unknown }>;

export interface Progress {
  /** 0 to 1, or null when the total is unknown. */
  fraction: number | null;
  label: string;
  /** Figures that change often, shown but not read aloud each time. */
  detail?: string;
}

type Incoming = { type: 'request'; id: number; method: string; input: unknown } | { type: 'cancel'; id: number };
type Outgoing =
  | { type: 'result'; id: number; output: unknown }
  | { type: 'error'; id: number; code: ErrorCode; message: string }
  | { type: 'progress'; id: number; progress: Progress };

/** The parts of Worker and DedicatedWorkerGlobalScope used here. */
export interface Port {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
}
export interface WorkerPort extends Port {
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  addEventListener(type: 'error', listener: (event: ErrorEvent) => void): void;
  terminate(): void;
}

export interface Context {
  report: (progress: Progress) => void;
  /** Call between chunks of work: lets a cancel message arrive, then throws if one has. */
  checkpoint: () => Promise<void>;
}

export type Handlers<C extends Contract> = {
  [M in keyof C]: (input: C[M]['input'], context: Context) => Promise<C[M]['output']> | C[M]['output'];
};

export function serve<C extends Contract>(port: Port, handlers: Handlers<C>): void {
  const active = new Map<number, { cancelled: boolean }>();
  const send = (message: Outgoing) => port.postMessage(message);

  port.addEventListener('message', (event) => {
    const message = event.data as Incoming;
    if (message.type === 'cancel') {
      const job = active.get(message.id);
      if (job) job.cancelled = true;
      return;
    }
    const { id, method, input } = message;
    const job = { cancelled: false };
    active.set(id, job);
    const context: Context = {
      report: (progress) => send({ type: 'progress', id, progress }),
      checkpoint: async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (job.cancelled) throw new AppError('cancelled', 'Cancelled.');
      },
    };
    void (async () => {
      try {
        const handler = Object.hasOwn(handlers, method) ? handlers[method] : undefined;
        if (!handler) throw new AppError('unsupported', `Unknown worker method "${method}".`);
        send({ type: 'result', id, output: await handler(input, context) });
      } catch (error) {
        const { code, message: text } = toAppError(error);
        send({ type: 'error', id, code, message: text });
      } finally {
        active.delete(id);
      }
    })();
  });
}

export interface CallOptions {
  signal?: AbortSignal;
  onProgress?: (progress: Progress) => void;
}

/**
 * - cooperative: asks the worker to stop at its next checkpoint, keeping loaded data.
 * - terminate: ends the worker at once and starts a new one on the next call. For code that cannot yield.
 */
export type CancelMode = 'cooperative' | 'terminate';

interface Pending {
  resolve(output: unknown): void;
  reject(error: AppError): void;
  onProgress: CallOptions['onProgress'];
}

export class WorkerClient<C extends Contract> {
  private worker: WorkerPort | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly create: () => WorkerPort;
  private readonly cancelMode: CancelMode;

  constructor(create: () => WorkerPort, cancelMode: CancelMode) {
    this.create = create;
    this.cancelMode = cancelMode;
  }

  call<M extends keyof C & string>(
    method: M,
    input: C[M]['input'],
    { signal, onProgress }: CallOptions = {},
  ): Promise<C[M]['output']> {
    const cancelled = () => new AppError('cancelled', 'Cancelled.');
    if (signal?.aborted) return Promise.reject(cancelled());
    const worker = (this.worker ??= this.start());
    const id = this.nextId++;

    return new Promise<unknown>((resolve, reject) => {
      const abort = () => {
        if (this.cancelMode === 'terminate') {
          this.stop(cancelled());
        } else {
          worker.postMessage({ type: 'cancel', id } satisfies Incoming);
          this.settle(id)?.reject(cancelled());
        }
      };
      const done = () => signal?.removeEventListener('abort', abort);
      this.pending.set(id, {
        resolve: (output) => (done(), resolve(output)),
        reject: (error) => (done(), reject(error)),
        onProgress,
      });
      signal?.addEventListener('abort', abort, { once: true });
      try {
        worker.postMessage({ type: 'request', id, method, input } satisfies Incoming);
      } catch (error) {
        this.settle(id)?.reject(toAppError(error));
      }
    });
  }

  dispose(): void {
    this.stop(new AppError('cancelled', 'The worker was closed.'));
  }

  private start(): WorkerPort {
    const worker = this.create();
    worker.addEventListener('message', (event: MessageEvent) => {
      const message = event.data as Outgoing;
      if (message.type === 'progress') this.pending.get(message.id)?.onProgress?.(message.progress);
      else if (message.type === 'result') this.settle(message.id)?.resolve(message.output);
      // A script that failed to load stays failed in its worker, so trying again needs a new one.
      else if (message.code === 'connection' && this.cancelMode === 'terminate') this.stop(new AppError(message.code, message.message));
      else this.settle(message.id)?.reject(new AppError(message.code, message.message));
    });
    worker.addEventListener('error', (event: ErrorEvent) => {
      if (this.worker === worker) this.stop(event.message ? new AppError('internal', event.message) : new AppError('connection', 'A part of the app could not be loaded.'));
    });
    return worker;
  }

  private settle(id: number): Pending | undefined {
    const entry = this.pending.get(id);
    this.pending.delete(id);
    return entry;
  }

  private stop(reason: AppError): void {
    this.worker?.terminate();
    this.worker = null;
    const entries = [...this.pending.values()];
    this.pending.clear();
    for (const entry of entries) entry.reject(reason);
  }
}
