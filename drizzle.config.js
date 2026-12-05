// drizzle-kit: `npm run db:generate` writes SQL migrations from lib/db/schema.js.
import {defineConfig} from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './lib/db/schema.js',
  out: './lib/db/migrations',
  dbCredentials: {url: process.env.DATABASE_URL || ''},
});
