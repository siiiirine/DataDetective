// Runs the Python tests with the same packages the app ships. Usage: node scripts/test-python.mjs [name of test file]
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { loadPyodide } from 'pyodide';

const root = new URL('../', import.meta.url);
const python = await loadPyodide({ packageCacheDir: fileURLToPath(new URL('public/pyodide/', root)) });
await python.loadPackage(['scikit-learn', 'lightgbm', 'statsmodels'], { messageCallback: () => {} });
for (const name of (await readdir(new URL('src/python/', root))).filter((f) => f.endsWith('.py'))) {
  python.FS.writeFile(`/home/pyodide/dd_${name}`, await readFile(new URL(`src/python/${name}`, root)));
}
python.FS.writeFile('/home/pyodide/nile.csv', await readFile(new URL('public/gallery/nile.csv', root)));
const only = process.argv[2];
let failed = 0;
for (const name of (await readdir(new URL('tests/python/', root))).filter((f) => f.endsWith('.py') && (!only || f.includes(only)))) {
  const source = await readFile(new URL(`tests/python/${name}`, root), 'utf8');
  python.globals.set('source', source);
  failed += await python.runPythonAsync(`
import time, traceback
scope = {"__name__": "tests"}
exec(compile(source, "${name}", "exec"), scope)
failed = 0
for test, body in list(scope.items()):
    if test.startswith("test_"):
        began = time.perf_counter()
        try:
            body()
            print(f"  ok   {test} ({time.perf_counter() - began:.1f} s)")
        except Exception:
            failed += 1
            print(f"  FAIL {test}")
            traceback.print_exc()
failed`);
}
console.log(failed ? `${failed} failed` : 'All Python tests passed');
process.exit(failed ? 1 : 0);
