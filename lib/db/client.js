// The Postgres connection. With DATABASE_URL: a pg Pool (kept tidy on Vercel Fluid compute
// by attachDatabasePool); migrations are applied ahead of time with `npm run db:migrate`.
// Without it (local development and tests): PGlite in memory, or in PGLITE_DIR, migrated on first use.
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {sql} from 'drizzle-orm';
import {APP_ROLE} from './schema.js';

export const migrationsFolder = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

let opening;

async function open() {
  if (process.env.DATABASE_URL) {
    const [{Pool}, {drizzle}, {attachDatabasePool}] = await Promise.all([
      import('pg'),
      import('drizzle-orm/node-postgres'),
      import('@vercel/functions'),
    ]);
    const pool = new Pool({connectionString: process.env.DATABASE_URL});
    attachDatabasePool(pool);
    return drizzle({client: pool});
  }
  const [{PGlite}, {drizzle}, {migrate}] = await Promise.all([
    import('@electric-sql/pglite'),
    import('drizzle-orm/pglite'),
    import('drizzle-orm/pglite/migrator'),
  ]);
  const db = drizzle({client: new PGlite(process.env.PGLITE_DIR)});
  await migrate(db, {migrationsFolder});
  return db;
}

/** The database as the connecting (owner) user: migrations, creating businesses, link lookups. */
export const database = () => (opening ||= open());

/**
 * Runs `work(tx)` in one transaction as the app role with app.org_id set, so row-level
 * security limits every statement to that business.
 */
export async function withOrg(orgId, work) {
  if (!orgId) throw new Error('withOrg needs an orgId');
  const db = await database();
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.org_id', ${orgId}, true)`);
    await tx.execute(sql.raw(`set local role ${APP_ROLE}`));
    return work(tx);
  });
}

/** Adds a business with its settings row. Returns its id. */
export async function createOrganization(id, name = '') {
  const db = await database();
  await db.execute(sql`insert into organizations (id, name) values (${id}, ${name}) on conflict do nothing`);
  await db.execute(sql`insert into org_settings (org_id) values (${id}) on conflict do nothing`);
  return id;
}
