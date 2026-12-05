import {defineConfig} from 'vitest/config';

// The API suite runs twice: on the JSON store (production today) and on Postgres (PGlite in
// memory), so both stores keep the same behaviour. Postgres-only tests end in .pg.test.js.
export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['./test/setup.js'],
    projects: [
      {test: {name: 'json', include: ['test/**/*.test.js'], exclude: ['test/**/*.pg.test.js']}},
      {test: {name: 'pg', include: ['test/api-*.test.js', 'test/**/*.pg.test.js'], env: {STORE: 'pg'}}},
    ],
  },
});
