import type { PyodideAPI } from 'pyodide';
import type { PyCallable, PyDict } from 'pyodide/ffi';
import { AppError } from '@/core/errors';
import modelSource from '@/python/model.py?raw';
import seriesSource from '@/python/series.py?raw';
import checkSource from '@/python/check.py?raw';
import { pythonFunctions, type PythonCheck, type PythonContract, type PythonModule } from './contracts';
import { browserShelf, collect, current } from './download';
import { serve, type Context } from './protocol';

const sources: Record<PythonModule, { code: string; packages: string[] }> = {
  model: { code: modelSource, packages: ['scikit-learn', 'lightgbm'] },
  series: { code: seriesSource, packages: ['statsmodels'] },
};
const loaded = new Map<PythonModule, PyDict>();

let runtime: Promise<PyodideAPI> | null = null;

/** What "scripts/fetch-pyodide.mjs" writes: every file with its size, and the files each package needs. */
interface Manifest {
  version: string;
  files: Record<string, number>;
  core: string[];
  packages: Record<string, string[]>;
}
const base = new URL(`${import.meta.env.BASE_URL}pyodide/`, self.location.origin).href;
let manifest: Promise<Manifest> | null = null;

async function readManifest(): Promise<Manifest> {
  const found = JSON.parse(await current(`${base}manifest.json`, 'manifest.json', browserShelf('python-manifest'))) as Manifest;
  // Files of earlier versions are of no use any more.
  const names = await caches.keys().catch(() => []);
  await Promise.all(names.filter((name) => name.startsWith('python-') && name !== 'python-manifest' && name !== `python-${found.version}`).map((name) => caches.delete(name)));
  return found;
}

/** Files that have arrived and wait for Pyodide to ask for them. */
const held = new Map<string, ArrayBuffer>();
const viaNetwork = self.fetch.bind(self);
self.fetch = (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  const name = url.startsWith(base) ? url.slice(base.length) : '';
  const data = held.get(name);
  if (!data) return viaNetwork(input, init);
  held.delete(name);
  return Promise.resolve(new Response(data, { headers: { 'Content-Type': name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream' } }));
};

/** Everything is downloaded before Python needs it, where progress can be shown and a lost connection noticed. */
async function fetchFiles(names: (from: Manifest) => string[], { report }: Context): Promise<void> {
  manifest ??= readManifest();
  const all = await manifest;
  const megabytes = (bytes: number) => Math.round(bytes / 1e6);
  let last = 0;
  const files = await collect(base, [...new Set(names(all))].map((name) => ({ name, size: all.files[name]! })), browserShelf(`python-${all.version}`), ({ done, total, retrying }) => {
    const now = performance.now();
    if (!retrying && done > 0 && done < total && now - last < 200) return;
    last = now;
    report({
      fraction: done / total,
      label: retrying ? 'The connection is weak. Trying again' : 'Downloading Python, once for this browser',
      detail: `${megabytes(done)} of ${megabytes(total)} MB`,
    });
  });
  for (const [name, data] of files) held.set(name, data);
}

/** Scripts cannot be handed over like other files, so a load that never ends is given up. */
async function script(name: string): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), 60_000);
  });
  try {
    return await Promise.race([import(/* @vite-ignore */ base + name), late]);
  } catch (error) {
    throw new AppError('connection', 'Python could not be loaded because the connection is too weak or was lost.', { cause: error });
  } finally {
    clearTimeout(timer);
  }
}

async function start(packages: string[], context: Context): Promise<PyodideAPI> {
  context.report({ fraction: null, label: 'Starting Python' });
  await fetchFiles((all) => [...all.core, ...packages.flatMap((name) => all.packages[name] ?? [])], context);
  context.report({ fraction: null, label: 'Starting Python' });
  const { loadPyodide } = (await script('pyodide.mjs')) as typeof import('pyodide');
  await script('pyodide.asm.mjs');
  return loadPyodide({ indexURL: base, packageBaseUrl: base });
}

function load(packages: string[], context: Context): Promise<PyodideAPI> {
  runtime ??= start(packages, context).catch((error: unknown) => {
    runtime = null; // allow a retry after a failed download
    manifest = null;
    if (error instanceof AppError) throw error;
    throw new AppError('internal', `Python could not start: ${error instanceof Error ? error.message : String(error)}`);
  });
  return runtime;
}

async function install(python: PyodideAPI, packages: string[], context: Context): Promise<void> {
  const missing = packages.filter((name) => !(name in python.loadedPackages));
  if (!missing.length) return;
  await fetchFiles((all) => missing.flatMap((name) => all.packages[name] ?? []), context);
  context.report({ fraction: null, label: packages.includes('scikit-learn') ? 'Loading scikit-learn' : 'Loading the analysis tools' });
  await python.loadPackage(packages, { errorCallback: (text) => console.error(text) });
  held.clear();
}

/** Loads a module once. Its data stays in memory until this worker is replaced. */
async function moduleOf(name: PythonModule, context: Context): Promise<{ python: PyodideAPI; scope: PyDict }> {
  const { code, packages } = sources[name];
  const python = await load(packages, context);
  let scope = loaded.get(name);
  if (!scope) {
    await install(python, packages, context);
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
    const python = await load(['scikit-learn'], context);
    await install(python, ['scikit-learn'], context);
    // Importing is the slow part of a first run, so it belongs to loading rather than training.
    await python.runPythonAsync('import sklearn.datasets, sklearn.linear_model, sklearn.model_selection, sklearn.pipeline, sklearn.preprocessing');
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
