import type { DataContract, MediaContract, PythonContract } from './contracts';
import { WorkerClient } from './protocol';

/** Holds loaded datasets, so cancelling must not destroy it. */
export const dataWorker = new WorkerClient<DataContract>(
  () => new Worker(new URL('./data.worker.ts', import.meta.url), { type: 'module', name: 'data' }),
  'cooperative',
);

/** Python cannot be interrupted without shared memory, so cancelling replaces the worker. */
export const pythonWorker = new WorkerClient<PythonContract>(
  () => new Worker(new URL('./python.worker.ts', import.meta.url), { type: 'module', name: 'python' }),
  'terminate',
);

/** Measuring needs memory only while it runs, so cancelling replaces the worker. */
export const mediaWorker = new WorkerClient<MediaContract>(
  () => new Worker(new URL('./media.worker.ts', import.meta.url), { type: 'module', name: 'media' }),
  'terminate',
);
