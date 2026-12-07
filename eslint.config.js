import js from '@eslint/js';
import {defineConfig, globalIgnores} from 'eslint/config';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default defineConfig([
  globalIgnores(['dist/', '.data/', '.vercel/', 'node_modules/']),
  js.configs.recommended,
  {
    languageOptions: {ecmaVersion: 'latest', sourceType: 'module'},
    rules: {
      // `_` and rest siblings are the house way to drop fields: const {id: _, ...copy} = quote
      // `catch {}` is used on purpose where a bad value just means "not set".
      'no-empty': ['error', {allowEmptyCatch: true}],
      'no-unused-vars': [
        'error',
        {argsIgnorePattern: '^_', varsIgnorePattern: '^(_|React$)', ignoreRestSiblings: true, caughtErrors: 'none'},
      ],
    },
  },
  {
    files: ['src/**/*.{js,jsx}'],
    ...react.configs.flat.recommended,
    languageOptions: {...react.configs.flat.recommended.languageOptions, globals: globals.browser},
    settings: {react: {version: 'detect'}},
  },
  {files: ['src/**/*.{js,jsx}'], ...react.configs.flat['jsx-runtime']},
  {files: ['src/**/*.{js,jsx}'], ...reactHooks.configs.flat.recommended},
  {
    files: ['src/**/*.{js,jsx}'],
    rules: {
      // The app has no PropTypes or TypeScript; props are checked by use.
      'react/prop-types': 'off',
      // Effects sync with outside systems only: derive values during render, reset with a `key`,
      // and seed forms from loaded data in a child or during render, not by setState in an effect.
      'react-hooks/set-state-in-effect': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  {files: ['api/**', 'lib/**', 'scripts/**', 'test/**', '*.config.js'], languageOptions: {globals: globals.node}},
  {files: ['shared/**'], languageOptions: {globals: {...globals.node, ...globals.browser}}},
]);
