import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['src/engine/**', 'dist/**', 'node_modules/**'] },
  js.configs.recommended,
  {
    files: ['src/**/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'script',
      globals: { ...globals.browser, ...globals.webextensions, UI: 'readonly', WORDS: 'readonly', BCD: 'readonly', JSZip: 'readonly' },
    },
    rules: {
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }],
      'no-useless-assignment': 'warn',
      'no-empty': ['warn', { allowEmptyCatch: true }],
    },
  },
  {
    // locales.js defines the shared dictionary
    files: ['src/shared/words.js'],
    rules: { 'no-redeclare': 'off' },
  },
];
