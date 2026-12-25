// Fails if any installed package has a licence outside the approved list.
import { readFile } from 'node:fs/promises';

const approved = new Set(['MIT', 'MIT-0', 'ISC', '0BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'MPL-2.0', 'OFL-1.1', 'BlueOak-1.0.0', 'CC0-1.0', 'CC-BY-4.0', 'Python-2.0', 'Unlicense', 'Zlib']);
const allowed = (expression) =>
  expression
    .replace(/[()]/g, '')
    .split(/\s+OR\s+/)
    .some((option) => option.split(/\s+AND\s+/).every((id) => approved.has(id.trim())));

const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
const packages = Object.entries(lock.packages).filter(([name]) => name);
const problems = packages.filter(([, entry]) => !allowed(entry.license ?? 'missing'));
for (const [name, entry] of problems) console.error(`${name}: ${entry.license ?? 'no licence declared'}`);
console.log(`${packages.length} packages checked, ${problems.length} not approved`);
process.exitCode = problems.length ? 1 : 0;
