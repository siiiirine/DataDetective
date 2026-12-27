// Self-hosts the Python runtime in public/pyodide so the app never contacts a CDN.
// Every package is verified against the SHA-256 in Pyodide's own lock file.
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const source = path.join(root, 'node_modules/pyodide');
const target = path.join(root, 'public/pyodide');
const wanted = ['scikit-learn', 'statsmodels', 'lightgbm'];
const core = ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json'];

const { version } = JSON.parse(await readFile(path.join(source, 'package.json'), 'utf8'));
const lock = JSON.parse(await readFile(path.join(source, 'pyodide-lock.json'), 'utf8'));
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

await mkdir(target, { recursive: true });
await Promise.all(core.map((file) => copyFile(path.join(source, file), path.join(target, file))));

const needed = new Set();
const visit = (name) => {
  if (needed.has(name)) return;
  const entry = lock.packages[name];
  if (!entry) throw new Error(`${name} is not in the Pyodide ${version} distribution`);
  needed.add(name);
  entry.depends.forEach(visit);
};
wanted.forEach(visit);

/** One at a time: some networks drop many parallel connections. */
async function download(url, attempts = 4) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt === attempts) throw new Error(`${url}: ${error.message}`, { cause: error });
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
}

for (const name of needed) {
  const { file_name: file, sha256 } = lock.packages[name];
  const destination = path.join(target, file);
  const existing = await readFile(destination).catch(() => null);
  if (existing && digest(existing) === sha256) {
    console.log(`cached   ${file}`);
    continue;
  }
  const bytes = await download(`https://cdn.jsdelivr.net/pyodide/v${version}/full/${file}`);
  if (digest(bytes) !== sha256) throw new Error(`${file}: checksum mismatch`);
  await writeFile(destination, bytes);
  console.log(`fetched  ${file} ${(bytes.length / 1e6).toFixed(1)} MB`);
}

// Tells the app what to download, and how large it is, so that it can show progress.
const closure = (name, seen = new Set()) => {
  if (!seen.has(name)) {
    seen.add(name);
    lock.packages[name].depends.forEach((other) => closure(other, seen));
  }
  return seen;
};
const packages = Object.fromEntries(wanted.map((name) => [name, [...closure(name)].map((other) => lock.packages[other].file_name)]));
const files = {};
for (const file of [...core, ...new Set(Object.values(packages).flat())]) files[file] = (await stat(path.join(target, file))).size;
await writeFile(path.join(target, 'manifest.json'), JSON.stringify({ version, files, core, packages }));
