import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// Business time must come from the injected Clock (see CLAUDE.md, "Time").
const clockRule = {
  'no-restricted-syntax': [
    'error',
    {
      selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
      message: 'Use the injected Clock instead of Date.now().',
    },
    {
      selector: "NewExpression[callee.name='Date'][arguments.length=0]",
      message: 'Use the injected Clock instead of new Date().',
    },
  ],
};

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts'],
    rules: {
      ...clockRule,
      // A leading underscore marks a value that is intentionally unused (e.g. omitted by destructuring).
      '@typescript-eslint/no-unused-vars': ['error', { varsIgnorePattern: '^_', argsIgnorePattern: '^_' }],
    },
  },
  // The only place allowed to read the real system time.
  { files: ['src/clock.ts'], rules: { 'no-restricted-syntax': 'off' } },
);
