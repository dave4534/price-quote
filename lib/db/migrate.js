// Applies lib/db/migrations to the database in DATABASE_URL (run it before deploying with STORE=pg).
import {drizzle} from 'drizzle-orm/node-postgres';
import {migrate} from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import {migrationsFolder} from './client.js';

if (!process.env.DATABASE_URL) {
  console.error('Set DATABASE_URL to the database to migrate.');
  process.exit(1);
}
const pool = new pg.Pool({connectionString: process.env.DATABASE_URL});
try {
  await migrate(drizzle({client: pool}), {migrationsFolder});
  console.log('Migrations applied.');
} finally {
  await pool.end();
}
