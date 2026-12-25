import type { ModelConfig, ModelTable } from '@/core/modelling';
import { pythonWorker } from './clients';
import type { PythonModule } from './contracts';
import type { CallOptions } from './protocol';

export async function callPython<T>(module: PythonModule, name: string, args: unknown[], label: string, options: CallOptions): Promise<T> {
  return (await pythonWorker.call('call', { module, name, args, label }, options)) as T;
}

/** The layout model.py expects: one long array holding the columns one after another. */
export function packed(table: ModelTable) {
  const rows = table.rowIds.length;
  const values = new Float64Array(rows * table.columns.length);
  table.columns.forEach((c, i) => values.set(c.values, i * rows));
  return {
    columns: JSON.stringify(table.columns.map(({ name, kind, labels, fill, cap }) => ({ name, kind, labels, fill, cap }))),
    values,
    texts: Object.fromEntries(table.columns.filter((c) => c.texts).map((c) => [c.name, c.texts])),
    target: table.target?.values ?? new Float64Array(rows),
    labels: table.target?.labels ?? [],
    by: table.splitBy,
    ids: table.rowIds,
  };
}

/** Makes sure Python holds this table, sending it again if the worker was replaced since. */
export async function ensurePrepared(key: string, table: () => Promise<ModelTable>, config: ModelConfig, options: CallOptions): Promise<void> {
  if (await callPython<boolean>('model', 'ready', [key], 'Preparing the data', options)) return;
  await callPython('model', 'prepare', [key, packed(await table()), JSON.stringify(config)], 'Preparing the data', options);
}
