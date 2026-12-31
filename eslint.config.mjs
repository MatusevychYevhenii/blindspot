// eslint.config.mjs — flat config для ESLint v9+.
// Файл .mjs (а не .js) щоб уникнути конфлікту з "type":"commonjs" у package.json.
// Запуск: npm run lint

import js from '@eslint/js';
import globals from 'globals';

export default [
  js.configs.recommended,
  // Сам config-файл — ES module; треба sourceType:'module' щоб ESLint не падав
  // на власному import-синтаксисі при скануванні eslint.config.mjs.
  {
    files: ['eslint.config.mjs'],
    languageOptions: {
      sourceType: 'module',
    },
  },
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: {
        ...globals.node,
      },
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      'no-undef': 'error',
      'eqeqeq': ['error', 'always', { null: 'ignore' }],
    },
  },
  // Renderer-файли завантажуються у sandboxed Chromium — потребують browser-globals
  {
    files: ['renderer/**/*.js'],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
  },
  // Settings renderer
  {
    files: ['settings/**/*.js'],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
  },
  {
    ignores: ['node_modules/**', 'dist/**', '.claude/**', 'eslint.config.mjs'],
  },
];
