// Fails if the JavaScript needed for the first screen exceeds its budget.
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

const budget = 250_000;
const dist = new URL('../dist/', import.meta.url);
const html = await readFile(new URL('index.html', dist), 'utf8');
const files = [...new Set([...html.matchAll(/(?:src|href)="\/([^"]+\.js)"/g)].map((match) => match[1]))];
if (files.length === 0) throw new Error('No scripts found in dist/index.html');
const sizes = await Promise.all(files.map(async (file) => gzipSync(await readFile(new URL(file, dist))).length));
const total = sizes.reduce((sum, size) => sum + size, 0);
console.log(`first screen: ${(total / 1000).toFixed(0)} KB of JavaScript, budget ${budget / 1000} KB`);
process.exitCode = total > budget ? 1 : 0;
