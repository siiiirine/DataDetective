// Regenerates the statistical reference values with the SciPy that ships with the app.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { loadPyodide } from 'pyodide';

const root = new URL('../', import.meta.url);
const python = await loadPyodide({ packageCacheDir: fileURLToPath(new URL('public/pyodide/', root)) });
await python.loadPackage('scipy');
python.globals.set('source', await readFile(new URL('tests/reference/generate.py', root), 'utf8'));
await python.runPythonAsync(`import sys\nsys.argv = ["generate.py", "/reference.json"]\nexec(source, {"__name__": "__main__"})`);
await writeFile(new URL('tests/reference/reference.json', root), python.FS.readFile('/reference.json'));
