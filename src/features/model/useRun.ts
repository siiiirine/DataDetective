import type { ModelConfig } from '@/core/modelling';
import type { Part } from '@/core/investigation';
import { dataWorker } from '@/workers/clients';
import type { CallOptions } from '@/workers/protocol';
import { callPython, ensurePrepared } from '@/workers/python';

export type Ask = <T>(name: string, args: unknown[], label: string, options: CallOptions) => Promise<T>;

export const runKey = (version: string, part: Part, config: ModelConfig) => JSON.stringify([version, part, config]);

export function askFor(version: string, part: Part, config: ModelConfig): Ask {
  const key = runKey(version, part, config);
  return async (name, args, label, options) => {
    await ensurePrepared(key, () => dataWorker.call('modelTable', { request: config, part }, options), config, options);
    return callPython('model', name, args, label, options);
  };
}
