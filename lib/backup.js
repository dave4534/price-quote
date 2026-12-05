// Nightly backup (ADR 0005). Neon's free plan keeps only 6 hours of restore history, so once a
// day Vercel Cron calls /api/cron/backup and we save a full snapshot as private JSON in Blob:
// the JSON document (sign-in data lives there) and, with STORE=pg, every Postgres table.
// Uploaded files already live in Blob and are not copied. The last KEEP_DAYS days are kept.
import {sql} from 'drizzle-orm';
import {fail} from './http.js';
import {listBackups, putBackup, readDb, removeBackups} from './store.js';

export const KEEP_DAYS = 30;

// Parents before children, so a restore can insert in this order.
export const TABLES = [
  'organizations',
  'users',
  'memberships',
  'api_keys',
  'org_settings',
  'contacts',
  'templates',
  'quotes',
  'decision_runs',
  'documents',
  'cards',
  'files',
];

async function postgresTables() {
  const {database} = await import('./db/client.js');
  const db = await database();
  const tables = {};
  // The connecting user owns the tables, so row-level security does not hide any business.
  for (const name of TABLES) tables[name] = (await db.execute(sql.raw(`select * from "${name}"`))).rows;
  return tables;
}

export async function snapshot(at = new Date()) {
  const store = process.env.STORE === 'pg' ? 'pg' : 'json';
  return {
    format: 'quotedesk-backup/1',
    at: at.toISOString(),
    store,
    json: await readDb(),
    postgres: store === 'pg' ? await postgresTables() : null,
  };
}

const nameFor = (at) => `${at.toISOString().slice(0, 10)}.json`;

/** Saves today's snapshot and drops backups older than KEEP_DAYS. */
export async function runBackup(at = new Date()) {
  const snap = await snapshot(at);
  const text = JSON.stringify(snap);
  const name = nameFor(at);
  await putBackup(name, text);
  const cutoff = nameFor(new Date(at.getTime() - KEEP_DAYS * 86400000));
  const removed = (await listBackups()).filter((n) => /^\d{4}-\d{2}-\d{2}\.json$/.test(n) && n < cutoff);
  await removeBackups(removed);
  const counts = Object.fromEntries(Object.entries(snap.postgres || {}).map(([t, rows]) => [t, rows.length]));
  return {name, bytes: Buffer.byteLength(text), store: snap.store, quotes: snap.json.quotes?.length ?? 0, tables: counts, removed};
}

/** Vercel Cron sends Authorization: Bearer <CRON_SECRET>. Anything else is refused. */
export function checkCron(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) throw fail(401, 'Not allowed');
}
