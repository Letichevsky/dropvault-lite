import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      // Dates, times and numbers are formatted in English in one place (src/lib/format.ts),
      // never in the browser's language.
      'no-restricted-properties': [
        'error',
        { object: 'Intl', property: 'DateTimeFormat', message: 'Use src/lib/format.ts (English locale).' },
        { object: 'Intl', property: 'NumberFormat', message: 'Use src/lib/format.ts (English locale).' },
        { property: 'toLocaleString', message: 'Use src/lib/format.ts (English locale).' },
        { property: 'toLocaleDateString', message: 'Use src/lib/format.ts (English locale).' },
        { property: 'toLocaleTimeString', message: 'Use src/lib/format.ts (English locale).' },
      ],
    },
  },
  {
    files: ['src/lib/format.ts'],
    rules: { 'no-restricted-properties': 'off' },
  },
);
