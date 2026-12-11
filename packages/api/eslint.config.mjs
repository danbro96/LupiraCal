import tseslint from 'typescript-eslint';

// `src/generated` is orval output and is never linted — the same rule the web client applies to its
// own generated client. The package must stay free of app concerns (no auth, no storage, no
// navigation): the two apps authenticate differently and each installs its own transport.
export default [
  { ignores: ['node_modules/**', 'src/generated/**', '*.config.ts', 'merge-specs.mjs'] },
  {
    files: ['src/**/*.ts', '*.test.ts'],
    languageOptions: { parser: tseslint.parser },
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['@lupira/*', '**/data/*', '**/state/*', '**/ui/*'], message: 'The api package must not reach into an app.' },
        ],
      }],
    },
  },
];
