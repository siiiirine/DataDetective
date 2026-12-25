import type { PyodideAPI } from 'pyodide';
import type { PyCallable, PyDict } from 'pyodide/ffi';
import { AppError } from '@/core/errors';
import modelSource from '@/python/model.py?raw';
import seriesSource from '@/python/series.py?raw';
import checkSource from '@/python/check.py?raw';
import { pythonFunctions, type PythonCheck, type PythonContract, type PythonModule } from './contracts';
import { serve, type Context } from './protocol';

const sources: Record<PythonModule, { code: string; packages: string[] }> = {
  model: { code: modelSource, packages: ['scikit-learn', 'lightgbm'] },
  series: { code: seriesSource, packages: ['statsmodels'] },
};
const loaded = new Map<PythonModule, PyDict>();

let runtime: Promise<PyodideAPI> | null = null;

async function start({ report }: Context): Promise<PyodideAPI> {
  const base = new URL(`${import.meta.env.BASE_URL}pyodide/`, self.location.origin).href;
  report({ fraction: null, label: 'Starting Python' });
  const { loadPyodide } = (await import(/* @vite-ignore */ `${base}pyodide.mjs`)) as typeof import('pyodide');
  const python = await loadPyodide({ indexURL: base, packageBaseUrl: base });
  report({ fraction: null, label: 'Loading scikit-learn' });
  await python.loadPackage('scikit-learn', { errorCallback: (text) => console.error(text) });
  // Importing is the slow part of a first run, so it belongs to loading rather than training.
  await python.runPythonAsync(
    'import sklearn.datasets, sklearn.linear_model, sklearn.model_selection, sklearn.pipeline, sklearn.preprocessing',
  );
  return python;
}

function load(context: Context): Promise<PyodideAPI> {
  runtime ??= start(context).catch((error: unknown) => {
    runtime = null; // allow a retry after a failed download
    throw new AppError('internal', `Python could not start: ${error instanceof Error ? error.message : String(error)}`);
  });
  return runtime;
}

/** Loads a module once. Its data stays in memory until this worker is replaced. */
async function moduleOf(name: PythonModule, context: Context): Promise<{ python: PyodideAPI; scope: PyDict }> {
  const python = await load(context);
  let scope = loaded.get(name);
  if (!scope) {
    const { code, packages } = sources[name];
    context.report({ fraction: null, label: 'Loading the analysis tools' });
    await python.loadPackage(packages, { errorCallback: (text) => console.error(text) });
    scope = python.toPy({ __name__: name }) as PyDict;
    await python.runPythonAsync(code, { globals: scope });
    loaded.set(name, scope);
  }
  return { python, scope };
}

/** Pyodide turns undefined into None, but null into a separate JsNull object. */
function forPython(value: unknown): unknown {
  if (value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value) || ArrayBuffer.isView(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, forPython(item)]));
}

/** Problems raised on purpose carry a message for the person. Others are faults of the program. */
function explain(error: unknown): unknown {
  if (!(error instanceof Error) || !('type' in error)) return error;
  const last = error.message.trim().split('\n').at(-1) ?? '';
  const text = last.replace(/^[\w.]+:\s*/, '');
  if (error.type === 'Refused') return new AppError('invalid-input', text);
  if (error.type === 'MemoryError') return new AppError('resource-limit', 'Python ran out of memory. Use fewer rows or features.');
  return new AppError('internal', last);
}

serve<PythonContract>(self, {
  async call({ module, name, args, label }, context) {
    if (!(pythonFunctions[module] as readonly string[]).includes(name)) throw new AppError('unsupported', `Unknown function "${name}".`);
    const { scope } = await moduleOf(module, context);
    context.report({ fraction: null, label });
    // Lets the message above be sent before Python occupies this thread.
    await context.checkpoint();
    const run = scope.get(name) as PyCallable;
    try {
      const result = run(...args.map(forPython)) as unknown;
      return typeof result === 'string' ? (JSON.parse(result) as unknown) : result;
    } catch (error) {
      throw explain(error);
    } finally {
      run.destroy();
    }
  },

  async check({ seed }, context) {
    const began = performance.now();
    const python = await load(context);
    const loadMs = performance.now() - began;
    context.report({ fraction: null, label: 'Training a test model' });
    const ran = performance.now();
    const scope = python.toPy({ seed }) as PyDict;
    try {
      const json = (await python.runPythonAsync(`${checkSource}\nrun(seed)`, { globals: scope })) as string;
      const result = JSON.parse(json) as Omit<PythonCheck, 'loadMs' | 'runMs'>;
      return { ...result, loadMs, runMs: performance.now() - ran };
    } finally {
      scope.destroy();
    }
  },
});
