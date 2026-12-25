import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const no = (group, message) => ({ 'no-restricted-imports': ['error', { patterns: [{ group, message }] }] });
const interfaceCode = ['react', 'react-dom', 'react-dom/*', '@/ui/*', '@/app/*', '@/features/*'];

export default tseslint.config(
  { ignores: ['dist', 'public', 'test-results', 'playwright-report'] },
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
  },
  { files: ['src/**/*.tsx', 'src/ui/*.ts'], ...reactHooks.configs.flat.recommended },
  { files: ['scripts/*.mjs'], languageOptions: { globals: { console: 'readonly', setTimeout: 'readonly', process: 'readonly', fetch: 'readonly', Buffer: 'readonly', URL: 'readonly' } } },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/core/zod.ts'],
    rules: { 'no-restricted-syntax': ['error', { selector: "ImportDeclaration[source.value='zod']", message: 'Import z from @/core/zod, which respects the security policy.' }] },
  },
  // Module boundaries: calculations must stay independent of the interface.
  {
    files: ['src/{data,stats,engine,operations,storage,media}/**/*.ts'],
    rules: no(interfaceCode, 'Calculation code must not depend on the interface.'),
  },
  {
    files: ['src/core/**/*.ts'],
    rules: no([...interfaceCode, '@/stats/*', '@/engine/*', '@/workers/*', '@/storage/*'], 'Core must not depend on other modules.'),
  },
  {
    files: ['src/ui/**/*.{ts,tsx}'],
    rules: no(['@/features/*', '@/app/*'], 'The design system must not depend on features.'),
  },
  {
    files: ['src/features/**/*.{ts,tsx}'],
    rules: no(['@/features/*', '@/app/*'], 'Features must not import each other; share through core or ui.'),
  },
);
