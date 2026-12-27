import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/** The preview server sends the deployed headers, so browser tests exercise the real security policy. */
function deployedHeaders(): Record<string, string> {
  const file = readFileSync(new URL('./public/_headers', import.meta.url), 'utf8');
  // Only the rules for every page. The others are about storing files.
  const everywhere = /^\/\*\r?\n((?:[ \t]+\S.*\r?\n?)*)/m.exec(file)?.[1] ?? '';
  return Object.fromEntries(
    everywhere
      .split(/\r?\n/)
      .filter((line) => /^\s+\S/.test(line))
      .map((line) => {
        const at = line.indexOf(':');
        return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
      }),
  );
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  worker: { format: 'es' },
  build: {
    target: 'es2023',
    // The notices that the licences of the bundled packages ask for.
    license: { fileName: 'licences.txt' },
    // The largest part is the chart library, loaded with the first chart. "check:bundle" guards the first screen.
    chunkSizeWarningLimit: 800,
  },
  preview: { headers: deployedHeaders(), port: 4173, strictPort: true },
  // Some tests simulate many datasets, which takes longer when other checks share the computer.
  test: { environment: 'node', testTimeout: 30_000, include: ['tests/unit/**/*.test.{ts,tsx}'] },
});
